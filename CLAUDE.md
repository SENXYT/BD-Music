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
| Vocal-Trennung | **umgesetzt:** Spleeter 2-Stems als ONNX (sherpa-onnx, fp16) im Worker (onnxruntime-web, WASM) | 1–3 Min. pro Song auf dem Handy (geschätzt), Download 35 MB einmalig |

### Build ohne Programmierkenntnisse
- APK wird automatisch über **GitHub Actions** gebaut und als Release `apk-latest` veröffentlicht. Nutzer lädt die APK auf dem Handy herunter.

### Lokaler Android-Build in der Claude-Sitzung (Anleitung für Claude)
- Umgebung „bd-music“ erlaubt `dl.google.com` (Android-SDK). SDK nach `/opt/android-sdk` installieren (cmdline-tools → `sdkmanager "platforms;android-37.0" "build-tools;37.0.0" "platform-tools"`).
- **Node 24 nötig** (Capacitor-CLI 9): Tarball von nodejs.org nach `/opt/node24`, dann `export PATH=/opt/node24/bin:$PATH`.
- Maven Central liefert oft 429 → lokal Init-Skript `~/.gradle/init.d/central-mirror.gradle`, das auf `https://maven-central.storage-download.googleapis.com/maven2/` umleitet (nicht ins Repo). Inhalt: `beforeSettings` + `allprojects` → bei jedem `MavenArtifactRepository` mit `repo.maven.apache.org` die URL auf den Spiegel setzen (`repositories.all { … }`).
- Prüfstände: `npx tsx scripts/eval-{syllables,takes,mix,rhymes,studio}.ts`, `eval-analysis.ts <ordner>`, (Testbeats per `gen_test_beats.py`), `eval-structure.ts <ordner>` (Beats per `gen_real_beats.py`), `eval-separate.ts` (braucht Modell + Testdaten, siehe Kopf der Datei). Playwright: System-`node` benutzen (dort ist `playwright` global), App über `npx vite preview` (Port 4173).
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
| 5 | Mix & Master | **gebaut, wartet auf Nutzer-Test** |
| 6 | Vocal-Trennung, Export (Song/Spuren, Musik-Ordner), ZIP-Projekt-Export/-Import, Speicherverwaltung, Reime, Loop/Tempo | **gebaut, wartet auf Nutzer-Test** |
| 7 | Share-Target, Feinschliff, Installationsanleitung APK | **gebaut, wartet auf Nutzer-Test** |
| 8 | Umbau „Studio“ (Spuren-Ansicht wie BandLab/GarageBand), Abschnitte selbst einteilen, Stumm/Solo, Beat auf anderem Handy | **gebaut, wartet auf Nutzer-Test** |
| 9 | Bluetooth-Aufnahme (nativ, Musik-Modus) + Mitklatschen, Rückgängig/Wiederholen, Take teilen, Blenden, Klick-Lautstärke | **gebaut, Nutzer: „das meiste funktioniert gut“** |
| 10 | Abschnitts-Erkennung neu + Abschnitte löschen/selbst einteilen | **gebaut, wartet auf Nutzer-Test** |

## Aktueller Stand
- **Arbeitsregel (Nutzer, 21.12.2026): Ab jetzt immer alles direkt in `main`** – nach fehlerfreiem Build + Tests dort pushen, nicht mehr nachfragen, danach CI und Release `apk-latest` prüfen.
- Phase 10 (Abschnitte) vom Nutzer freigegeben und in `main` übernommen (21.12.2026).
- Design entschieden: **Variante B „Mischpult“**, Signalgrün `#3BE37A`. Seit Umbau 21.12.2026: Reiter STUDIO/TEXT/MIX/BEAT/EXPORT + feste Transport-Leiste unten.
  - Entwurf: https://claude.ai/artifact/Asm4PQeXi9sm7XxjmAAKXN (privat beim Nutzer)
- Phase 1 fertig. Phasen 2–7 gebaut und gepusht; Nutzer testet auf dem Handy (Feedback abwarten, dann Fehler beheben).
- 21.12.2026: Umbau „Studio“ (siehe eigener Abschnitt unten) gebaut, vom Nutzer freigegeben und in `main`.
- 21.12.2026 (später): Nutzer „das meiste funktioniert gut“, aber Abschnitte falsch + nicht löschbar → siehe „Abschnitte: neue Erkennung“.
- 21.12.2026: Nutzer nutzt **Bluetooth**, „der Beat klingt sehr komisch“ (= Telefon-Modus/SCO). Nutzer wollte alle wichtigen Funktionen direkt
  → Phase 9 (siehe „Phase 9“ unten) gebaut und in `main` übernommen (Nutzer: „übernimm es alles in main“).
- Alle Phasen 1–7 sind in `main` (21.12.2026 übernommen, alte `claude/*`-Branches sind vollständig enthalten und können gelöscht werden). Nutzer wollte „alle restlichen Phasen auf einmal“ (21.12.2026) → Design-Entscheidungen ohne Rückfrage getroffen, siehe „Entscheidungen Phase 5–7“; auf Wunsch ändern.
- Branches löschen geht aus der Claude-Sitzung nicht (Proxy sperrt Löschen) → Nutzer löscht sie auf GitHub (Branches-Seite, Papierkorb-Symbol).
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
- [x] (ersetzt durch Studio, siehe Umbau) `src/screens/RecScreen.tsx` + `Teleprompter.tsx`: REC/STOP, HÖREN, KLICK, Teleprompter, Pegel (MIKRO AN/AUS), Spuren (rot = Aufnahme, HÖREN/STUMM), Bereich (Abschnitte + GANZER SONG + VON/BIS TAKT), Takes (ANHÖREN, NEHMEN/AKTIV/AKTIV (TEILS), ±10 ms, LÖSCHEN), EINRICHTUNG (Latenz messen/±5). Auto-Stopp 1 Schlag nach Bereichsende; App im Hintergrund → stoppen + speichern; während der Aufnahme Modus/Projekte gesperrt (`studio.recBusy`).
- [x] Android: `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` im Manifest (Capacitor fragt bei getUserMedia selbst), `ScreenPlugin.java` hält den Bildschirm während der Aufnahme an (`src/native/screen.ts`, im Browser Wake Lock).
- [x] Prüfstand `scripts/eval-takes.ts`: 15/15 (Auftakt/Ausklingen, Punch-in, Vorhören, Stumm, Abwählen).
- [x] Browser-Test (Playwright, Preview-Build, Fake-Mikro): 3 Takes + Punch-in (AKTIV/AKTIV (TEILS)/NEHMEN), Double-Spur, Verwerfen, früh stoppen, Neuladen, BEAT/TEXT mit Spuren, keine Konsolenfehler. **Loopback-Test** (Ausgang → „Mikro“): Latenz gemessen 22 ms (8/8), aufgenommener Beat liegt 0,4 ms neben dem Original.
- [ ] Nutzer-Test auf dem Handy (Mikro-Berechtigung, Latenz messen, Sync mit Kabel-Kopfhörern, Bildschirm bleibt an)

## Umbau „Studio“ (21.12.2026, Nutzerwunsch, ohne Rückfrage gebaut)
Nutzer: Layout gefällt nicht mehr; will alle Spuren sehen und einfach Spur + Aufnahme-Taste wie in bekannten Studio-Apps; Abschnitte
werden manchmal falsch erkannt → selbst einteilen; Aufnehmen mit Kopfhörern klappt nicht → Beat stumm schalten können, Beat läuft
auf anderem Handy; Spuren stumm/leise wie in anderen Apps. Visueller Stil „Mischpult“ bleibt, nur Aufbau neu.
- Aufbau: Kopf (Projekt-Taste + Einstellungen) → Reiter **STUDIO/TEXT/MIX/BEAT/EXPORT** → Inhalt → feste Fußleiste `Transport.tsx`
  (ANFANG/PLAY/REC/LOOP/KLICK + Takt/Zeit/Abschnitt). REC wechselt von überall ins Studio. REC-Reiter + `RecScreen.tsx` entfernt.
- `src/screens/StudioScreen.tsx` + `studio/Arrange.tsx`: Zeitleiste (Lineal mit Abschnitten = Bereich wählen, Beat-Wellenform, Spuren mit
  Takes), Spurköpfe mit M/S/● (sticky), Zoom (ganz/32/16/8/4 Takte), MITLAUFEN, TEXT (Teleprompter). Unter der Zeitleiste „Inspector“
  (`studio/Panels.tsx`) je nach Auswahl: Take (Anhören/Aktiv/Löschen/Verschieben/An Klatscher ausrichten), Spur (Name, Lautstärke,
  Panorama, Takes, Löschen), Beat, Bereich (+ Abschnitt ändern), Neue Spur, sonst Start (Anleitung, Mikro-Test, Latenz).
- Spuren dynamisch: `Recording.tracks` ({id, name, role}); alte Projekte: IDs 'main'/'double'/'adlib' (`tracksOf`). Mix pro Spur-ID,
  fehlende Werte aus der Rollen-Vorgabe der Vorlage (`laneMix`). `MixGraph.laneInput(id)` legt Spuren bei Bedarf an.
- Stumm/Solo: `Recording.muted`/`solo`, auch 'beat' (`BEAT_ID`); Solo hat Vorrang (`isAudible`). Beat-Stumm über `beatGate` im MixGraph.
  Export: stumme Stimmen fehlen, Beat ist bei Song/Instrumental immer dabei. Beim Aufnehmen wird SOLO ausgeschaltet.
- Beat auf anderem Gerät = Beat ausdrücklich M (`beatElsewhere`): Aufnahme ohne Vorzähler ab Playhead, Klick aus, nur Eingangs-Latenz,
  Mikro nach jeder Aufnahme sofort zu (Android-Telefon-Modus). Beim Stopp `findClap` (erstes lautes, kurzes Ereignis) → `clapShift`
  legt den Klatscher auf den nächsten Taktanfang (erwartet Beat-Start ~0,4 s nach REC); hörbar erst nach dem Klatscher.
- Abschnitte selbst einteilen: `src/analysis/sections.ts` (Art, Grenzen, teilen, zusammenlegen, BRIDGE), gespeichert in Sekunden
  (`analysis.manualSections`), übersteht Korrekturen/Neu-Analyse (`applyManual`). Editor `SectionEditor.tsx` im BEAT-Reiter + im Studio (Bereich).
- Aufnahme-Logik als Hook `src/recording/useRecorder.ts` auf App-Ebene (Bereich, Vorzähler, Autostopp, Speichern, Meldungen).
- Prüfstand `scripts/eval-studio.ts` 28/28 (Abschnitte, Klatscher, Spuren/Stumm/Solo). Browser-Test (Playwright, Fake-Mikro): Bereich wählen,
  Aufnahme, Beat stumm + Klatscher-Aufnahme, neue Spur, Solo, Take ziehen (auch schnell), Abschnitt ändern, Mix M/S, Export MP3 (−14,2 LUFS)
  + Spuren-ZIP, Spur löschen, Neuladen – keine Konsolenfehler.
- Offen/Idee: Bluetooth bleibt evtl. im Telefon-Modus solange das Mikro offen ist (WebView setzt MODE_IN_COMMUNICATION) → falls nötig
  nativ `AudioManager.setMode(MODE_NORMAL)` + Latenz per Mitklatschen messen. Nutzer fragen: Bluetooth oder Kabel, was genau passiert?

## Phase 9: Bluetooth, Rückgängig, Schneiden (21.12.2026)
- Ursache Bluetooth: Chromium/WebView setzt bei getUserMedia `MODE_IN_COMMUNICATION` → BT wechselt auf SCO/HFP (8–16 kHz mono), Beat klingt
  „komisch“. Lösung: in der App eigenes Plugin `RecorderPlugin.java` (AudioRecord, Quelle VOICE_RECOGNITION, sonst MIC; bei BT-Ausgang
  bevorzugt eingebautes Mikro; setzt Modus auf NORMAL, beendet SCO). WebView-Mikro wird in der App nicht mehr geöffnet (`Mic.native`).
- Zeit: Plugin liefert `firstMs` (System.nanoTime des 1. Samples per `AudioRecord.getTimestamp`, sonst Schätzung). `src/native/recorder.ts`:
  Uhr-Abgleich nanoTime↔performance.now() (schnellste von 8 Brücken-Antworten) und `getOutputTimestamp` → AudioContext-Zeit „was gerade
  zu hören war“. Rest-Latenz getrennt gespeichert (`recLatencyApp`, Standard 0, darf negativ sein), Browser weiter `recLatency`.
- `Captured.startTime` (AudioContext-Zeit des 1. Samples) ersetzt `firstFrame` (gilt für beide Wege).
- Mitklatschen (`measureByClapping`, `findOnsets` in `latency.ts`): 4 Einzähl-Klicks + 12 Klicks (90 BPM), Median der Abstände
  Klick→Klatscher (ab 2. Klatscher, ±40 ms um den Median, mind. 6). Für Bluetooth (Handy-Mikro hört die Klicks im Kopfhörer nicht).
- Rückgängig/Wiederholen (`useStudio`: `checkpoint(label)`, `undo`, `redo`, max. 40): Schnappschuss von recording/analysis/mix vor Take
  löschen/wählen/verschieben/teilen/Blende, Aufnahme, Spur anlegen/umbenennen/löschen, Abschnitte, Korrekturen, Mix-Vorlage. Nicht für
  Fader, Stumm/Solo, Text. Verlauf gilt pro Projekt+Beat; Take-Dateien werden erst beim Verwerfen des Verlaufs gelöscht
  (`purgeHistoryFiles`), App zu → Reste als „verwaiste Dateien“ in der Speicherverwaltung. Tasten oben im Kopf, Meldung über der Fußleiste.
- Take teilen (`splitTake`): zwei Takes mit derselben Datei (Peaks aufgeteilt). Darum `cleanup.ts`: Datei nur löschen, wenn kein anderer
  Take sie nutzt. Blenden: `Take.fadeIn/fadeOut` (s), `scheduleClipGain` in engine.ts (Wiedergabe + Export gleich), Schräge im Clip.
- Klick-Lautstärke: `BeatPlayer.clickVolume`, Einstellung `clickVolume` (LEISE 0,35 / MITTEL 1 / LAUT 1,8) in der EINRICHTUNG.
- Prüfstand `eval-studio.ts` 36/36 (+ Blenden-Verlauf, Teilen, Klatscher-Einsätze). Browser-Test ok (Teilen, Löschen, Rückgängig ×2,
  Wiederholen, Blenden + Neuladen, Klick-Lautstärke, Mitklatschen-Ablauf). **Nicht testbar hier:** RecorderPlugin auf echtem Gerät
  (nur von CI kompiliert), ob `getOutputTimestamp` in der WebView die BT-Verzögerung schon enthält (dann misst Mitklatschen ~0 ms).
- Falls das Plugin auf einem Gerät nicht geht: Fallback wäre WebView-Mikro (`Mic` ohne `nat`); dafür müsste man `nativeRecorderAvailable`
  per Einstellung abschaltbar machen (noch nicht gebaut).

## Abschnitte: neue Erkennung + Löschen/Selbst einteilen (21.12.2026)
Nutzer: „6, 7 Parts, ich kann nichts löschen“ → Erkennung neu + Bedienung zum Löschen/Einteilen.
- Erkennung `src/analysis/structure.ts` (`detectSections`, ersetzt den alten Block in analyze.ts): Takt-Merkmale in festen Einheiten
  (8 Mel-Bänder `Features.bandsDb` dB/3, Onset-Raten log2, Chroma) → 4-Takt-Phrasen → DP-Segmentierung je Phase (λ aus Rauschen,
  Strafe für 1-Phrasen-Stücke) → Feinlage ±2 Takte Takt für Takt (nur Takte gleicher Lage im 4er vergleichen) → Phase mit kleinsten
  Kosten → Ränder < 4 Takte einmischen → Beschriftung: leise am Rand = Intro/Outro, leise Mitte ≤ 8 = Bridge, Rest 2 Gruppen
  (Average-Linkage), Hook = intensivere Gruppe (bei kleinem Unterschied: kürzere Läufe), Einzelgänger → Bridge/Intro/Outro/Part.
- Prüfstand: `python3 scripts/gen_real_beats.py <ordner> [anzahl] [seed]` (realistische Beats mit Wahrheit, 10 Vorlagen, Kontrast
  stark/mittel/schwach) + `npx tsx scripts/eval-structure.ts <ordner…>` (DEBUG=1, ONLY=name). Ergebnis 70 Beats (seed 1+2):
  perfekt 94,3 % (alt ~10 %), Grenzen 95,2 %, Arten 98,5 %. Schwach: Beats, bei denen sich Hook nur durch Hi-Hats unterscheidet.
  eval-analysis 56/56 unverändert. ~2,4 s für 4:26 (Node). Mit echter Musik nur grob, auf dem Handy ungetestet.
- `BeatAnalysis.structure` (Version, `STRUCTURE_VERSION` = 2 in flow.ts): ältere Analysen ohne eigene Einteilung werden beim Öffnen
  einmal still neu analysiert (`oldStructure`, Effekt in useStudio) – Tempo/Takt 1/Korrekturen bleiben.
- Bedienung `SectionEditor.tsx`: Streifen-Vorschau, LÖSCHEN pro Zeile (`removeAt`: Takte an den vorigen), ALLE LÖSCHEN (`clearSections`),
  NEUER ABSCHNITT (Art + AB TAKT-Stepper, folgt der Abspielposition; `insertAt`), SCHNELL EINTEILEN (`buildSections` Bauplan Intro
  0/2/4/8, zuerst Part/Hook, Part 8/12/16/24, Hook 4/8/12/16, Outro rest/4/8; `guessPlan`), AUTOMATISCH ERKENNEN. Erreichbar in
  BEAT, TEXT (Taste ABSCHNITTE ÄNDERN) und STUDIO (ALLE ABSCHNITTE aufklappbar auf Start + im Bereich; Bereich folgt nach Löschen).
- eval-studio 48/48. Browser-Test (Playwright): Löschen, Rückgängig, Bauplan, Alle löschen + eigene, TEXT, Studio, Neuladen alter
  Analyse → neu erkannt; keine Konsolenfehler.

## Entscheidungen Phase 5–7 (ohne Rückfrage, änderbar)
- MIX: 4 Vorlagen CLEAN/TRAP/OLDSCHOOL/MELODIC; jede Regler-Änderung → „· GEÄNDERT“ (preset 'custom', `basePreset` bleibt). Kanäle Beat/Haupt/Double/Adlib mit Fader −24…+6 dB; Effekte pro Spur als Fader (keine Drehregler: auf dem Handy besser bedienbar). Autotune AUS/SANFT/HART nach Tonart der Analyse (sonst chromatisch).
- Master: Ziel −14 LUFS (Standard) / −10 / AUS; Limiter −1 dBFS (AUS: nur Spitzen −0,3). Export „NUR GESANG“ und Spuren ohne Lautheits-Anpassung.
- Export: MP3 320 kbit/s oder WAV 16 Bit (Spuren: WAV 24 Bit in einer ZIP). Dateiname = Projektname (+ „ - Acapella“/„ - Instrumental“/„ - Spuren“). Exporte bleiben in der App (Liste), SPEICHERN kopiert nach Musik/Song-Studio (ZIP: Download/Song-Studio).
- Sicherung: ZIP mit `songstudio.json` + `audio/` + `text.txt`; Laden legt immer ein NEUES Projekt an (neue IDs, Name + „(Kopie)“ bei Gleichheit).
- Vocal-Trennung: Spleeter 2-Stems (fp16-ONNX aus sherpa-onnx, 2×19,7 MB, Download 35 MB .tar.bz2 von k2-fsa-GitHub-Release `source-separation-models`) mit onnxruntime-web (WASM, 1 Thread) im Worker. Instrumental = Original × (1 − Stimm-Maske), über 11 kHz unverändert. Gespeichert als WAV 16 Bit 44,1 kHz (kind 'beat'), Umschalter ORIGINAL/OHNE GESANG.
- Tempo: 70–120 % in 5er-Schritten (WSOLA, Tonhöhe bleibt), nur BEAT/TEXT; Takes dabei stumm; zurück auf 100 % bei REC/MIX/EXP, neuem Beat oder Zuschnitt.
- Reime: eigene Lautregeln (`rhymes.ts`), Wortliste 40.000 häufigste Wörter (FrequencyWords, CC BY-SA 4.0), Vorschläge für das letzte Wort der Zeile davor; Antippen hängt an die aktuelle Zeile an.
- Teilen-Ziel: Link → neues Projekt + Link-Import; Audio → neues Projekt + Import; Text ohne Link → neues Projekt, jede Zeile ein Takt; ZIP → Sicherung laden. Ist das offene Projekt leer, wird es benutzt.

## Fortschritt Phase 5 (Mix & Master)
- [x] `Project.mix` (`MixSettings` in `storage/types.ts`), `src/mix/presets.ts` (Vorlagen, `normalizeMix`), `src/mix/graph.ts` (`MixGraph`: Beat-EQ, Spur-Kette HP→EQ→De-Esser→Kompressor→Panorama→Fader, Hall/Echo-Busse, Master-Glue + Limiter, Pegel), `src/mix/worklet.ts` (eigene Kompressor/De-Esser/Limiter ohne Latenz – native DynamicsCompressor hätte ~6 ms Lookahead → Takes verrutschen)
- [x] Takes werden vor den Effekten auf Spitze 0,7 normiert (`takeGain`), Wiedergabe in allen Modi durch dasselbe Mischpult; Klick geht nicht durchs Mischpult
- [x] `src/dsp/`: Autotune (YIN + PSOLA), Tempo (WSOLA), Lautheit (BS.1770-4) + Master (`finalizeMaster`), Worker + Client
- [x] `src/mix/render.ts`: Offline-Rendern (gleicher Graph) + Master im Worker
- [x] `src/screens/MixScreen.tsx`; Prüfstand `scripts/eval-mix.ts` 23/23; Browser-Test ok (Lautheit −14,2 LUFS)
- [ ] Nutzer-Test (klingen die Vorlagen gut? Autotune-Stärke? Lautheit?)

## Fortschritt Phase 6
- [x] Export `src/screens/ExportScreen.tsx`, `src/export/` (MP3 per `wasm-media-encoders` im Worker, WAV, `backup.ts` ZIP mit fflate), `src/native/files.ts` + `ExportPlugin.java` (MediaStore Musik/Download, Teilen über FileProvider; bis Android 9 WRITE_EXTERNAL_STORAGE)
- [x] Sicherung laden: PROJEKTE → SICHERUNG LADEN (ZIP) (`studio.restoreProject`)
- [x] Speicherverwaltung `src/storage/cleanup.ts` + Einstellungen (Bericht pro Projekt, nicht gewählte Takes / Exporte / Temp+verwaiste löschen, KI-Modell löschen)
- [x] Tempo (`studio.setTempo`, `TempoControl` im BEAT-Modus)
- [x] Vocal-Trennung `src/separate/` (`spleeter.ts` STFT/Maske/ISTFT, `worker.ts` ORT, `client.ts`, `models.ts` Laden/Download), `ModelPlugin.java` (Download + .tar.bz2 entpacken mit commons-compress), `player.swapBuffer`, `studio.beatBuffer` = Instrumental wenn AN. Prüfstand `scripts/eval-separate.ts` 3/3 (SI-SDR 3,1 → 10,2 dB). Browser: 2:13-Song in ~32 s (PC).
- [x] Reime `src/lyrics/rhymes.ts`, `rhymeLoader.ts`, `public/reime/de.txt` (+ LIZENZ.txt), `src/screens/RhymePanel.tsx`, Taste REIME im TEXT-Modus. Prüfstand `scripts/eval-rhymes.ts` 23/23
- [x] Browser-Test (Playwright): Export MP3/WAV/Acapella/Instrumental/Spuren, Download, Sicherung + Laden (Takes/Analyse da), Aufräumen, Tempo 90 %, Vocal-Trennung (Modell per Route), Umschalten während PLAY, Reime + Einfügen – keine Konsolenfehler
- [ ] Nutzer-Test auf dem Handy: Musik-Ordner, Teilen, ZIP in Drive, Modell-Download + Dauer der Trennung

## Fortschritt Phase 7
- [x] Teilen-Ziel: Intent-Filter (SEND text/plain, audio/*, application/zip; VIEW audio/*), `SharePlugin.java` (Datei → `incoming/`, Event „shared“ bleibt bis die App zuhört), `src/native/share.ts`, `studio.handleShared`, App wechselt in den passenden Modus
- [x] Feinschliff: Platzhalter entfernt (PlaceholderScreen gelöscht, keine PhaseTags mehr), Lizenzen in Einstellungen + README
- [x] README: Anleitungen für alle Modi, Installation/Updates, Teilen, Speicher
- [x] Lokaler Android-Build: APK baut (alle Plugins kompilieren), ~113 MB (+15 MB ONNX-Runtime-WASM)
- [ ] Nutzer-Test: Teilen aus YouTube/Datei-Manager/WhatsApp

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
- `src/recording/` Aufnahme (`mic.ts` Mikro + Worklet, `latency.ts` Messung, `takes.ts` Takes/Spuren/Stumm/Solo/Auftakt, `clap.ts` Klatscher, `useRecorder.ts` Aufnahme-Ablauf, `wav.ts`), `src/screens/StudioScreen.tsx` + `studio/Arrange.tsx` + `studio/Panels.tsx` + `Teleprompter.tsx` Studio, `Transport.tsx` Fußleiste, `src/native/screen.ts` Bildschirm an
- `src/analysis/sections.ts` + `src/screens/SectionEditor.tsx` Abschnitte selbst einteilen/löschen/Bauplan; `scripts/eval-studio.ts`
- `src/analysis/structure.ts` Abschnitts-Erkennung; `scripts/gen_real_beats.py` + `scripts/eval-structure.ts` Prüfstand
- `src/native/recorder.ts` + `RecorderPlugin.java` Aufnahme in der App (Musik-Modus, Bluetooth)
- `scripts/eval-takes.ts` Prüfstand Takes
- `src/mix/` Mischpult (graph, worklet, presets, render), `src/dsp/` Autotune/Tempo/Lautheit (+ worker/client), `src/screens/MixScreen.tsx`, `scripts/eval-mix.ts`
- `src/export/` (encode/worker/wav/backup), `src/screens/ExportScreen.tsx`, `src/native/files.ts` (Musik-Ordner/Teilen), `src/native/share.ts` (Teilen-Ziel)
- `src/separate/` Vocal-Trennung, `scripts/eval-separate.ts`
- `src/storage/cleanup.ts` Speicherverwaltung
- `src/lyrics/rhymes.ts` + `rhymeLoader.ts`, `src/screens/RhymePanel.tsx`, `public/reime/`, `scripts/eval-rhymes.ts`
- `scripts/gen_test_beats.py` + `scripts/eval-analysis.ts` Prüfstand (DEBUG=1 für Zwischenwerte, CUT=s für Anschnitt)
- `src/screens/` Beat, Projekte, Einstellungen; `src/ui/` Bedienelemente, Wellenform, Icons
- `android/app/src/main/java/de/songstudio/app/` MainActivity + LinkImportPlugin + ScreenPlugin + ExportPlugin + ModelPlugin + SharePlugin + RecorderPlugin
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
- Neu in Phase 5–7, auf dem Gerät ungetestet: ExportPlugin (MediaStore, Teilen), ModelPlugin (Download von GitHub, Entpacken), SharePlugin (Intent-Filter). Nur kompiliert.
- Vocal-Trennung: WASM mit 1 Thread (SharedArrayBuffer geht in der WebView nicht ohne Cross-Origin-Isolation) → auf dem Handy geschätzt 1–3 Min. pro Song; Speicherbedarf ~250 MB bei 4-Min.-Song (Worker). Falls zu langsam/abstürzt: nativ mit onnxruntime-android (Java) rechnen. Stimmreste bleiben (Spleeter-Grenze, Maske nur bis 11 kHz).
- Modell-Quelle ist das GitHub-Release von k2-fsa/sherpa-onnx (`source-separation-models`). Wird es umbenannt, URL in `src/separate/models.ts` anpassen.
- Export/Render rechnet den ganzen Song im Speicher (Float32): ~60 MB pro 3 Min. Stereo; Spuren-ZIP mit 24-Bit-WAV wird groß (~30 MB pro Spur und 3 Min.).
- Reime: Lautregeln aus der Schreibweise, Vokallänge geraten (wachen/machen gilt als Reim), englische Wörter nur grob; Wortliste klein geschrieben (Nomen werden klein eingefügt).
- Aufnahme (Phase 4) auf dem Gerät ungetestet. Risiken: Android-WebView schaltet bei offenem Mikro evtl. in den Telefon-Modus (leiser/anderer Ausgang) – mit `echoCancellation:false` sollte das nicht passieren; Bluetooth-Kopfhörer: Messung geht nicht (Mikro hört nichts), Latenz von Hand. Takes sind WAV (~5,8 MB/Minute bei 48 kHz) → Speicherverwaltung in Phase 6.
- Takes spielen in allen Modi mit (BEAT/TEXT/REC/MIX), Lautstärke/Effekte pro Spur im MIX.

## Offene Fragen an den Nutzer
- Repo ist öffentlich – soll es privat werden? (empfohlen für private App)
- Bitte APK auf dem Handy testen: Datei-Import, YouTube-Link, Neustart der App (bleibt das Projekt?)
- Phase 3 testen: Schreiben mit Handy-Tastatur (springt Enter in die nächste Zeile?), stimmen die Silben ungefähr, Hook-Baustein verständlich?
- Abschnitte testen: Stimmen Hook/Part bei deinen Beats jetzt? LÖSCHEN, ALLE LÖSCHEN, SCHNELL EINTEILEN verständlich?
- Phase 9 testen: Bluetooth-Kopfhörer – klingt der Beat beim Aufnehmen jetzt normal? MITKLATSCHEN: welcher Wert? Liegen Takes danach auf dem Beat?
  Rückgängig nach Take löschen, Take teilen, Blenden, Klick-Lautstärke.
- Umbau Studio testen: Gefällt der neue Aufbau? Spur hinzufügen, M/S, Take ziehen, Abschnitte selbst einteilen, Beat auf anderem Handy + Klatscher. Kopfhörer: Bluetooth oder Kabel? Was genau passiert (kein Ton, schlechter Ton, Takes verschoben)?
- Phase 4 testen: Mikro-Erlaubnis, LATENZ MESSEN (welcher Wert?), mit Kabel-Kopfhörern aufnehmen – liegt der Take auf dem Beat? Teleprompter gut lesbar? Bleibt der Bildschirm an?
- Phase 5 testen: Klingen die Vorlagen gut? Autotune zu stark/schwach? Ist der Export laut genug (−14 oder −10 LUFS)?
- Phase 6 testen: Export → IN MUSIK SPEICHERN (im Musik-Player zu finden?), TEILEN (WhatsApp/Drive), Sicherung in Drive + wieder laden, VOCALS ENTFERNEN (Dauer? Qualität?), Tempo, Reime.
- Phase 7 testen: In YouTube „Teilen“ → Song-Studio; Audio-Datei aus Datei-Manager teilen.
- Design-Entscheidungen Phase 5–7 (siehe oben) ok so?
