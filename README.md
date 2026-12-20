# Song-Studio

Deine private App zum Songs-Bauen: Beat laden, analysieren, Text im Takt schreiben, aufnehmen, mixen und exportieren.
Alles läuft **direkt auf deinem Handy** („local-first“): kein Konto, kein Server, deine Daten bleiben auf dem Gerät.

## Stand: Phase 1 von 7

| Funktion | Status |
|---|---|
| Projekte anlegen, öffnen, umbenennen, löschen | fertig |
| Beat als Datei laden (mp3, wav, m4a) | fertig |
| Beat per YouTube-/Video-Link laden | nur in der Android-App, noch ungetestet |
| Wellenform, Play/Pause, Loop, Springen durch Tippen | fertig |
| Beat zuschneiden (grüne Griffe ziehen oder „START HIER“ / „ENDE HIER“) | fertig |
| Speicheranzeige in den Einstellungen | fertig |
| Analyse (BPM, Tonart, Takte …) | Phase 2 |
| Text, Aufnahme, Mix, Export | Phasen 3–6 |

## App aufs Handy (Android)

Die APK wird bei jeder Änderung automatisch von GitHub gebaut. Du musst nichts installieren.

### Einmalig: Signatur-Schlüssel bei GitHub hinterlegen

Damit sich neue Versionen als **Update** installieren lassen (ohne Datenverlust), muss jede APK mit demselben privaten Schlüssel signiert sein. Der Schlüssel liegt nicht im öffentlichen Code, sondern als geheimer Eintrag („Secret“) bei GitHub:

1. Öffne die Datei `SIGNING-KEY-PRIVAT.txt`. Sie liegt nur in der Claude-Sitzung und wird nicht hochgeladen. Speichere sie zusätzlich irgendwo sicher, z.B. in deinem Passwort-Manager.
2. Öffne auf GitHub dein Repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
3. Lege zwei Secrets an. Name und Wert stehen jeweils in der Datei:
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEYSTORE_B64` (die lange Zeile komplett kopieren)
4. Fertig. Ab dem nächsten Build ist jede APK richtig signiert.

### Installieren und aktualisieren

1. Öffne auf dem Handy die Seite **Releases** des Repos: `https://github.com/senxyt/bd-music/releases`
2. Tippe bei **„Song-Studio (neueste APK)“** auf **`song-studio.apk`**, dann lädt die Datei herunter.
3. Öffne die heruntergeladene Datei. Beim ersten Mal fragt Android, ob dein Browser bzw. Datei-Manager Apps installieren darf. Erlaube das mit **„Aus dieser Quelle zulassen“**.
4. Tippe auf **Installieren**. Falls „Play Protect“ warnt: **Trotzdem installieren** (die App ist nicht im Play Store, darum kommt die Warnung).

**Updates:** Lade einfach die neue APK herunter und installiere sie über die alte. Deine Projekte bleiben erhalten.
**Achtung:** Wenn du die App *deinstallierst*, sind alle Projekte weg. Eine Sicherung als ZIP-Datei kommt in Phase 6.

## Im Browser am PC ausprobieren (optional)

Nur nötig, wenn du am Computer testen willst. Der Link-Import funktioniert im Browser nicht, nur in der App.

1. Installiere **Node.js** (Version 22 oder neuer) von https://nodejs.org (einfach „LTS“ herunterladen und durchklicken).
2. Lade das Projekt herunter: Auf GitHub **Code → Download ZIP**, dann entpacken.
3. Öffne im entpackten Ordner ein Terminal:
   - Windows: im Ordner oben in die Adresszeile `cmd` tippen und Enter drücken
   - Mac: Rechtsklick auf den Ordner → „Neues Terminal beim Ordner“
4. Diese zwei Befehle eingeben (jeweils Enter):
   ```
   npm install
   npm run dev
   ```
5. Öffne im Browser die Adresse, die angezeigt wird (meist `http://localhost:5173`).

Mit `Strg + C` im Terminal stoppst du die App wieder.

## Geplante Funktionen

1. **Beat importieren**: Link oder Datei, Vocals entfernen (Phase 6), zuschneiden
2. **Beat-Analyse**: BPM, Tonart, Taktart, Takte, Struktur (Intro/Part/Hook), bester Einstieg, Silben pro Takt
3. **Text-Editor**: eine Zeile = ein Takt, Silbenzähler, Hook-Bausteine, Reimvorschläge
4. **Aufnahme**: Vorzähler, Metronom, Teleprompter, mehrere Takes, Punch-in, Adlibs/Doubles
5. **Mix & Master**: einfache Regler, Autotune, Presets, Master auf -14 LUFS
6. **Extras**: Loop & Tempo zum Üben, Export (mp3/wav, Spuren, Musik-Ordner), Projekt-Sicherung als ZIP, Speicher aufräumen

## Für Entwickler

- `src/storage/`: Speicher-Schicht. Browser nutzt IndexedDB, Android nutzt SQLite und App-Ordner.
- `src/audio/`: Wiedergabe und Wellenform
- `android/app/src/main/java/de/songstudio/app/LinkImportPlugin.java`: Link-Import mit yt-dlp auf dem Handy
- `.github/workflows/android-apk.yml`: automatischer APK-Build
