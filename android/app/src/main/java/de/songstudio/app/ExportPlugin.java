package de.songstudio.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Fertige Songs und Sicherungen aus dem App-Speicher nach draußen bringen:
 *  - saveToPublic: in den öffentlichen Ordner Musik/Song-Studio (Songs) oder Download/Song-Studio (ZIP)
 *  - share: Android-Teilen-Menü (WhatsApp, Google Drive, …)
 */
@CapacitorPlugin(
    name = "Export",
    permissions = { @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = "storage") }
)
public class ExportPlugin extends Plugin {

    private static final String FOLDER = "Song-Studio";

    @PluginMethod
    public void saveToPublic(PluginCall call) {
        // Erst ab Android 10 geht das ohne Erlaubnis (MediaStore)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermission");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void storagePermission(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) doSave(call);
        else call.reject("Keine Erlaubnis zum Speichern. Bitte in den Android-Einstellungen erlauben (Apps → Song-Studio → Berechtigungen).");
    }

    private static String fixMime(String mime) {
        if ("audio/wav".equals(mime)) return "audio/x-wav";
        return mime;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[256 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        out.flush();
    }

    private void doSave(PluginCall call) {
        final String path = call.getString("path");
        final String name = call.getString("name");
        final String mime = fixMime(call.getString("mime", "application/octet-stream"));
        final String target = call.getString("target", "music");
        if (path == null || name == null) {
            call.reject("path und name fehlen");
            return;
        }
        new Thread(() -> {
            try {
                Context ctx = getContext();
                File src = new File(ctx.getFilesDir(), path);
                if (!src.exists()) throw new IOException("Datei fehlt im App-Speicher");
                boolean music = "music".equals(target);
                String dir = music ? Environment.DIRECTORY_MUSIC : Environment.DIRECTORY_DOWNLOADS;
                String location;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    String rel = dir + "/" + FOLDER;
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
                    v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri collection = music
                        ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    ContentResolver cr = ctx.getContentResolver();
                    Uri item = cr.insert(collection, v);
                    if (item == null) throw new IOException("Android hat keinen Eintrag angelegt");
                    try (InputStream in = new FileInputStream(src); OutputStream out = cr.openOutputStream(item)) {
                        if (out == null) throw new IOException("Kann nicht schreiben");
                        copy(in, out);
                    } catch (IOException e) {
                        cr.delete(item, null, null);
                        throw e;
                    }
                    v.clear();
                    v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    cr.update(item, v, null, null);
                    // Android benennt bei gleichem Namen selbst um („Song (1).mp3“)
                    String finalName = name;
                    try (Cursor c = cr.query(item, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
                        if (c != null && c.moveToFirst()) finalName = c.getString(0);
                    }
                    location = rel + "/" + finalName;
                } else {
                    File base = new File(Environment.getExternalStoragePublicDirectory(dir), FOLDER);
                    if (!base.exists() && !base.mkdirs()) throw new IOException("Ordner kann nicht angelegt werden");
                    File dst = new File(base, name);
                    int i = 1;
                    String stem = name.contains(".") ? name.substring(0, name.lastIndexOf('.')) : name;
                    String ext = name.contains(".") ? name.substring(name.lastIndexOf('.')) : "";
                    while (dst.exists()) dst = new File(base, stem + " (" + (i++) + ")" + ext);
                    try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
                        copy(in, out);
                    }
                    MediaScannerConnection.scanFile(ctx, new String[] { dst.getAbsolutePath() }, new String[] { mime }, null);
                    location = dir + "/" + FOLDER + "/" + dst.getName();
                }
                JSObject res = new JSObject();
                res.put("location", location);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Speichern fehlgeschlagen: " + e.getMessage(), e);
            }
        }).start();
    }

    @PluginMethod
    public void share(PluginCall call) {
        final String path = call.getString("path");
        final String name = call.getString("name");
        final String mime = fixMime(call.getString("mime", "application/octet-stream"));
        final String title = call.getString("title", "Teilen");
        if (path == null || name == null) {
            call.reject("path und name fehlen");
            return;
        }
        new Thread(() -> {
            try {
                Context ctx = getContext();
                File src = new File(ctx.getFilesDir(), path);
                if (!src.exists()) throw new IOException("Datei fehlt im App-Speicher");
                // Kopie mit lesbarem Namen im Cache (alte Kopien vorher weg)
                File dir = new File(ctx.getCacheDir(), "share");
                if (dir.exists()) {
                    File[] old = dir.listFiles();
                    if (old != null) for (File f : old) f.delete();
                } else if (!dir.mkdirs()) throw new IOException("Cache-Ordner fehlt");
                File dst = new File(dir, name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
                    copy(in, out);
                }
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", dst);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_TITLE, name);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, title);
                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(chooser);
                        call.resolve();
                    } catch (Exception e) {
                        call.reject("Teilen geht nicht: " + e.getMessage(), e);
                    }
                });
            } catch (Exception e) {
                call.reject("Teilen fehlgeschlagen: " + e.getMessage(), e);
            }
        }).start();
    }
}
