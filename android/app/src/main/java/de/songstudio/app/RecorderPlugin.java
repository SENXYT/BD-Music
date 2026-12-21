package de.songstudio.app;

import android.Manifest;
import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTimestamp;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;

/**
 * Aufnahme direkt mit Android (AudioRecord) statt über das Mikrofon der WebView.
 *
 * Warum: Öffnet die WebView das Mikrofon, schaltet Android in den Telefon-Modus
 * (MODE_IN_COMMUNICATION). Bluetooth-Kopfhörer wechseln dann in die Freisprech-Verbindung
 * (8–16 kHz, mono) – der Beat klingt dumpf und „komisch“. Hier bleibt Android im normalen
 * Musik-Modus: Beat in voller Qualität über Bluetooth, aufgenommen wird mit dem Handy-Mikro.
 *
 * Zeit: Zu jeder Aufnahme liefert das Plugin die Systemzeit (System.nanoTime) des ersten
 * Samples (AudioRecord.getTimestamp). Die App rechnet sie in die Zeit des Beats um.
 */
@CapacitorPlugin(name = "Recorder", permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone") })
public class RecorderPlugin extends Plugin {

    private AudioRecord rec;
    private Thread thread;
    private volatile boolean running = false;
    private int sampleRate = 48000;
    private String sourceName = "";

    private final Object lock = new Object();
    /** gelesene Frames seit startRecording (nur im Lese-Thread geändert) */
    private long framesRead = 0;
    private boolean wantCapture = false;
    private boolean capturing = false;
    private long captureStart = 0;
    private long captured = 0;
    private File file;
    private BufferedOutputStream out;
    /** Ersatz-Zeitstempel, falls getTimestamp nicht geht: Zeit nach dem Lesen + Frames bis dahin */
    private long fallbackNanos = 0;
    private long fallbackFrames = 0;

    @PluginMethod
    public void now(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ms", System.nanoTime() / 1e6);
        call.resolve(r);
    }

    @PluginMethod
    public void open(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermission");
            return;
        }
        doOpen(call);
    }

    @PermissionCallback
    private void micPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) doOpen(call);
        else call.reject("Kein Zugriff aufs Mikrofon. Erlaube ihn in den Android-Einstellungen: Apps → Song-Studio → Berechtigungen → Mikrofon.");
    }

    private void doOpen(PluginCall call) {
        try {
            if (rec == null) startRecorder();
            JSObject r = new JSObject();
            r.put("sampleRate", sampleRate);
            r.put("source", sourceName);
            r.put("bluetooth", bluetoothOutput());
            call.resolve(r);
        } catch (Exception e) {
            closeRecorder();
            call.reject("Mikrofon geht nicht: " + e.getMessage());
        }
    }

    private AudioManager audioManager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    /** Läuft der Ton gerade über Bluetooth? */
    private boolean bluetoothOutput() {
        AudioManager am = audioManager();
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return true;
            if (Build.VERSION.SDK_INT >= 31 && (t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER)) return true;
        }
        return false;
    }

    /** Telefon-Modus aus (falls die WebView ihn vorher eingeschaltet hat) */
    @SuppressWarnings("deprecation")
    private void musicMode() {
        AudioManager am = audioManager();
        try {
            if (am.getMode() == AudioManager.MODE_IN_COMMUNICATION) am.setMode(AudioManager.MODE_NORMAL);
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            if (am.isBluetoothScoOn()) {
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
            }
        } catch (Exception ignored) {
            // nicht schlimm: dann bleibt es, wie es ist
        }
    }

    private void startRecorder() throws Exception {
        musicMode();
        AudioManager am = audioManager();
        String sr = am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE);
        sampleRate = 48000;
        try {
            if (sr != null) sampleRate = Integer.parseInt(sr);
        } catch (NumberFormatException ignored) {}
        int minBuf = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
            sampleRate = 44100;
            minBuf = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        }
        int bufBytes = Math.max(minBuf * 4, sampleRate / 5 * 2);
        // VOICE_RECOGNITION: ohne automatische Lautstärke und Rauschfilter (Android schreibt das vor)
        int[] sources = { MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC };
        String[] names = { "VOICE_RECOGNITION", "MIC" };
        AudioRecord r = null;
        for (int i = 0; i < sources.length && r == null; i++) {
            try {
                AudioRecord x = new AudioRecord.Builder()
                    .setAudioSource(sources[i])
                    .setAudioFormat(
                        new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(bufBytes)
                    .build();
                if (x.getState() == AudioRecord.STATE_INITIALIZED) {
                    r = x;
                    sourceName = names[i];
                } else x.release();
            } catch (Exception ignored) {}
        }
        if (r == null) throw new Exception("Aufnahme konnte nicht gestartet werden.");
        // Mit Bluetooth-Kopfhörern immer das Handy-Mikro nehmen (das Headset-Mikro geht nur im Telefon-Modus)
        if (bluetoothOutput()) {
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) {
                    r.setPreferredDevice(d);
                    break;
                }
            }
        }
        rec = r;
        framesRead = 0;
        running = true;
        rec.startRecording();
        final AudioRecord ar = rec;
        thread = new Thread(() -> readLoop(ar), "song-studio-recorder");
        thread.setPriority(Thread.MAX_PRIORITY);
        thread.start();
    }

    private void readLoop(AudioRecord ar) {
        final int chunk = Math.max(256, sampleRate / 100); // 10 ms
        short[] buf = new short[chunk];
        byte[] bytes = new byte[chunk * 2];
        float peak = 0;
        int sinceLevel = 0;
        final int levelEvery = sampleRate / 20; // 50 ms
        while (running) {
            int n = ar.read(buf, 0, chunk);
            if (n <= 0) {
                if (n < 0) break;
                continue;
            }
            long nowNanos = System.nanoTime();
            for (int i = 0; i < n; i++) {
                int v = buf[i];
                float a = (v < 0 ? -v : v) / 32768f;
                if (a > peak) peak = a;
            }
            synchronized (lock) {
                if (wantCapture && !capturing) {
                    capturing = true;
                    captureStart = framesRead;
                    captured = 0;
                }
                if (capturing && out != null) {
                    for (int i = 0; i < n; i++) {
                        bytes[2 * i] = (byte) (buf[i] & 0xff);
                        bytes[2 * i + 1] = (byte) ((buf[i] >> 8) & 0xff);
                    }
                    try {
                        out.write(bytes, 0, n * 2);
                        captured += n;
                    } catch (Exception e) {
                        capturing = false;
                    }
                }
                framesRead += n;
                fallbackNanos = nowNanos;
                fallbackFrames = framesRead;
            }
            sinceLevel += n;
            if (sinceLevel >= levelEvery) {
                JSObject l = new JSObject();
                l.put("peak", peak);
                notifyListeners("level", l);
                peak = 0;
                sinceLevel = 0;
            }
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (rec == null) {
            call.reject("Mikrofon ist nicht offen.");
            return;
        }
        try {
            File dir = new File(getContext().getCacheDir(), "rec");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("Ordner fehlt");
            // alte Reste weg
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File f = new File(dir, "take-" + System.currentTimeMillis() + ".wav");
            BufferedOutputStream o = new BufferedOutputStream(new FileOutputStream(f), 1 << 16);
            o.write(new byte[44]); // Platz für den WAV-Kopf
            synchronized (lock) {
                file = f;
                out = o;
                captured = 0;
                capturing = false;
                wantCapture = true;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Aufnahme geht nicht: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        File f;
        long first;
        long frames;
        long fbNanos;
        long fbFrames;
        BufferedOutputStream o;
        synchronized (lock) {
            wantCapture = false;
            boolean was = capturing;
            capturing = false;
            f = file;
            o = out;
            out = null;
            file = null;
            first = captureStart;
            frames = was ? captured : 0;
            fbNanos = fallbackNanos;
            fbFrames = fallbackFrames;
        }
        if (f == null || o == null) {
            call.reject("Es lief keine Aufnahme.");
            return;
        }
        try {
            o.flush();
            o.close();
            writeHeader(f, frames);
        } catch (Exception e) {
            call.reject("Aufnahme konnte nicht gespeichert werden: " + e.getMessage());
            return;
        }
        // Zeitpunkt des ersten Samples (Systemzeit)
        double firstMs;
        boolean exact = false;
        AudioTimestamp ts = new AudioTimestamp();
        AudioRecord ar = rec;
        if (ar != null && ar.getTimestamp(ts, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
            firstMs = (ts.nanoTime + (first - ts.framePosition) * 1e9 / sampleRate) / 1e6;
            exact = true;
        } else {
            // grob: Zeit nach dem letzten Lesen minus die Frames seitdem (ohne Puffer-Latenz)
            firstMs = (fbNanos - (fbFrames - first) * 1e9 / sampleRate) / 1e6;
        }
        JSObject r = new JSObject();
        r.put("uri", Uri.fromFile(f).toString());
        r.put("sampleRate", sampleRate);
        r.put("frames", frames);
        r.put("firstMs", firstMs);
        r.put("exact", exact);
        call.resolve(r);
    }

    /** WAV-Kopf (16 Bit mono) vorne in die Datei schreiben */
    private void writeHeader(File f, long frames) throws Exception {
        long data = frames * 2;
        try (RandomAccessFile raf = new RandomAccessFile(f, "rw")) {
            byte[] h = new byte[44];
            put(h, 0, "RIFF");
            le32(h, 4, 36 + data);
            put(h, 8, "WAVE");
            put(h, 12, "fmt ");
            le32(h, 16, 16);
            le16(h, 20, 1);
            le16(h, 22, 1);
            le32(h, 24, sampleRate);
            le32(h, 28, sampleRate * 2L);
            le16(h, 32, 2);
            le16(h, 34, 16);
            put(h, 36, "data");
            le32(h, 40, data);
            raf.seek(0);
            raf.write(h);
        }
    }

    private static void put(byte[] b, int at, String s) {
        for (int i = 0; i < 4; i++) b[at + i] = (byte) s.charAt(i);
    }

    private static void le32(byte[] b, int at, long v) {
        for (int i = 0; i < 4; i++) b[at + i] = (byte) ((v >> (8 * i)) & 0xff);
    }

    private static void le16(byte[] b, int at, int v) {
        b[at] = (byte) (v & 0xff);
        b[at + 1] = (byte) ((v >> 8) & 0xff);
    }

    /** Datei nach dem Einlesen löschen */
    @PluginMethod
    public void discard(PluginCall call) {
        String uri = call.getString("uri");
        if (uri != null) {
            String path = Uri.parse(uri).getPath();
            if (path != null && path.startsWith(getContext().getCacheDir().getAbsolutePath())) new File(path).delete();
        }
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        closeRecorder();
        call.resolve();
    }

    private void closeRecorder() {
        running = false;
        Thread t = thread;
        thread = null;
        AudioRecord r = rec;
        rec = null;
        if (r != null) {
            try {
                r.stop();
            } catch (Exception ignored) {}
        }
        if (t != null) {
            try {
                t.join(500);
            } catch (InterruptedException ignored) {}
        }
        if (r != null) r.release();
        synchronized (lock) {
            wantCapture = false;
            capturing = false;
            if (out != null) {
                try {
                    out.close();
                } catch (Exception ignored) {}
            }
            out = null;
            file = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeRecorder();
        super.handleOnDestroy();
    }
}
