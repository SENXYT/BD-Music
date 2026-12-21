package de.songstudio.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Teilen-Ziel: andere Apps können Song-Studio etwas schicken (Android-Menü „Teilen“).
 *  - Text/Link (z.B. aus YouTube) → Event "shared" {kind:'text', text}
 *  - Audio-Datei oder Projekt-ZIP → wird in den App-Speicher kopiert → {kind:'file', path, name, mime}
 * Events werden aufgehoben, bis die App zuhört (Kaltstart über „Teilen“).
 */
@CapacitorPlugin(name = "Share")
public class SharePlugin extends Plugin {

    private static final String HANDLED = "de.songstudio.handled";

    @Override
    public void load() {
        handle(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handle(intent);
    }

    @SuppressWarnings("deprecation")
    private Uri streamOf(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        Object o = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return o instanceof Uri ? (Uri) o : null;
    }

    private void handle(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean send = Intent.ACTION_SEND.equals(action);
        boolean view = Intent.ACTION_VIEW.equals(action);
        if (!send && !view) return;
        // dieselbe Absicht nicht zweimal verarbeiten
        if (intent.getBooleanExtra(HANDLED, false)) return;
        intent.putExtra(HANDLED, true);

        final Uri uri = send ? streamOf(intent) : intent.getData();
        final String type = intent.getType();
        if (uri == null) {
            if (!send) return;
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text == null) return;
            JSObject item = new JSObject();
            item.put("kind", "text");
            item.put("text", text);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (subject != null) item.put("subject", subject);
            notifyListeners("shared", item, true);
            return;
        }
        new Thread(() -> {
            JSObject item = new JSObject();
            item.put("kind", "file");
            try {
                ContentResolver cr = getContext().getContentResolver();
                String name = null;
                if ("content".equals(uri.getScheme())) {
                    try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                        if (c != null && c.moveToFirst()) name = c.getString(0);
                    } catch (Exception ignored) {
                        // Name bleibt leer
                    }
                }
                if (name == null) name = uri.getLastPathSegment();
                if (name == null || name.isEmpty()) name = "geteilt";
                name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                String mime = type != null ? type : cr.getType(uri);
                if (mime == null) mime = "application/octet-stream";
                File dir = new File(getContext().getFilesDir(), "incoming");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Ordner fehlt");
                File dst = new File(dir, System.currentTimeMillis() + "-" + name);
                try (InputStream in = cr.openInputStream(uri); OutputStream out = new FileOutputStream(dst)) {
                    if (in == null) throw new Exception("Datei nicht lesbar");
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                item.put("path", "incoming/" + dst.getName());
                item.put("name", name);
                item.put("mime", mime);
            } catch (Exception e) {
                item.put("error", "Geteilte Datei konnte nicht gelesen werden: " + e.getMessage());
            }
            notifyListeners("shared", item, true);
        }).start();
    }
}
