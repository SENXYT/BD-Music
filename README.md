# Song-Studio

Deine private App zum Songs-Bauen: Beat laden, analysieren, Text im Takt schreiben, aufnehmen, mixen und exportieren.
Alles läuft **direkt auf deinem Handy** („local-first“): kein Konto, kein Server, deine Daten bleiben auf dem Gerät.

## Stand: Phase 4 von 7

| Funktion | Status |
|---|---|
| Projekte anlegen, öffnen, umbenennen, löschen | fertig |
| Beat als Datei laden (mp3, wav, m4a) | fertig |
| Beat per YouTube-/Video-Link laden | fertig (nur in der Android-App) |
| Wellenform, Play/Pause, Loop, Springen durch Tippen | fertig |
| Beat zuschneiden (grüne Griffe ziehen oder „START HIER“ / „ENDE HIER“) | fertig |
| Speicheranzeige in den Einstellungen | fertig |
| Beat-Analyse: BPM, Tonart, Taktart, Takte, Sekunden pro Takt | fertig, bitte mit echten Beats testen |
| Struktur (Intro / Part / Hook / Outro), Einstieg, Silben pro Takt | fertig, bitte testen |
| Korrekturen: Tempo ½× / 2×, Takt 1 früher/später, 4/4 ↔ 3/4, Klick zum Prüfen | fertig |
| Text schreiben im Takt-Raster (eine Zeile = ein Takt), Silbenzähler, Hook-Baustein | fertig, bitte testen |
| Aufnahme mit Teleprompter, Vorzähler, Takes, Punch-in, 3 Spuren (Haupt/Double/Adlib) | fertig, bitte testen |
| Mix, Export | Phasen 5–6 |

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

## Beat-Analyse benutzen

1. Beat laden (Link oder Datei). Die Analyse startet danach von selbst, sie dauert ein paar Sekunden.
2. Oben im Anzeigefeld stehen **BPM, Tonart, Taktart, Anzahl Takte** und die **Länge eines Takts** in Sekunden.
3. Über der Wellenform siehst du die **Abschnitte** (Intro, Part, Hook, Outro). Tippe auf einen Abschnitt, um dorthin zu springen. Die gestrichelte Linie **EINSTIEG** zeigt, wo du anfängst zu rappen bzw. zu singen.
4. **ZUM EINSTIEG ▸** spielt ab einem Takt vor dem Einstieg.
5. **SILBEN PRO TAKT** zeigt grob, wie viele Silben in einen Takt passen: langsam, normal, schnell.
6. **Prüfen:** Schalte **KLICK** an und drücke Play. Der hohe Klick ist Takt 1, die tiefen Klicks sind die anderen Schläge. Wenn es nicht passt:
   - Klick doppelt so schnell oder halb so schnell wie gefühlt → **½×** oder **2×**
   - Der hohe Klick liegt nicht auf der „Eins“ → **◂ 1** (früher) oder **1 ▸** (später), bis es passt
   - Walzer-Gefühl → **3/4**
7. Wenn du den Zuschnitt änderst, erscheint **NEU ANALYSIEREN**.

## Text schreiben (TEXT-Modus)

1. Oben auf **TEXT** tippen. Der Song ist nach der Analyse in Abschnitte eingeteilt (Intro, Hook, Part …).
2. **Eine Zeile = ein Takt.** Links steht die Taktnummer, rechts die Silben der Zeile.
3. Oben wählst du das **Ziel**: wie viele Silben in einen Takt passen sollen (langsam, normal, schnell).
   Die Zahl rechts ist **grün**, wenn es passt, **orange**, wenn es zu viele Silben sind, und weiß, wenn noch Platz ist.
4. **Enter** springt in den nächsten Takt. Löschen in einer leeren Zeile springt zurück.
5. Text in **(runden Klammern)** ist ein Adlib und zählt nicht mit, z.B. `Wir sind hier (yeah)`.
6. **Hook:** Du schreibst sie einmal, sie steht dann automatisch in allen Hooks (Baustein).
   Soll eine Hook anders sein: **EIGENER TEXT** antippen. **ALS BAUSTEIN** macht sie wieder gleich.
7. **Zum Mithören:** PLAY drücken. Der aktuelle Takt wird grün markiert, mit **MITLAUFEN** scrollt der Text mit.
   **Taktnummer antippen** spielt ab einen Takt vorher. **LOOP** an einem Abschnitt wiederholt nur diesen Teil.
8. Längeren Text aus einer anderen App einfügen: Er wird automatisch auf die Takte verteilt (Leerzeilen und Überschriften wie `[Hook]` fallen weg).
9. Unten: **TEXT KOPIEREN** (ganzer Song mit Überschriften, z.B. für WhatsApp oder Notizen).

Der Text wird automatisch gespeichert. Der Silbenzähler ist eine Schätzung (für deutsche Texte gebaut, häufige englische Wörter wie „yeah“, „life“, „baby“ kennt er).

## Aufnehmen (REC-Modus)

**Vorher einmal:** Im REC-Modus unten **EINRICHTUNG** öffnen → Kopfhörer abziehen, Lautstärke mittel bis laut, leise sein → **LATENZ MESSEN**. Dann liegen deine Takes genau auf dem Beat.

1. **Kopfhörer aufsetzen** (am besten mit Kabel). Sonst nimmt das Mikro den Beat mit auf.
2. **SPUR** wählen: **HAUPT** (deine Stimme), **DOUBLE** (dieselben Zeilen nochmal, klingt fetter) oder **ADLIB** (Einwürfe). Die rote Spur wird aufgenommen.
3. **BEREICH** wählen: z.B. **PART 1**, **HOOK 1** oder **GANZER SONG**. Mit **VON TAKT / BIS TAKT** kannst du einzelne Takte wählen (Punch-in: nur die Stelle neu aufnehmen, die nicht gut war).
4. **REC** drücken. Beim ersten Mal fragt Android nach dem Mikrofon → **Zulassen**.
5. Ein Takt **Vorzähler** (1 2 3 4), dann zeigt der **Teleprompter** deine aktuelle Zeile groß, die nächste darunter. Die Aufnahme stoppt am Ende des Bereichs von selbst (oder mit **STOP**).
6. Der neue Take ist gleich **AKTIV** (zu hören). Unter **TAKES** kannst du jeden Take **ANHÖREN** und mit **NEHMEN** einen anderen auswählen. Bei Überschneidung gilt der zuletzt gewählte.
7. **HÖREN / STUMM** unter jeder Spur schaltet sie zum Anhören an oder aus.

Tipps:
- Setzt du kurz vor dem Takt ein (Auftakt), wird das automatisch mitgenommen.
- Klingt ein Take zu spät/zu früh: beim Take auf **▾** → **−10 MS / +10 MS**. Für alle neuen Takes: in der Einrichtung die Latenz mit **−5 / +5** anpassen.
- **Bluetooth-Kopfhörer** verzögern stark, dort klappt das Messen nicht. Latenz dann von Hand einstellen (oft 150–250 ms) oder Kabel-Kopfhörer nehmen.
- Pegel-Anzeige: grün ist gut, orange laut, rot = übersteuert (etwas weiter weg vom Mikro).

## Im Browser am PC ausprobieren (optional)

Nur nötig, wenn du am Computer testen willst. Der Link-Import funktioniert im Browser nicht, nur in der App.

1. Installiere **Node.js** (Version 24 oder neuer) von https://nodejs.org (einfach „LTS“ herunterladen und durchklicken).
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
- `src/audio/`: Wiedergabe, Wellenform, Klick
- `src/analysis/`: Beat-Analyse in TypeScript (läuft im Web Worker). Prüfen mit synthetischen Test-Beats:
  `python3 scripts/gen_test_beats.py /tmp/beats && npx tsx scripts/eval-analysis.ts /tmp/beats`
- `src/lyrics/`: Songtext im Takt-Raster (`layout.ts`) und Silbenzähler (`syllables.ts`). Prüfen: `npx tsx scripts/eval-syllables.ts`
- `android/app/src/main/java/de/songstudio/app/LinkImportPlugin.java`: Link-Import mit yt-dlp auf dem Handy
- `.github/workflows/android-apk.yml`: automatischer APK-Build
