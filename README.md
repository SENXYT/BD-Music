# Song-Studio

Deine private App zum Songs-Bauen: Beat laden, analysieren, Text im Takt schreiben, aufnehmen, mixen und exportieren.
Alles läuft **direkt auf deinem Handy** („local-first“): kein Konto, kein Server, deine Daten bleiben auf dem Gerät.

## Aufbau der App (neu, wie bekannte Studio-Apps)

- **Oben:** Projektname (antippen = Projekte), **Rückgängig / Wiederholen** (Pfeile) und Einstellungen.
- **Reiter:** **STUDIO** (alle Spuren, aufnehmen) · **TEXT** (schreiben) · **MIX** · **BEAT** (laden, analysieren, Abschnitte) · **EXPORT**.
- **Unten immer gleich:** ANFANG · PLAY · **REC** · LOOP · KLICK und die Position (Takt, Zeit, Abschnitt). REC springt von überall ins Studio und nimmt auf.

## Stand: alle 7 Phasen gebaut – jetzt testen auf dem Handy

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
| Abschnitte selbst einteilen (Art ändern, Grenzen verschieben, teilen, zusammenlegen, löschen, alle löschen, schnell einteilen) | neu, bitte testen |
| Neue Abschnitts-Erkennung (alte Projekte werden beim Öffnen einmal neu erkannt) | neu, bitte testen |
| Korrekturen: Tempo ½× / 2×, Takt 1 früher/später, 4/4 ↔ 3/4, Klick zum Prüfen | fertig |
| Text schreiben im Takt-Raster (eine Zeile = ein Takt), Silbenzähler, Hook-Baustein | fertig, bitte testen |
| Studio: alle Spuren untereinander, beliebig viele Spuren (+ SPUR), M (stumm) / S (solo) auch für den Beat, Takes ziehen | neu, bitte testen |
| Aufnahme mit Teleprompter, Vorzähler, Takes, Punch-in | fertig, bitte testen |
| Aufnehmen mit Beat auf einem anderen Handy (Beat hier stumm, Klatscher richtet den Take aus) | neu, bitte testen |
| Bluetooth-Kopfhörer: App nimmt im Musik-Modus auf (Beat klingt normal), Verzögerung per MITKLATSCHEN messen | neu, bitte testen |
| Rückgängig / Wiederholen (Pfeile oben) | neu, bitte testen |
| Take teilen, Ein-/Ausblenden | neu, bitte testen |
| Lautstärke von Klick und Vorzähler | neu |
| Mix & Master: Vorlagen, Lautstärke/Panorama pro Spur, EQ, Kompressor, De-Esser, Hall, Echo, Autotune, Lautheit −14/−10 LUFS | fertig, bitte testen |
| Export: ganzer Song, nur Gesang, Instrumental (MP3/WAV), Spuren einzeln, in den Musik-Ordner, Teilen | fertig, bitte testen |
| Projekt-Sicherung als ZIP (z.B. Google Drive) und wieder laden | fertig, bitte testen |
| Speicher aufräumen (alte Takes, Exporte, Reste) | fertig |
| Vocals entfernen (Instrumental aus einem Song) | fertig, bitte testen (lädt einmalig ~35 MB) |
| Tempo zum Üben (70–120 %, Tonhöhe bleibt) | fertig |
| Reimvorschläge im Reiter TEXT | fertig |
| Teilen aus anderen Apps (YouTube-Link, Audio, Text, ZIP → Song-Studio) | fertig, bitte testen |

## App aufs Handy (Android)

Die APK wird bei jeder Änderung automatisch von GitHub gebaut. Du musst nichts installieren.

### Einmalig: Signatur-Schlüssel bei GitHub hinterlegen (ist schon erledigt)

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
**Achtung:** Wenn du die App *deinstallierst*, sind alle Projekte weg. Mach vorher eine Sicherung (EXPORT → PROJEKT SICHERN).

Beim ersten Start fragt Android später evtl. nach **Mikrofon** (für die Aufnahme) – bitte zulassen. Für das Speichern in den
Musik-Ordner braucht es ab Android 10 keine Erlaubnis.

## Beat-Analyse benutzen (Reiter BEAT)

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

### Abschnitte selbst einteilen

Die App erkennt Intro, Part, Hook, Bridge und Outro selbst (in Tests mit 70 Beats ca. 94 % ganz richtig). Liegt sie daneben,
teilst du selbst ein – im Reiter **BEAT** unten bei **ABSCHNITTE**, im **TEXT** über **ABSCHNITTE ÄNDERN** oder im **STUDIO**
(unten **ALLE ABSCHNITTE** aufklappen bzw. oben einen Abschnitt antippen).
- **LÖSCHEN** (rechts in jeder Zeile): Der Abschnitt verschwindet, seine Takte gehören dann zum Abschnitt davor.
- **ALLE LÖSCHEN**: Der ganze Beat ist ein einziger Part. Dann mit **NEUER ABSCHNITT** eigene anlegen: Art wählen (z.B. HOOK),
  **AB TAKT** mit ◂ ▸ einstellen (oder Beat an der Stelle anhalten) → **EINFÜGEN**. Er läuft bis zum nächsten Abschnitt.
- **SCHNELL EINTEILEN**: Intro-Länge, womit es losgeht (Part oder Hook) und die Längen von Part und Hook wählen → Vorschau →
  **ÜBERNEHMEN**. Danach abwechselnd Part/Hook bis zum Ende, ein kurzer Rest wird Outro.
- Abschnitt antippen: **Art** wählen (INTRO, PART, HOOK, BRIDGE, OUTRO), **BEGINNT BEI / ENDET NACH** mit ◂ ▸ verschieben,
  **ANHÖREN**, **TEILEN T …** (ab Abspielposition), **+ NÄCHSTER** (zusammenlegen).
- Vertippt? **Rückgängig** oben im Kopf. **AUTOMATISCH ERKENNEN** holt die Erkennung zurück.
- Dein Text bleibt in seinen Takten. Deine Einteilung bleibt auch nach ½× / 2× / Takt-1-Korrekturen an derselben Stelle.

## Text schreiben (Reiter TEXT)

1. Oben auf **TEXT** tippen. Der Song ist nach der Analyse in Abschnitte eingeteilt (Intro, Hook, Part …).
2. **Eine Zeile = ein Takt.** Links steht die Taktnummer, rechts die Silben der Zeile.
3. Oben wählst du das **Ziel**: wie viele Silben in einen Takt passen sollen (langsam, normal, schnell).
   Die Zahl rechts ist **grün**, wenn es passt, **orange**, wenn es zu viele Silben sind, und weiß, wenn noch Platz ist.
4. **Enter** springt in den nächsten Takt. Löschen in einer leeren Zeile springt zurück.
5. Text in **(runden Klammern)** ist ein Adlib und zählt nicht mit, z.B. `Wir sind hier (yeah)`.
6. **Hook:** Du schreibst sie einmal, sie steht dann automatisch in allen Hooks (Baustein).
   Soll eine Hook anders sein: **EIGENER TEXT** antippen. **ALS BAUSTEIN** macht sie wieder gleich.
7. **Zum Mithören:** unten PLAY drücken. Der aktuelle Takt wird grün markiert, mit **MITLAUFEN** scrollt der Text mit.
   **Taktnummer antippen** spielt ab einen Takt vorher. **LOOP** an einem Abschnitt wiederholt nur diesen Teil.
8. Längeren Text aus einer anderen App einfügen: Er wird automatisch auf die Takte verteilt (Leerzeilen und Überschriften wie `[Hook]` fallen weg).
9. Unten: **TEXT KOPIEREN** (ganzer Song mit Überschriften, z.B. für WhatsApp oder Notizen).

Der Text wird automatisch gespeichert. Der Silbenzähler ist eine Schätzung (für deutsche Texte gebaut, häufige englische Wörter wie „yeah“, „life“, „baby“ kennt er).

## Aufnehmen (Reiter STUDIO)

Im Studio siehst du alle Spuren untereinander: oben die **Abschnitte** und Taktnummern, darunter der **BEAT**, dann deine
Gesangs-Spuren mit allen Takes. Mit **−/+** zoomst du (ganzer Song … 4 Takte), wischen schiebt den Ausschnitt.

**Vorher einmal:** unten **EINRICHTUNG** öffnen → Kopfhörer abziehen, Lautstärke mittel bis laut, leise sein → **LATENZ MESSEN**.

1. **Kopfhörer aufsetzen** (am besten mit Kabel). Sonst nimmt das Mikro den Beat mit auf.
2. **Spur wählen:** Die Spur mit der **roten Taste ●** wird aufgenommen. **+ SPUR** legt eine neue an (HAUPT, DOUBLE oder ADLIB – so viele du willst).
3. **Wo?** Oben einen **Abschnitt antippen** (z.B. PART 1) = nur dieser Bereich (Punch-in). Ohne Bereich startet die Aufnahme beim Takt der Abspielposition und läuft bis STOP.
4. Unten **REC** drücken: ein Takt **Vorzähler**, dann läuft die Aufnahme. **TEXT** oben zeigt den Teleprompter (beim Aufnehmen immer).
5. Der neue Take ist gleich ausgewählt: **ANHÖREN**, **AKTIV** (zu hören oder nicht), **LÖSCHEN**, verschieben mit **◂ TAKT / ◂ SCHLAG / ◂ 10 MS** usw. – oder den ausgewählten Take einfach **mit dem Finger ziehen**.
   **SCHNEIDEN:** Abspielposition in den Take setzen (auf die Beat-Spur tippen), Take antippen → **HIER TEILEN**. Beide Teile sind eigene Takes (z.B. einen löschen).
   **EINBLENDEN / AUSBLENDEN:** AUS, KURZ, MITTEL, LANG – sichtbar als Schräge am Take.
   Etwas falsch gemacht? Oben **Pfeil nach links = Rückgängig** (auch gelöschte Takes und Spuren kommen zurück), Pfeil nach rechts = Wiederholen.
6. **M** = Spur stumm, **S** = Solo (nur diese Spur hören). Das geht auch für den **BEAT**. Spurnamen antippen = Name ändern, Lautstärke, Panorama, alle Takes, Spur löschen.

Tipps:
- Setzt du kurz vor dem Takt ein (Auftakt), wird das automatisch mitgenommen.
- Für alle neuen Takes zu spät/zu früh: in der Einrichtung die Latenz mit **−5 / +5** anpassen.
- **Klick zu laut/leise:** EINRICHTUNG → KLICK + VORZÄHLER: LEISE / MITTEL / LAUT.

### Bluetooth-Kopfhörer

Früher hat Android beim Aufnehmen auf „Telefon-Modus“ geschaltet: Der Beat klang im Bluetooth-Kopfhörer dumpf und komisch.
Jetzt nimmt die App selbst auf (Musik-Modus): Der Beat bleibt in voller Qualität, aufgenommen wird mit dem **Mikro vom Handy**.
1. Bluetooth-Kopfhörer verbinden, im Studio **EINRICHTUNG** öffnen → **MITKLATSCHEN**.
2. 4 tiefe Klicks zählen ein, dann bei jedem hohen Klick **einmal klatschen** (12-mal), genau so, wie du es im Kopfhörer hörst.
3. Die App misst die Verzögerung und zieht sie von jeder Aufnahme ab. Liegen Takes trotzdem leicht daneben: **−5 / +5**.

### Beat auf einem anderen Handy (wenn Kopfhörer am Handy Probleme machen)

1. Im Studio beim **BEAT** auf **M** tippen (Beat hier stumm). Unten steht dann die Anleitung.
2. Auf dem anderen Handy denselben Beat öffnen und die Kopfhörer dort einstecken. Hier die Abspielposition auf den Anfang (bzw. den gewünschten Takt) setzen.
3. Hier **REC** drücken (ohne Vorzähler) und sofort den Beat auf dem anderen Handy starten.
4. **Einmal laut auf die EINS klatschen** (Anfang eines Takts), dann rappen. **STOP**.
5. Die App sucht den Klatscher und legt den Take genau auf den Takt. Dann **M** beim Beat wieder aus und anhören.
   Passt es um einen Takt nicht: Take mit **◂ TAKT / TAKT ▸** verschieben. Kein Klatscher gefunden: Take von Hand ziehen.

## Tempo zum Üben (Reiter BEAT)

Im Reiter BEAT: **TEMPO ZUM ÜBEN** mit **−** und **+** (in 5-%-Schritten von 70 % bis 120 %). Der Beat wird langsamer
oder schneller, die Tonhöhe bleibt gleich. Auf die Prozentzahl tippen = zurück auf 100 %.
Bei anderem Tempo sind deine Takes stumm. Im STUDIO, MIX und EXPORT läuft immer das Original-Tempo.

## Vocals entfernen (Reiter BEAT)

Du hast nur einen Song mit Gesang statt eines Beats? Unten im Reiter BEAT **VOCALS ENTFERNEN (INSTRUMENTAL)** antippen.

1. Beim ersten Mal lädt die App ein KI-Modell (ca. 35 MB, am besten im WLAN). Danach geht es ohne Internet.
2. Die Trennung dauert auf dem Handy etwa 1–3 Minuten. App so lange offen lassen.
3. Danach kannst du umschalten: **ORIGINAL** oder **OHNE GESANG**. Analyse, Text und Takes bleiben gleich.
4. Ehrlich: Es bleiben oft leise Reste der Stimme (vor allem Hall und hohe Töne). Für Übung und Demos reicht es meist.

## Mixen (Reiter MIX)

1. **VORLAGE** wählen: **CLEAN** (natürlich), **TRAP** (Autotune hart, Echo auf Adlibs), **OLDSCHOOL** (trocken, warm) oder **MELODIC** (sanftes Autotune, mehr Hall).
2. **KANÄLE**: Lautstärke vom Beat und jeder Gesangs-Spur. **M** = stumm, **S** = solo (wie im Studio).
3. **EFFEKTE**: Erst oben den Kanal antippen (z.B. HAUPT), dann Regler: Low-Cut, Tiefen, Mitten, Höhen, Kompressor
   (gleichmäßiger), De-Esser (weniger scharfe „S“), Hall, Echo, Panorama und **AUTOTUNE** (AUS / SANFT / HART, nach der Tonart des Beats).
4. **RAUM**: Größe des Halls und Echo im Takt (1/4, 1/8 …).
5. **MASTER · LAUTHEIT**: **−14 LUFS** für Spotify/YouTube, **−10 LUFS** für sehr laut. **LAUTHEIT PRÜFEN** rechnet den Song einmal durch
   und stellt die Lautstärke passend ein. Der Export nutzt das automatisch.
6. Doppeltippen auf einen Regler setzt ihn auf die Mitte (0) zurück. **ALLES AUF … ZURÜCKSETZEN** stellt die Vorlage wieder her.

## Exportieren und sichern (Reiter EXPORT)

1. **INHALT**: **GANZER SONG** (alle hörbaren Spuren; stumme Spuren fehlen, der Beat ist immer dabei), **NUR GESANG** (Acapella) oder **INSTRUMENTAL**. **FORMAT**: **MP3** (klein, zum Teilen) oder **WAV** (volle Qualität).
2. **EXPORTIEREN** drücken. Dann **IN MUSIK SPEICHERN** (landet im Ordner *Musik/Song-Studio*, z.B. für deinen Musik-Player) oder **TEILEN** (WhatsApp, Google Drive …).
3. **SPUREN EINZELN**: Beat und jede Gesangs-Spur als eigene WAV in einer ZIP-Datei, z.B. für ein Studio.
4. **LETZTE EXPORTE**: alle fertigen Dateien dieses Projekts zum Anhören, Speichern, Teilen oder Löschen.
5. **PROJEKT SICHERN**: das ganze Projekt (Beat, Text, Takes, Mix) als **eine ZIP-Datei** – **IN DOWNLOADS** (Ordner *Download/Song-Studio*) oder **TEILEN / DRIVE**.
   **Laden:** Oben auf den Projektnamen → **SICHERUNG LADEN (ZIP)** → Datei wählen. Es entsteht ein neues Projekt (bei gleichem Namen mit „(Kopie)“).

## Reime (Reiter TEXT)

Oben **REIME** antippen. Die App schlägt Reime auf das **letzte Wort der Zeile davor** vor (du kannst das Wort auch selbst eintippen).
Grün umrandet = echte Reime (*Nacht → macht, gedacht*), darunter **KLINGT ÄHNLICH** (*Nacht → Kraft, passt*).
Antippen hängt das Wort an deine aktuelle Zeile an, die Tastatur bleibt offen.

## Aus anderen Apps teilen

In YouTube, im Datei-Manager, in WhatsApp oder Google Drive auf **Teilen** → **Song-Studio**:

- **YouTube-Link** → neues Projekt, der Beat wird heruntergeladen und analysiert.
- **Audio-Datei** (mp3, wav, m4a) → neues Projekt mit diesem Beat.
- **Text** (z.B. aus Notizen) → neues Projekt, jede Zeile wird ein Takt im Reiter TEXT.
- **Projekt-ZIP** (Sicherung) → wird als Projekt geladen.

Ist das offene Projekt noch leer, wird es benutzt, sonst wird ein neues angelegt.

## Speicher (Einstellungen)

Oben rechts die Taste mit den drei Strichen (Einstellungen) → **SPEICHER**: wie viel Platz Beats, Takes und Exporte belegen, pro Projekt.
**AUFRÄUMEN**: nicht gewählte Takes, Exporte (Kopien im Musik-Ordner bleiben) und Reste löschen – jeweils mit Nachfrage.
Das KI-Modell für „Vocals entfernen“ (~39 MB) kann dort auch gelöscht werden; es wird bei Bedarf neu geladen.

## Im Browser am PC ausprobieren (optional)

Nur nötig, wenn du am Computer testen willst. Link-Import, Teilen und das automatische Laden des KI-Modells gehen im Browser nicht, nur in der App.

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

## Für Entwickler

- `src/storage/`: Speicher-Schicht. Browser nutzt IndexedDB, Android nutzt SQLite und App-Ordner.
- `src/audio/`: Wiedergabe, Wellenform, Klick
- `src/analysis/`: Beat-Analyse in TypeScript (läuft im Web Worker). Prüfen mit synthetischen Test-Beats:
  `python3 scripts/gen_test_beats.py /tmp/beats && npx tsx scripts/eval-analysis.ts /tmp/beats`
- `src/lyrics/`: Songtext im Takt-Raster (`layout.ts`) und Silbenzähler (`syllables.ts`). Prüfen: `npx tsx scripts/eval-syllables.ts`
- `src/recording/`: Aufnahme, Takes, Latenz. Prüfen: `npx tsx scripts/eval-takes.ts`
- `src/mix/` + `src/dsp/`: Mischpult (eigene Effekte als AudioWorklet), Autotune (YIN + PSOLA), Tempo (WSOLA), Lautheit (BS.1770). Prüfen: `npx tsx scripts/eval-mix.ts`
- `src/export/`: MP3/WAV im Worker, ZIP-Sicherung (`backup.ts`)
- `src/separate/`: Vocal-Trennung (Spleeter als ONNX, onnxruntime-web). Prüfen: `SEP_DIR=… npx tsx scripts/eval-separate.ts` (Anleitung im Skript)
- `src/lyrics/rhymes.ts` + `public/reime/de.txt`: Reime. Prüfen: `npx tsx scripts/eval-rhymes.ts`
- `android/app/src/main/java/de/songstudio/app/`: LinkImportPlugin (yt-dlp), ScreenPlugin (Bildschirm an), ExportPlugin (Musik-/Download-Ordner, Teilen), ModelPlugin (KI-Modell laden), SharePlugin (Teilen-Ziel)
- `.github/workflows/android-apk.yml`: automatischer APK-Build

## Lizenzen von Teilen, die mitgeliefert oder geladen werden

- Vocal-Trennung: [Spleeter](https://github.com/deezer/spleeter) (Deezer, MIT), ONNX-Fassung aus [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0), [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT)
- MP3: LAME (LGPL) über [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (MIT)
- Reim-Wortliste `public/reime/de.txt`: [FrequencyWords](https://github.com/hermitdave/FrequencyWords) von Hermit Dave (Daten aus OpenSubtitles), CC BY-SA 4.0 – siehe `public/reime/LIZENZ.txt`
- Link-Import: [youtubedl-android](https://github.com/yausername/youtubedl-android) (yt-dlp, ffmpeg)
