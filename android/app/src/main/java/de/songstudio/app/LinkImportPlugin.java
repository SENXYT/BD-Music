package de.songstudio.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import kotlin.Unit;

/**
 * Lädt die Audiospur von YouTube und anderen Videoseiten direkt auf dem Handy
 * (yt-dlp + ffmpeg über youtubedl-android) in den App-Speicher (filesDir/audio).
 */
@CapacitorPlugin(name = "LinkImport")
public class LinkImportPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean ready = false;

    private synchronized void ensureInit() throws Exception {
        if (ready) return;
        Context ctx = getContext().getApplicationContext();
        YoutubeDL.getInstance().init(ctx);
        FFmpeg.getInstance().init(ctx);
        ready = true;
    }

    private void progress(String id, String stage, float percent, long eta) {
        JSObject p = new JSObject();
        p.put("id", id);
        p.put("stage", stage);
        p.put("percent", percent);
        p.put("etaSeconds", eta);
        notifyListeners("progress", p);
    }

    private static final long UPDATE_INTERVAL_MS = 24L * 60 * 60 * 1000;

    /** yt-dlp höchstens einmal pro Tag (oder erzwungen) aktualisieren. Fehler (z.B. offline) sind nicht schlimm. */
    private boolean maybeUpdate(String id, boolean force) {
        Context ctx = getContext().getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences("linkimport", Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (!force && now - prefs.getLong("lastUpdate", 0) < UPDATE_INTERVAL_MS) return false;
        progress(id, "update", 0, -1);
        try {
            YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._STABLE);
            prefs.edit().putLong("lastUpdate", now).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void deleteLeftovers(File dir, String id) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) if (f.getName().startsWith(id + ".")) f.delete();
    }

    /** Ein Download-Versuch. Liefert die fertige Audiodatei. */
    private File runDownload(String url, String id, File dir) throws Exception {
        deleteLeftovers(dir, id);
        YoutubeDLRequest req = new YoutubeDLRequest(url);
        req.addOption("--no-playlist");
        req.addOption("--no-mtime");
        req.addOption("--no-warnings");
        req.addOption("-f", "bestaudio[ext=m4a]/bestaudio/best");
        req.addOption("-x");
        req.addOption("--audio-format", "m4a");
        req.addOption("-o", dir.getAbsolutePath() + "/" + id + ".%(ext)s");
        // Titel und Länge nebenbei in eine kleine Textdatei schreiben (spart einen zweiten yt-dlp-Aufruf)
        req.addCommands(java.util.Arrays.asList(
            "--print-to-file", "after_move:%(title)s", new File(dir, id + ".title.txt").getAbsolutePath(),
            "--print-to-file", "after_move:%(duration)s", new File(dir, id + ".dur.txt").getAbsolutePath()));

        final long[] last = {0};
        YoutubeDL.getInstance().execute(req, id, (Float pct, Long eta, String line) -> {
            long now = System.currentTimeMillis();
            if (now - last[0] > 250) {
                last[0] = now;
                boolean converting = line != null && (line.contains("[ExtractAudio]") || line.contains("[ffmpeg]"));
                progress(id, converting ? "convert" : "download", pct, eta);
            }
            return Unit.INSTANCE;
        });

        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                String n = f.getName();
                if (n.startsWith(id + ".") && !n.endsWith(".part") && !n.endsWith(".ytdl") && !n.endsWith(".txt")) {
                    return f;
                }
            }
        }
        throw new Exception("ERROR: Keine Audiodatei erhalten");
    }

    private static String readSmall(File f) {
        try {
            byte[] b = java.nio.file.Files.readAllBytes(f.toPath());
            f.delete();
            return new String(b, java.nio.charset.StandardCharsets.UTF_8).trim();
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final String id = call.getString("id");
        if (url == null || id == null) {
            call.reject("url und id fehlen");
            return;
        }
        executor.execute(() -> {
            try {
                progress(id, "init", 0, -1);
                ensureInit();
                boolean updated = maybeUpdate(id, false);

                File dir = new File(getContext().getFilesDir(), "audio");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("ERROR: Speicherordner fehlt");

                progress(id, "info", 0, -1);
                File out;
                try {
                    out = runDownload(url, id, dir);
                } catch (Exception first) {
                    if (first instanceof YoutubeDL.CanceledException) throw first;
                    // Häufigste Ursache: YouTube hat etwas geändert → Engine aktualisieren, einmal neu versuchen
                    if (updated || !maybeUpdate(id, true)) throw first;
                    progress(id, "info", 0, -1);
                    out = runDownload(url, id, dir);
                }

                String title = readSmall(new File(dir, id + ".title.txt"));
                String dur = readSmall(new File(dir, id + ".dur.txt"));
                int duration = 0;
                try { if (dur != null) duration = (int) Math.round(Double.parseDouble(dur)); } catch (Exception ignored) {}

                String ext = out.getName().substring(out.getName().lastIndexOf('.') + 1).toLowerCase();
                String mime;
                switch (ext) {
                    case "m4a": case "mp4": case "aac": mime = "audio/mp4"; break;
                    case "mp3": mime = "audio/mpeg"; break;
                    case "webm": mime = "audio/webm"; break;
                    case "opus": case "ogg": mime = "audio/ogg"; break;
                    case "wav": mime = "audio/wav"; break;
                    default: mime = "application/octet-stream";
                }

                JSObject res = new JSObject();
                res.put("path", "audio/" + out.getName());
                res.put("title", title == null || title.isEmpty() || title.equals("NA") ? "Beat" : title);
                res.put("mime", mime);
                res.put("size", out.length());
                res.put("duration", duration);
                call.resolve(res);
            } catch (Exception e) {
                call.reject(friendlyError(e), e);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id != null) YoutubeDL.getInstance().destroyProcessById(id);
        call.resolve();
    }

    @PluginMethod
    public void updateEngine(PluginCall call) {
        executor.execute(() -> {
            try {
                ensureInit();
                Context ctx = getContext().getApplicationContext();
                YoutubeDL.UpdateStatus status =
                    YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._STABLE);
                JSObject res = new JSObject();
                res.put("status", status == null ? "UNKNOWN" : status.name());
                String v = YoutubeDL.getInstance().versionName(ctx);
                res.put("version", v == null ? "?" : v);
                call.resolve(res);
            } catch (Exception e) {
                call.reject(friendlyError(e), e);
            }
        });
    }

    /** Aus der yt-dlp-Ausgabe nur die eigentlichen Fehlerzeilen holen (Warnungen ignorieren). */
    private static String errorLines(String m) {
        StringBuilder sb = new StringBuilder();
        for (String line : m.split("\n")) {
            String l = line.trim();
            if (l.startsWith("ERROR:")) sb.append(l.substring(6).trim()).append(' ');
        }
        if (sb.length() > 0) return sb.toString().trim();
        StringBuilder rest = new StringBuilder();
        for (String line : m.split("\n")) {
            String l = line.trim();
            if (!l.isEmpty() && !l.startsWith("WARNING:")) rest.append(l).append(' ');
        }
        return rest.toString().trim();
    }

    private static String friendlyError(Exception e) {
        if (e instanceof YoutubeDL.CanceledException) return "Abgebrochen.";
        String m = errorLines(e.getMessage() == null ? "" : e.getMessage());
        if (m.contains("Unsupported URL")) return "Diese Seite wird nicht unterstützt.";
        if (m.contains("Video unavailable") || m.contains("Private video")) return "Video nicht verfügbar (privat oder gelöscht).";
        if (m.contains("Unable to download") || m.contains("timed out") || m.contains("resolve host") || m.contains("Network is unreachable"))
            return "Download fehlgeschlagen – Internetverbindung prüfen.";
        if (m.contains("Sign in") || m.contains("not a bot"))
            return "YouTube blockiert den Download gerade (Bot-Schutz). Später nochmal versuchen oder einen anderen Link nehmen.";
        if (m.isEmpty()) return "Download fehlgeschlagen (unbekannter Fehler).";
        return "Download fehlgeschlagen: " + (m.length() > 300 ? m.substring(0, 300) + " …" : m);
    }
}
