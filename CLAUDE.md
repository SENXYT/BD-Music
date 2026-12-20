# CLAUDE.md – Projektgedächtnis „Song-Studio“

> Diese Datei IMMER zuerst lesen, bevor weitergearbeitet wird. Nach jedem Arbeitsschritt aktualisieren.

## Projekt in einem Satz
Private App zum Song-Erstellen für Rapper/Sänger: Beat importieren → analysieren → Text im Takt-Raster schreiben → aufnehmen → mixen/mastern → exportieren.
Nutzer ist kein Programmierer: Anleitungen kurz, deutsch, Schritt für Schritt. Nach jeder Phase Ergebnis zeigen, bei Design-Entscheidungen vorher fragen.

## Architektur: LOCAL-FIRST (Entscheidung Nutzer, 20.12.2026)
- **Alles läuft und speichert auf dem Handy.** Kein Login, kein Server, kein Supabase/R2 (vorerst).
- **Kein Python-Backend mehr** im Plan: YouTube-Import, Analyse und Vocal-Trennung laufen on-device.
- Speicherung Android: Projekte/Texte/Einstellungen in **SQLite** (`@capacitor-community/sqlite`), Audio (Beats, Takes, Exporte) als Dateien im App-Speicher (`@capacitor/filesystem`, `Directory.Data`).
- Speicherung Browser (zum Entwickeln/Testen am PC): IndexedDB, gleiche Schnittstelle.
- **Speicher-Schicht** (`src/storage/`): Die App spricht NUR mit der Schnittstelle `StorageBackend`, nie direkt mit SQLite/IndexedDB/Filesystem. Später kann ein `CloudSync`-Modul (Supabase + Cloudflare R2) als optionales Backup danebengesetzt werden, ohne die App umzubauen.
- Sicherung durch den Nutzer: **Projekt-Export/-Import als ZIP** (project.json + Audio-Dateien), z.B. für Google Drive.
- Fertige Songs zusätzlich in den öffentlichen Musik-/Download-Ordner exportieren.
- Einstellungen → **Speicherverwaltung**: belegter Platz anzeigen, alte Takes und Temp-Dateien löschen.

### On-device-Umsetzung (geplant)
| Funktion | Umsetzung | Risiko |
|---|---|---|
| YouTube/Video-Link | Eigenes Capacitor-Plugin (Java) `LinkImportPlugin` mit `youtubedl-android` 0.18.1 (enthält yt-dlp + Python + ffmpeg) | Nur in der APK, nicht im Browser. APK ist dadurch ~107 MB (arm64 + armv7). yt-dlp kann in den Einstellungen aktualisiert werden. |
| Datei-Import mp3/wav/m4a | WebView `decodeAudioData`, Originaldatei wird gespeichert (kein WAV-Umwandeln nötig) | gering |
| Zuschneiden | Nicht-destruktiv: Start/Ende als Projektdaten | gering |
| Beat-Analyse | TypeScript/WASM im Web Worker (Onset/Tempo, Chroma-Tonart, Novelty-Struktur) | Genauigkeit testen |
| Vocal-Trennung | Demucs/htdemucs als ONNX-Modell im Worker (onnxruntime-web) | Langsam auf dem Handy (mehrere Minuten pro Song), großer Download/Model (~80 MB) |

### Build ohne Programmierkenntnisse
- APK wird automatisch über **GitHub Actions** gebaut und als Release `apk-latest` veröffentlicht. Nutzer lädt die APK auf dem Handy herunter.

### Lokaler Android-Build in der Claude-Sitzung (Anleitung für Claude)
- Umgebung „bd-music“ erlaubt `dl.google.com` (Android-SDK). SDK nach `/opt/android-sdk` installieren (cmdline-tools → `sdkmanager "platforms;android-37" "build-tools;37.0.0" "platform-tools"`).
- **Node 24 nötig** (Capacitor-CLI 9): Tarball von nodejs.org nach `/opt/node24`, dann `export PATH=/opt/node24/bin:$PATH`.
- Maven Central liefert oft 429 → lokal Init-Skript `~/.gradle/init.d/central-mirror.gradle`, das auf `https://maven-central.storage-download.googleapis.com/maven2/` umleitet (nicht ins Repo).
- Signieren lokal: `SONGSTUDIO_KS_PASS` = Zeile 5 aus `SIGNING-KEY-PRIVAT.txt`, Keystore `android/app/songstudio.keystore` (beides nicht im Repo; Backup im Scratchpad, geht mit der Sitzung verloren).
- Build: `npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`

## Tech-Stack
- React 19 + Vite + TypeScript + Tailwind v4, mobil-first
- Capacitor 9 (Android, AGP 9.4, Gradle 9.8, compileSdk 37, minSdk 26), Node ≥ 24
- Schriften lokal über `@fontsource` (offline-fähig): Barlow Condensed (UI) + IBM Plex Mono (Zahlen)
- App liegt im Repo-Wurzelordner (`package.json`, `src/`, `android/`)

## Phasen (aktualisiert für local-first)
| # | Inhalt | Status |
|---|--------|--------|
| 1 | Setup, Speicher-Schicht, Datei-Upload, Wiedergabe, Wellenform, Zuschneiden, Projekte; Android-Gerüst + automatischer APK-Build; Link-Import on-device | **fertig** (Nutzer: YouTube-Download klappt auf dem Handy) |
| 2 | Beat-Analyse on-device + Anzeige (Takte, Abschnitte, Einstieg, Silben) | **gebaut, wartet auf Nutzer-Test** |
| 3 | Text-Editor mit Takt-Raster und Silbenzähler | **gebaut, wartet auf Nutzer-Test** |
| 4 | Aufnahme mit Teleprompter und Takes | **gebaut, wartet auf Nutzer-Test** |
| 5 | Mix & Master | offen |
| 6 | Vocal-Trennung, Export (Song/Spuren, Musik-Ordner), ZIP-Projekt-Export/-Import, Speicherverwaltung, Reime, Loop/Tempo | offen |
| 7 | Share-Target, Feinschliff, Installationsanleitung APK | offen |

## Aktueller Stand
- Design entschieden: **Variante B „Mischpult“**, Signalgrün `#3BE37A`, Modus-Schalter oben (BEAT/TEXT/REC/MIX/EXP).
  - Entwurf: https://claude.ai/artifact/Asm4PQeXi9sm7XxjmAAKXN (privat beim Nutzer)
- Phase 1 fertig. Phase 2 (Analyse), Phase 3 (Text) und Phase 4 (Aufnahme) gebaut und gepusht; Nutzer testet auf dem Handy (Feedback abwarten, dann Phase 5).
- Phase 3 lag auf Branch `claude/affectionate-gates-ltz7bo`; Phase 4 baut darauf auf (Branch `claude/affectionate-mayer-csf5hg`).
- Nutzer-Entscheidungen Phase 3 (20.12.2026): **Zeilen-Raster** (jede Zeile = ein Takt, Nummer links, Silben rechts) und **Hook als Baustein** (einmal schreiben, in allen Hooks wiederholt, pro Hook auf eigenen Text umschaltbar).
- Nutzer-Entscheidungen Phase 4 (20.12.2026): Teleprompter **„Große Zeile“** (aktueller Takt groß, davor klein, danach mittel/klein, Schlag-Kästchen), **abschnittweise** aufnehmen mit Takes + Punch-in, **3 Spuren** Haupt/Double/Adlib.

## Fortschritt Phase 3 (Text)
- [x] `Project.lyrics` (`Lyrics` in `storage/types.ts`): `bars` (Text je Taktnummer), `hook` (Baustein), `ownHooks` (Starttakte mit eigenem Text), `flow` (Silben-Ziel)
- [x] `src/lyrics/layout.ts`: Blöcke aus Analyse-Abschnitten; Hook mit Text in eigenen Takten gilt automatisch als „eigen“ (sonst verschwände Text, der ohne Beat geschrieben wurde); Text hinter dem letzten Takt → Block „ÜBRIGE ZEILEN“; Baustein ohne Hook → Block „HOOK-BAUSTEIN“. Ohne Analyse: ein Block „TEXT“, wächst mit.
- [x] `src/lyrics/syllables.ts`: Vokalgruppen + Doppellaute, Ausnahmeliste Englisch, Zahlen als deutsche Wörter (187, 1999, 24/7), Abkürzungen (BMW), (Klammern) = Adlib zählt nicht. Prüfstand `scripts/eval-syllables.ts`: 34/34.
- [x] `src/screens/TextScreen.tsx`: Kopfleiste (PLAY, KLICK, MITLAUFEN, TAKT x.y, Ziel LANGSAM/NORMAL/SCHNELL – beim Tippen ausgeblendet), Zeilen als Textfelder (Enter = nächster Takt, Löschen in leerer Zeile = zurück, mehrzeiliges Einfügen verteilt auf Takte), Silben farbig (grün passt / orange zu viel) + Mini-Pegel, Taktnummer = ab einen Takt vorher abspielen, LOOP pro Abschnitt (setzt `player.range`, beim Verlassen zurück), Intro/Outro leer = eingeklappt, TEXT KOPIEREN / LÖSCHEN.
- [x] Speichern verzögert (`updateLyrics`, 800 ms) + sofort bei Projektwechsel / App im Hintergrund (`flushPending`); beim Löschen des Projekts wird offenes Speichern verworfen.
- [x] Browser-Test (Playwright, Preview-Build): Tippen, Enter, Einfügen, Baustein/eigene Hook, Abspielen + Markierung, Loop, Neuladen, Kopieren, Schreiben ohne Beat → Beat laden, keine Konsolenfehler
- [ ] Nutzer-Test auf dem Handy (Tastatur, Silbenzähler mit echten Texten)
- Reimvorschläge bewusst nicht in Phase 3 (Phase 6 „Reime“, braucht Wortliste).

## Fortschritt Phase 4 (Aufnahme)
- [x] `Project.recording` (`Recording`/`Take`/`VocalLane` in `storage/types.ts`): Takes mit Songzeiten (wie Analyse: absolut zur Beat-Originaldatei) `start` (1. Sample, Latenz abgezogen), `in`/`out` (hörbar), `fromBar`/`toBar`, `usedAt` (ausgewählt; neuer liegt bei Überschneidung oben), `peaks` (Mini-Wellenform), `peak`, `latency`. `muted` = stumme Spuren. Audio als WAV 16 Bit mono (FileKind `take`).
- [x] `src/recording/mic.ts`: getUserMedia ohne Echo-/Rausch-/Pegelfilter, AudioWorklet (als Blob-URL eingebettet) im gemeinsamen AudioContext liefert Stücke mit `currentFrame` → sample-genaue Zuordnung. Songzeit = `clock.songTime + (frame/sr − clock.ctxTime) − latenz`.
- [x] `src/audio/engine.ts` `BeatPlayer`: Start mit 40 ms Vorlauf (`LEAD`) zu fester AudioContext-Zeit (`clock`), `play(from, {preRoll})` erlaubt Start vor dem Zuschnitt (nur Klick), `countInUntil` = Vorzähler-Klicks auch ohne KLICK, `setVocals()` plant Gesangs-Clips pro Durchgang (auch in Schleife, mit 6-ms-Blenden).
- [x] `src/recording/takes.ts`: `resolveClips` (pro Spur, zuletzt gewählt gewinnt; `exclude` = Bereich der aufnehmenden Spur stumm; `preview` = Take vorhören), `addTake`/`setTakeUsed` (ganz verdeckte Takes werden abgewählt), `detectBounds` (Auftakt nur nach ≥150 ms Pause bis 2 Schläge vorher; Ausklingen bis 1 Schlag nur wenn das Wort endet – sonst würde beim Punch-in Mitgerapptes den alten Take überschreiben).
- [x] `src/recording/latency.ts`: 8 Klicks über Lautsprecher, Einsatz im Mikro suchen, Median ±4 ms; Einstellung `recLatency` ({ms, source}). Ohne Messung Schätzung aus `baseLatency + outputLatency + Track-latency`.
- [x] `src/screens/RecScreen.tsx` + `Teleprompter.tsx`: REC/STOP, HÖREN, KLICK, Teleprompter, Pegel (MIKRO AN/AUS), Spuren (rot = Aufnahme, HÖREN/STUMM), Bereich (Abschnitte + GANZER SONG + VON/BIS TAKT), Takes (ANHÖREN, NEHMEN/AKTIV/AKTIV (TEILS), ±10 ms, LÖSCHEN), EINRICHTUNG (Latenz messen/±5). Auto-Stopp 1 Schlag nach Bereichsende; App im Hintergrund → stoppen + speichern; während der Aufnahme Modus/Projekte gesperrt (`studio.recBusy`).
- [x] Android: `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` im Manifest (Capacitor fragt bei getUserMedia selbst), `ScreenPlugin.java` hält den Bildschirm während der Aufnahme an (`src/native/screen.ts`, im Browser Wake Lock).
- [x] Prüfstand `scripts/eval-takes.ts`: 15/15 (Auftakt/Ausklingen, Punch-in, Vorhören, Stumm, Abwählen).
- [x] Browser-Test (Playwright, Preview-Build, Fake-Mikro): 3 Takes + Punch-in (AKTIV/AKTIV (TEILS)/NEHMEN), Double-Spur, Verwerfen, früh stoppen, Neuladen, BEAT/TEXT mit Spuren, keine Konsolenfehler. **Loopback-Test** (Ausgang → „Mikro“): Latenz gemessen 22 ms (8/8), aufgenommener Beat liegt 0,4 ms neben dem Original.
- [ ] Nutzer-Test auf dem Handy (Mikro-Berechtigung, Latenz messen, Sync mit Kabel-Kopfhörern, Bildschirm bleibt an)

## Plan Phase 2 (Beat-Analyse)
- Eigene DSP in TypeScript (`src/analysis/`), läuft im Web Worker, keine externe Bibliothek. Testbar in Node mit synthetischen Beats (`scripts/`).
- Ablauf: getrimmter Bereich → OfflineAudioContext Mono 22050 Hz → Worker: STFT (2048/512) → Mel-Onset-Hüllkurve, Tieftonbereich, Chroma.
- Tempo: Autokorrelation + Prior (um ~100 BPM) → starres Beat-Raster per Feinsuche (Periode + Phase); BPM auf ganze Zahl einrasten wenn nah.
- Downbeat (Takt 1): Kick/Tiefton, Akkordwechsel (Chroma-Neuheit), Energiesprünge, Backbeat. Taktart 4/4 (3/4 nur wenn deutlich).
- Tonart: Chroma-Summe × Krumhansl-Profile.
- Struktur: Takt-Merkmale (Energie, Tief/Hoch, Onset, Chroma) → Neuheitskurve → Grenzen (auf 4er-Raster gezogen) → Labels Intro/Part/Hook/Outro per Energie + Wiederholung.
- Einstieg = erster Takt nach dem Intro. Silben/Takt = Rate (3,2 / 4,8 / 6,6 Silben pro Sekunde) × Taktlänge.
- Korrekturen in der App: BPM ½×/2×, Takt 1 um einen Schlag verschieben, Taktart 4/4↔3/4.
- Ergebnis im Projekt als kompaktes Raster gespeichert (bpm, beatPeriod, firstDownbeat, beatsPerBar, barCount, key, sections, entryBar) + Zuschnitt-Schnappschuss (veraltet, wenn Zuschnitt geändert).

## Fortschritt Phase 2
- [x] DSP `src/analysis/analyze.ts` + `dsp.ts` (Tempo, Raster, Takt 1, Taktart, Tonart, Struktur, Einstieg)
- [x] Testbeats `scripts/gen_test_beats.py` (8 Fälle inkl. Endlosschleife, Rauschen+Swing, 3/4) + `scripts/eval-analysis.ts`: **56/56**. `CUT=1.3` (Anschnitt mitten im Takt): 32/32; `CUT=7.77`: 27/32 (reine Schleife → Tonart mehrdeutig; 3/4 angeschnitten → falsche Taktart; Randfall Takt 1 knapp vor 0).
- [x] Worker `worker.ts` (Merkmale im Cache → Korrekturen in ms), `client.ts` (OfflineAudioContext Mono 22050 Hz), `flow.ts` (Takt/Schlag, Silben, veraltet?)
- [x] `Project.analysis` (`BeatAnalysis` in `storage/types.ts`, Zeiten absolut zur Originaldatei, Zuschnitt-Schnappschuss, `overrides`)
- [x] UI: LCD (BPM/Tonart/Taktart/Takte/s pro Takt), Abschnitts-Leiste (antippen = springen), Taktlinien, EINSTIEG-Markierung, Lineal in Takten, Position TAKT x.y / AUFTAKT, Analyse-Feld (Einstieg, Silben, Korrekturen, KLICK-Metronom), „NEU ANALYSIEREN“ bei geändertem Zuschnitt. Analyse startet automatisch nach Import.
- [x] Browser-Test (Playwright, dev + preview-Build): Analyse ~1,4–1,9 s inkl. Dekodieren, Korrekturen, Neuladen, veraltet → neu analysieren, keine Konsolenfehler
- [x] Echte Musik (librosa-Beispiele, CC): Vibe Ace 130 (librosa 129) ok; Choice 68 (librosa 136, Halbtempo-Frage, Takt-1-Sicherheit 5 %); Fishin' 88,5 3/4 (librosa 117,5; Stück im 6/8-Gefühl, Taktlänge identisch)
- [ ] Nutzer-Test auf dem Handy mit eigenen Beats (BPM, Takt 1, Hook-Erkennung)

### Erkenntnisse Analyse
- Kick-Hinweis (Tiefband-Flux) mit dB-Untergrenze −10 dB, sonst zählen Einsätze aus Stille zu stark; Gesamt-Onset (Timing) bleibt −80 dB (sonst +11 ms Versatz).
- Takt-Pegel: Mittelwert der dB-Werte mit Untergrenze (Bandmax − 45 dB); Leistungsmittel ist von Kick/Bass dominiert → Hooks fallen nicht auf.
- Normierung der Takt-Merkmale mit Mindest-Streuung (1,5 dB), sonst erzeugt eine gleichförmige Schleife Schein-Grenzen.
- Grenzen: Prominenz-Spitzen der Neuheitskurve; am Rand (< 4 Takte) nur bei Leise/Laut-Wechsel; 4er-Raster-Lage aus den Grenzen selbst (Zuschnitt kann mitten in Phrase beginnen).
- Hook = dichtere Gruppe (Energie+Höhen+Mitten+Onsets) per bester Zweiteilung; 400–4000 Hz-Band wichtig für Hook-Melodien.
- Tonart: Bass an Phrasenanfängen (aus Abschnitten abgeleitet) gegen Dur/Moll-Verwechslung; Tonart immer aus automatischer Analyse (unabhängig von Korrekturen).
- BEHOBEN (Nutzer-Meldung Build 11): Nach Korrekturen (2×, Takt 1 verschieben) zerfiel die Struktur in viele Parts ohne Hook, weil die Abschnitte auf dem korrigierten Raster neu erkannt wurden. Jetzt: Abschnitte immer aus der automatischen Analyse, per `mapSections` zeitgenau auf das neue Raster übertragen.

## Fortschritt Phase 1
- [x] Projekt-Gerüst (Vite/React/TS/Tailwind, Fonts, Design-Tokens), im Browser getestet (Playwright)
- [x] Speicher-Schicht (Schnittstelle + IndexedDB + SQLite/Filesystem) – IndexedDB getestet, SQLite noch nicht auf Gerät
- [x] Datei-Import, Wellenform, Wiedergabe, Loop, Zuschneiden (Griffe + Tasten), Zeitanzeige
- [x] Projektliste (neu, öffnen, umbenennen, löschen), Einstellungen mit Speicheranzeige
- [x] Capacitor Android + Workflow `.github/workflows/android-apk.yml` (Release `apk-latest`)
- [x] Link-Import-Plugin `LinkImportPlugin.java` (youtubedl-android 0.18.1) – kompiliert, **auf Gerät noch ungetestet**
- [x] README Start-Anleitung
- [x] Android-Build lokal geprüft: APK baut, signiert mit eigenem Schlüssel (SHA-256 c3d651fe…), ~107 MB
- [x] Secrets korrekt; CI-Build 8 (e0e681b) grün, Release-APK geprüft: signiert mit eigenem Schlüssel (SHA-256 c3d651fe…), versionCode 8 CI-Schritt prüft Länge/Passwort und meldet Fehler als Annotation (lesbar über check-runs/annotations).
- [x] Erster CI-Build grün (Release `apk-latest` vorhanden, noch ohne Secrets → Debug-Schlüssel)
- [x] App-Icon + dunkler Splash (`assets/`, erzeugt mit `npx @capacitor/assets generate --android`)
- [ ] Test auf echtem Handy durch Nutzer

## Dateien / Aufbau
- `src/storage/` Speicher-Schicht (`types.ts` Schnittstelle, `webBackend.ts`, `nativeBackend.ts`, `index.ts` wählt aus)
- `src/audio/engine.ts` AudioContext, Dekodieren, Peaks, `BeatPlayer` (inkl. Klick auf dem Raster)
- `src/import/linkImport.ts` Brücke zum nativen Plugin
- `src/state/useStudio.ts` zentrale App-Logik (Projekt, Audio, Import, Analyse + Korrekturen)
- `src/analysis/` Beat-Analyse (`analyze.ts` DSP, `dsp.ts` FFT/Mel/Chroma, `worker.ts`, `client.ts`, `flow.ts` Raster-Helfer)
- `src/screens/AnalysisPanel.tsx` Analyse-Feld im BEAT-Modus
- `src/lyrics/` Songtext (`layout.ts` Blöcke/Baustein/Export, `syllables.ts` Silbenzähler), `src/screens/TextScreen.tsx` TEXT-Modus
- `scripts/eval-syllables.ts` Prüfstand Silbenzähler
- `src/recording/` Aufnahme (`mic.ts` Mikro + Worklet, `latency.ts` Messung, `takes.ts` Takes/Spuren/Auftakt, `wav.ts`), `src/screens/RecScreen.tsx` + `Teleprompter.tsx` REC-Modus, `src/native/screen.ts` Bildschirm an
- `scripts/eval-takes.ts` Prüfstand Takes
- `scripts/gen_test_beats.py` + `scripts/eval-analysis.ts` Prüfstand (DEBUG=1 für Zwischenwerte, CUT=s für Anschnitt)
- `src/screens/` Beat, Projekte, Einstellungen, Platzhalter; `src/ui/` Bedienelemente, Wellenform, Icons
- `android/app/src/main/java/de/songstudio/app/` MainActivity + LinkImportPlugin + ScreenPlugin
- Signatur: Schlüssel NIE ins Repo (Repo ist öffentlich). CI holt ihn aus Secrets `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD`; ohne Secrets signiert Gradle mit zufälligem Debug-Schlüssel (dann kein Update über alte APK möglich). Lokal: `android/app/songstudio.keystore` + Env `SONGSTUDIO_KS_PASS` (beides gitignored/nicht im Repo).

## Entscheidungen
- Farben: Flächen `#0A0A0A`, `#0F1F17`, `#1B3A2A`; Akzent Signalgrün `#3BE37A` für Aktives, Rot `#FF3B30` nur für REC, Amber `#FFA12B` für Warnungen.
- Formen: 4px Radius, 1px Linien `#1B3A2A`, Hardware-Tasten mit 3px Unterkante, Beschriftung unter Tasten (Siebdruck-Stil).
- Zahlen (BPM, Takte, Zeiten, dB) immer Monospace (IBM Plex Mono).
- Verboten: lila/blaue Verläufe, Glas/Blur, Glow, Emojis als Icons, generische Schatten-Karten.
- Icons: eigene Inline-SVG-Linien-Icons.
- Beat wird im Originalformat gespeichert (kein WAV-Umwandeln), Zuschnitt nicht-destruktiv.
- APK = Debug-Build (WebView-Debugging möglich); versionCode = GitHub-Run-Nummer; Release-Tag `apk-latest`.
- Noch nicht fertige Funktionen werden sichtbar, aber deaktiviert mit Hinweis „Phase X“ angezeigt.

## Bekannte Bugs / Einschränkungen
- BEHOBEN (Build ≥ 10): Link-Import schlug fehl, weil die in youtubedl-android 0.18.1 eingebaute yt-dlp-Version (2025.11.12) zu alt war; Fehlermeldung zeigte nur die WARNING-Zeile. Jetzt: Auto-Update max. 1×/Tag vor dem Download, bei Fehler Update + 1 Wiederholung, `--no-warnings`, nur ERROR-Zeilen werden angezeigt. Titel/Länge per `--print-to-file after_move:` statt extra `getInfo`-Aufruf. Auf dem Gerät noch zu bestätigen.
- Link-Import geht nur in der Android-App (Browser kann YouTube nicht laden).
- Kein Zugriff auf GitHub-Actions-Logs aus der Claude-Umgebung (Proxy sperrt `/actions`); Check-Runs (Status) sind lesbar → Fehler lieber lokal nachbauen.
- Release-Build hat `minifyEnabled true` → vor Nutzung ProGuard-Regeln für youtubedl-android/Jackson ergänzen (aktuell nur Debug-Build im Einsatz).
- Kein Emulator in der Sitzung: SQLite-Speicher und Link-Import sind nur kompiliert, nicht ausgeführt.
- Tempo-Regler und „Vocals entfernen“ sind sichtbar, aber deaktiviert (Phase 6).
- Aufnahme (Phase 4) auf dem Gerät ungetestet. Risiken: Android-WebView schaltet bei offenem Mikro evtl. in den Telefon-Modus (leiser/anderer Ausgang) – mit `echoCancellation:false` sollte das nicht passieren; Bluetooth-Kopfhörer: Messung geht nicht (Mikro hört nichts), Latenz von Hand. Takes sind WAV (~5,8 MB/Minute bei 48 kHz) → Speicherverwaltung in Phase 6.
- Takes spielen in allen Modi mit (BEAT/TEXT/REC); Lautstärke pro Spur kommt mit Phase 5 (MIX).

## Offene Fragen an den Nutzer
- Repo ist öffentlich – soll es privat werden? (empfohlen für private App)
- Bitte APK auf dem Handy testen: Datei-Import, YouTube-Link, Neustart der App (bleibt das Projekt?)
- Phase 3 testen: Schreiben mit Handy-Tastatur (springt Enter in die nächste Zeile?), stimmen die Silben ungefähr, Hook-Baustein verständlich?
- Phase 4 testen: Mikro-Erlaubnis, LATENZ MESSEN (welcher Wert?), mit Kabel-Kopfhörern aufnehmen – liegt der Take auf dem Beat? Teleprompter gut lesbar? Bleibt der Bildschirm an?
