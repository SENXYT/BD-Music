package de.songstudio.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;

/**
 * KI-Modelle (Vocal-Trennung) einmalig herunterladen und entpacken.
 * Der Browser in der App darf GitHub-Dateien nicht direkt laden (CORS) – deshalb nativ.
 * Archiv: .tar.bz2 → alle .onnx-Dateien landen in <App-Daten>/<dir>/.
 */
@CapacitorPlugin(name = "Model")
public class ModelPlugin extends Plugin {

    private volatile boolean cancelled = false;

    /** Zählt gelesene Bytes (für den Fortschritt beim Entpacken) */
    private static class CountingStream extends FilterInputStream {
        long count = 0;

        CountingStream(InputStream in) {
            super(in);
        }

        @Override
        public int read() throws IOException {
            int b = super.read();
            if (b >= 0) count++;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, len);
            if (n > 0) count += n;
            return n;
        }
    }

    private void progress(String stage, double percent) {
        JSObject p = new JSObject();
        p.put("stage", stage);
        p.put("percent", percent);
        notifyListeners("progress", p);
    }

    private HttpURLConnection open(String url) throws IOException {
        // Weiterleitungen selbst folgen (GitHub → anderer Server)
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "Song-Studio");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("Weiterleitung ohne Ziel");
                url = new URL(new URL(url), loc).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("Server antwortet mit " + code);
            }
            return c;
        }
        throw new IOException("Zu viele Weiterleitungen");
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final String dir = call.getString("dir");
        if (url == null || dir == null || dir.contains("..")) {
            call.reject("url und dir fehlen");
            return;
        }
        cancelled = false;
        new Thread(() -> {
            File tmp = new File(getContext().getCacheDir(), "model-download.tmp");
            File target = new File(getContext().getFilesDir(), dir);
            try {
                // 1. Herunterladen
                HttpURLConnection c = open(url);
                long total = c.getContentLengthLong();
                long done = 0;
                long lastNote = 0;
                try (InputStream in = new BufferedInputStream(c.getInputStream()); OutputStream out = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelled) throw new IOException("Abgebrochen");
                        out.write(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (now - lastNote > 250) {
                            lastNote = now;
                            progress("download", total > 0 ? (100.0 * done / total) : -1);
                        }
                    }
                } finally {
                    c.disconnect();
                }
                if (total > 0 && done != total) throw new IOException("Download unvollständig");

                // 2. Entpacken (.tar.bz2), nur .onnx-Dateien
                if (!target.exists() && !target.mkdirs()) throw new IOException("Ordner kann nicht angelegt werden");
                JSArray files = new JSArray();
                long size = tmp.length();
                try (
                    CountingStream counted = new CountingStream(new BufferedInputStream(new FileInputStream(tmp), 1 << 16));
                    BZip2CompressorInputStream bz = new BZip2CompressorInputStream(counted);
                    TarArchiveInputStream tar = new TarArchiveInputStream(bz)
                ) {
                    TarArchiveEntry e;
                    byte[] buf = new byte[256 * 1024];
                    while ((e = tar.getNextEntry()) != null) {
                        if (e.isDirectory()) continue;
                        String name = new File(e.getName()).getName();
                        if (!name.endsWith(".onnx")) continue;
                        File part = new File(target, name + ".part");
                        try (OutputStream out = new FileOutputStream(part)) {
                            int n;
                            while ((n = tar.read(buf)) > 0) {
                                if (cancelled) throw new IOException("Abgebrochen");
                                out.write(buf, 0, n);
                                long now = System.currentTimeMillis();
                                if (now - lastNote > 250) {
                                    lastNote = now;
                                    progress("unpack", 100.0 * counted.count / Math.max(1, size));
                                }
                            }
                        }
                        File fin = new File(target, name);
                        if (fin.exists()) fin.delete();
                        if (!part.renameTo(fin)) throw new IOException("Umbenennen fehlgeschlagen");
                        files.put(dir + "/" + name);
                    }
                }
                if (files.length() == 0) throw new IOException("Im Archiv ist kein Modell");
                JSObject res = new JSObject();
                res.put("files", files);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Modell-Download fehlgeschlagen: " + e.getMessage(), e);
            } finally {
                tmp.delete();
            }
        }).start();
    }
}
