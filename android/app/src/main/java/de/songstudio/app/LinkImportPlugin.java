package de.songstudio.app;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.mapper.VideoInfo;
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

                progress(id, "info", 0, -1);
                String title = "Beat";
                int duration = 0;
                try {
                    YoutubeDLRequest infoReq = new YoutubeDLRequest(url);
                    infoReq.addOption("--no-playlist");
                    VideoInfo info = YoutubeDL.getInstance().getInfo(infoReq);
                    if (info.getTitle() != null) title = info.getTitle();
                    duration = info.getDuration();
                } catch (Exception ignored) {
                    // Titel ist nur Komfort – Download trotzdem versuchen
                }

                File dir = new File(getContext().getFilesDir(), "audio");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Speicherordner fehlt");

                YoutubeDLRequest req = new YoutubeDLRequest(url);
                req.addOption("--no-playlist");
                req.addOption("--no-mtime");
                req.addOption("-f", "bestaudio[ext=m4a]/bestaudio/best");
                req.addOption("-x");
                req.addOption("--audio-format", "m4a");
                req.addOption("-o", dir.getAbsolutePath() + "/" + id + ".%(ext)s");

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

                File out = null;
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        String n = f.getName();
                        if (n.startsWith(id + ".") && !n.endsWith(".part") && !n.endsWith(".ytdl")) {
                            out = f;
                            break;
                        }
                    }
                }
                if (out == null) throw new Exception("Keine Audiodatei erhalten");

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
                res.put("title", title);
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

    private static String friendlyError(Exception e) {
        String m = e.getMessage() == null ? "" : e.getMessage();
        if (m.contains("Unsupported URL")) return "Diese Seite wird nicht unterstützt.";
        if (m.contains("Video unavailable") || m.contains("Private video")) return "Video nicht verfügbar (privat oder gelöscht).";
        if (m.contains("Unable to download") || m.contains("timed out") || m.contains("resolve host"))
            return "Download fehlgeschlagen – Internetverbindung prüfen.";
        if (m.contains("Sign in") || m.contains("bot"))
            return "YouTube blockiert gerade. In den Einstellungen die Download-Engine aktualisieren und nochmal versuchen.";
        return "Download fehlgeschlagen: " + (m.length() > 200 ? m.substring(0, 200) : m);
    }
}
