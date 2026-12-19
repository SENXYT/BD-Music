# CLAUDE.md – Projektgedächtnis „Song-Studio“

> Diese Datei IMMER zuerst lesen, bevor weitergearbeitet wird. Nach jedem Arbeitsschritt aktualisieren.

## Projekt in einem Satz
Private App zum Song-Erstellen für Rapper/Sänger: Beat importieren → analysieren → Text im Takt-Raster schreiben → aufnehmen → mixen/mastern → exportieren.
Nutzer ist kein Programmierer: Anleitungen kurz, deutsch, Schritt für Schritt.

## Tech-Stack (festgelegt durch Nutzer)
- Frontend: React + Vite + TypeScript + Tailwind, mobil-first, dunkles Studio-Design
- Android: Capacitor (APK)
- Backend: Python FastAPI (yt-dlp, ffmpeg, Analyse, später Demucs), Dockerfile für Server-Deploy
- Speicherung: lokal im Browser (IndexedDB)

## Phasen
| # | Inhalt | Status |
|---|--------|--------|
| 1 | Projekt-Setup, Upload + Link-Import, Wiedergabe, Wellenform | **in Arbeit** – Design-Entwurf liegt dem Nutzer zur Entscheidung vor |
| 2 | Beat-Analyse im Backend + Anzeige | offen |
| 3 | Text-Editor mit Takt-Raster und Silbenzähler | offen |
| 4 | Aufnahme mit Teleprompter und Takes | offen |
| 5 | Mix & Master | offen |
| 6 | Vocal-Trennung, Export, Reime | offen |
| 7 | Capacitor-APK bauen + Installationsanleitung | offen |

## Aktueller Stand
- Repo war leer (nur README). CLAUDE.md + README angelegt.
- Design-Entwurf Hauptscreen (Beat-Screen) als Design-Canvas erstellt, zwei Varianten:
  - **A · Hardware (MPC)**: Archivo (breit/fett) + JetBrains Mono, Akzent Lime `#C8FF2E`, fast eckig (2px), Tab-Leiste unten, Abschnitte als Farbband über der Wellenform.
  - **B · Mischpult**: Barlow Condensed + IBM Plex Mono, Akzent Signalgrün `#3BE37A`, 4px Radius, Modus-Wahlschalter oben, großes LCD-BPM, Hardware-Tasten mit Beschriftung darunter, Tempo-Drehregler, Loop-Bereich in der Wellenform.
  - Link: https://claude.ai/artifact/Asm4PQeXi9sm7XxjmAAKXN (privat beim Nutzer)
- Noch KEIN App-Code geschrieben – wartet auf Design-Entscheidung.

## Als Nächstes
1. Design-Feedback einarbeiten (Variante, Akzentfarbe, Navigation).
2. Phase 1 umsetzen: `frontend/` (Vite+React+TS+Tailwind), `backend/` (FastAPI: `/import/url` mit yt-dlp→WAV, `/import/upload`→WAV), Wellenform + Wiedergabe + Zuschneiden, Dockerfile.

## Entscheidungen
- Farben fix: Flächen `#0A0A0A`, `#0F1F17`, `#1B3A2A`; Akzent Grün/Lime für Aktives, Rot `#FF3B30` für REC, Amber für Warnungen.
- Zahlen (BPM, Takte, Zeiten, dB) immer Monospace.
- Verboten: lila/blaue Verläufe, Glas/Blur, Glow, Emojis als Icons, generische Schatten-Karten.
- Icons: eigene Inline-SVG-Linien-Icons.
- Schriften werden in der App lokal mitgeliefert (für Offline-APK), nicht von Google Fonts geladen.

## Bekannte Bugs
- keine (noch kein Code)

## Offene Fragen an den Nutzer
- Welche Design-Variante (A, B oder Mix)?
- Akzentfarbe Lime oder Signalgrün?
- Navigation unten (Tab-Leiste) oder oben (Modus-Schalter)?
- Auf welchem Computer läuft das Backend lokal (Windows/Mac/Linux)? → bestimmt die Start-Anleitung.
