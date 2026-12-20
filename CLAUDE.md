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
| YouTube/Video-Link | Eigenes Capacitor-Plugin (Kotlin) mit `youtubedl-android` (enthält yt-dlp + Python + ffmpeg) | Nur in der APK, nicht im Browser. APK wird ~30–60 MB größer. yt-dlp muss ab und zu aktualisiert werden (Plugin kann das selbst). |
| Datei-Import mp3/wav/m4a | WebView `decodeAudioData`, Originaldatei wird gespeichert (kein WAV-Umwandeln nötig) | gering |
| Zuschneiden | Nicht-destruktiv: Start/Ende als Projektdaten | gering |
| Beat-Analyse | TypeScript/WASM im Web Worker (Onset/Tempo, Chroma-Tonart, Novelty-Struktur) | Genauigkeit testen |
| Vocal-Trennung | Demucs/htdemucs als ONNX-Modell im Worker (onnxruntime-web) | Langsam auf dem Handy (mehrere Minuten pro Song), großer Download/Model (~80 MB) |

### Build ohne Programmierkenntnisse
- APK wird automatisch über **GitHub Actions** gebaut (in diesem Container gibt es kein Android-SDK; `dl.google.com` ist gesperrt). Nutzer lädt die APK aus GitHub herunter.

## Tech-Stack
- React 19 + Vite + TypeScript + Tailwind v4, mobil-first
- Capacitor 9 (Android)
- Schriften lokal über `@fontsource` (offline-fähig): Barlow Condensed (UI) + IBM Plex Mono (Zahlen)
- App liegt im Repo-Wurzelordner (`package.json`, `src/`, `android/`)

## Phasen (aktualisiert für local-first)
| # | Inhalt | Status |
|---|--------|--------|
| 1 | Setup, Speicher-Schicht, Datei-Upload, Wiedergabe, Wellenform, Zuschneiden, Projekte; Android-Gerüst + automatischer APK-Build; Link-Import on-device | **in Arbeit** |
| 2 | Beat-Analyse on-device + Anzeige (Takte, Abschnitte, Einstieg, Silben) | offen |
| 3 | Text-Editor mit Takt-Raster und Silbenzähler | offen |
| 4 | Aufnahme mit Teleprompter und Takes | offen |
| 5 | Mix & Master | offen |
| 6 | Vocal-Trennung, Export (Song/Spuren, Musik-Ordner), ZIP-Projekt-Export/-Import, Speicherverwaltung, Reime, Loop/Tempo | offen |
| 7 | Share-Target, Feinschliff, Installationsanleitung APK | offen |

## Aktueller Stand
- Design entschieden: **Variante B „Mischpult“**, Signalgrün `#3BE37A`, Modus-Schalter oben (BEAT/TEXT/REC/MIX/EXP).
  - Entwurf: https://claude.ai/artifact/Asm4PQeXi9sm7XxjmAAKXN (privat beim Nutzer)
- Phase 1 wird umgesetzt (siehe Abschnitt „Fortschritt Phase 1“).

## Fortschritt Phase 1
- [ ] Projekt-Gerüst (Vite/React/TS/Tailwind, Fonts, Design-Tokens)
- [ ] Speicher-Schicht (Schnittstelle + IndexedDB + SQLite/Filesystem)
- [ ] Datei-Import, Wellenform, Wiedergabe, Zuschneiden
- [ ] Projektliste (neu, öffnen, umbenennen, löschen)
- [ ] Capacitor Android + GitHub-Actions-APK-Build
- [ ] Link-Import-Plugin (youtubedl-android)
- [ ] README Start-Anleitung

## Entscheidungen
- Farben: Flächen `#0A0A0A`, `#0F1F17`, `#1B3A2A`; Akzent Signalgrün `#3BE37A` für Aktives, Rot `#FF3B30` nur für REC, Amber `#FFA12B` für Warnungen.
- Formen: 4px Radius, 1px Linien `#1B3A2A`, Hardware-Tasten mit 3px Unterkante, Beschriftung unter Tasten (Siebdruck-Stil).
- Zahlen (BPM, Takte, Zeiten, dB) immer Monospace (IBM Plex Mono).
- Verboten: lila/blaue Verläufe, Glas/Blur, Glow, Emojis als Icons, generische Schatten-Karten.
- Icons: eigene Inline-SVG-Linien-Icons.
- Noch nicht fertige Funktionen werden sichtbar, aber deaktiviert mit Hinweis „Phase X“ angezeigt.

## Bekannte Bugs
- keine

## Offene Fragen an den Nutzer
- (keine offen)
