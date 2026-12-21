"""
Erzeugt viele "realistische" Test-Beats mit bekannter Struktur – mit den Stolperfallen
echter Beats: Beat setzt vor der Hook aus, Snare-Fills, Crash/Riser an Übergängen,
Melodie im Part leiser oder weg, Hi-Hats kommen erst später dazu, gefiltertes Intro,
Producer-Tag, Bridge, Ausblenden, gemasterte (verdichtete) Lautstärke.

  python3 scripts/gen_real_beats.py <ausgabeordner> [anzahl=40] [seed=1]

Schreibt pro Beat eine WAV-Datei (22050 Hz) und eine .json mit den Sollwerten
(gleiches Format wie gen_test_beats.py). Prüfen: npx tsx scripts/eval-structure.ts <ordner>
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 22050
MINOR = [0, 2, 3, 5, 7, 8, 10]
MAJOR = [0, 2, 4, 5, 7, 9, 11]
NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

# Häufige Aufbauten von Rap-Beats (Art, Takte)
TEMPLATES = [
    [("intro", 4), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("outro", 4)],
    [("intro", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("outro", 8)],
    [("intro", 4), ("hook", 16), ("part", 16), ("hook", 16), ("part", 16), ("hook", 16), ("outro", 4)],
    [("intro", 8), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("bridge", 8), ("hook", 8), ("outro", 4)],
    [("intro", 2), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8)],
    [("intro", 4), ("part", 8), ("hook", 8), ("part", 8), ("hook", 8), ("part", 8), ("hook", 8)],
    [("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("outro", 4)],
    [("intro", 8), ("part", 24), ("hook", 8), ("part", 24), ("hook", 8), ("outro", 8)],
    [("intro", 4), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8)],
    [("intro", 4), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("bridge", 4), ("hook", 8), ("outro", 4)],
]


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


class Gen:
    def __init__(self, seed):
        self.rng = np.random.default_rng(seed)

    # ------------------------------------------------------------ Klänge
    def env(self, n, tau):
        return np.exp(-np.arange(n) / (tau * SR))

    def kick(self):
        n = int(0.3 * SR)
        t = np.arange(n) / SR
        f = 48 + 90 * np.exp(-t * 35)
        return np.sin(2 * np.pi * np.cumsum(f) / SR) * self.env(n, 0.1)

    def snare(self, g=1.0):
        n = int(0.18 * SR)
        x = np.diff(self.rng.standard_normal(n), prepend=0) * self.env(n, 0.05) * 0.4
        x += np.sin(2 * np.pi * 185 * np.arange(n) / SR) * self.env(n, 0.03) * 0.4
        return x * g

    def clap(self):
        n = int(0.15 * SR)
        x = np.diff(self.rng.standard_normal(n), prepend=0)
        e = self.env(n, 0.04)
        for d in (0.008, 0.016):
            k = int(d * SR)
            e[k:] += self.env(n - k, 0.03) * 0.6
        return x * e * 0.3

    def hat(self, open_=False, g=1.0):
        n = int((0.22 if open_ else 0.045) * SR)
        x = np.diff(np.diff(self.rng.standard_normal(n), prepend=0), prepend=0)
        return x * self.env(n, 0.07 if open_ else 0.01) * 0.07 * g

    def crash(self):
        n = int(1.6 * SR)
        x = np.diff(self.rng.standard_normal(n), prepend=0)
        return x * self.env(n, 0.5) * 0.12

    def riser(self, dur):
        n = int(dur * SR)
        x = self.rng.standard_normal(n)
        # Hochpass, der nach oben wandert: Differenz mit wachsendem Anteil
        a = np.linspace(0.2, 0.95, n)
        y = np.empty(n)
        prev = 0.0
        for i in range(n):  # einfacher Ein-Pol-Hochpass
            prev = a[i] * prev + (1 - a[i]) * x[i]
            y[i] = x[i] - prev
        return y * np.linspace(0, 1, n) ** 2 * 0.15

    def tone(self, freq, n, kind="saw", decay=None, att=0.005):
        t = np.arange(n) / SR
        if kind == "sine":
            x = np.sin(2 * np.pi * freq * t)
        elif kind == "saw":
            x = sum(np.sin(2 * np.pi * freq * k * t) / k for k in range(1, 8) if freq * k < SR / 2)
        elif kind == "bell":
            x = np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(2 * np.pi * freq * 2.76 * t) * self.env(n, 0.15)
        else:  # square
            x = sum(np.sin(2 * np.pi * freq * k * t) / k for k in (1, 3, 5, 7) if freq * k < SR / 2)
        e = np.ones(n)
        a = max(1, int(att * SR))
        e[:a] = np.linspace(0, 1, a)
        if decay:
            e *= self.env(n, decay)
        r = min(n, int(0.02 * SR))
        e[-r:] *= np.linspace(1, 0, r)
        return x * e

    def bass808(self, freq, n):
        t = np.arange(n) / SR
        x = np.tanh(2.5 * np.sin(2 * np.pi * freq * t)) * self.env(n, 0.9)
        a = int(0.004 * SR)
        x[:a] *= np.linspace(0, 1, a)
        r = min(n, int(0.03 * SR))
        x[-r:] *= np.linspace(1, 0, r)
        return x

    # ------------------------------------------------------------ Beat
    def make(self, name):
        rng = self.rng
        trap = rng.random() < 0.6
        bpm = int(rng.choice([130, 135, 140, 145, 150, 160])) if trap else int(rng.integers(78, 101))
        tonic = int(rng.integers(0, 12))
        mode = "minor" if rng.random() < 0.8 else "major"
        scale = MINOR if mode == "minor" else MAJOR
        layout = [tuple(s) for s in TEMPLATES[int(rng.integers(0, len(TEMPLATES)))]]
        beat = 60.0 / bpm
        bar = beat * 4
        pre = float(rng.choice([0.0, 0.0, 0.12, 0.31]))
        nbars = sum(n for _, n in layout)
        N = int((pre + nbars * bar + 1.5) * SR)
        drums = np.zeros(N)
        bass = np.zeros(N)
        mel = np.zeros(N)
        pad = np.zeros(N)
        extra = np.zeros(N)
        fx = np.zeros(N)

        # Eigenschaften dieses Beats (wie unterschiedlich sind Hook und Part?)
        contrast = rng.choice(["stark", "mittel", "schwach"], p=[0.35, 0.4, 0.25])
        verse_mel = 0.0 if (contrast == "stark" and rng.random() < 0.6) else float(rng.uniform(0.45, 0.9))
        hook_prog_diff = contrast == "stark" and rng.random() < 0.5
        hook_counter = contrast != "schwach" or rng.random() < 0.3
        intro_drums = rng.choice(["keine", "hats", "gefiltert"], p=[0.6, 0.25, 0.15])
        intro_lp = rng.random() < 0.5
        outro_drums = rng.random() < 0.4
        p_drop = 0.6  # Beat setzt vor der Hook aus
        p_fill = 0.5
        p_crash = 0.5
        p_riser = 0.3
        verse_build = rng.random() < 0.3  # erste Strophe: erst 4 Takte nur Kick + 808, Snare/Hi-Hats später
        mid_drop = rng.random() < 0.3  # Strophe: 1 Takt Pause in der Mitte
        tag = rng.random() < 0.4
        swing = float(rng.choice([0.0, 0.0, 0.15])) if not trap else 0.0

        degA = [0, 5, 2, 6] if mode == "minor" else [0, 4, 5, 3]
        degB = [3, 4, 0, 0] if mode == "minor" else [5, 3, 0, 4]
        motif = rng.integers(0, 5, size=8)
        motif2 = rng.integers(2, 7, size=6)

        def chord(deg):
            r = 48 + tonic + scale[deg]
            th = 48 + tonic + scale[(deg + 2) % 7] + (12 if deg + 2 >= 7 else 0)
            fi = 48 + tonic + scale[(deg + 4) % 7] + (12 if deg + 4 >= 7 else 0)
            return r, th, fi

        def put(buf, sig, t):
            s = int(round((pre + t) * SR))
            if s < 0 or s >= N:
                return
            e = min(N, s + len(sig))
            buf[s:e] += sig[: e - s]

        truth = []
        b0 = 0
        first_part = True
        for si, (kind, n) in enumerate(layout):
            truth.append({"kind": kind, "startBar": b0 + 1, "endBar": b0 + n + 1})
            nxt = layout[si + 1][0] if si + 1 < len(layout) else None
            is_first_part = kind == "part" and first_part
            if kind == "part":
                first_part = False
            for b in range(n):
                t0 = (b0 + b) * bar
                prog = degB if (kind == "hook" and hook_prog_diff) or kind == "bridge" else degA
                deg = prog[(b0 + b) % 4]
                root, th, fi = chord(deg)
                last = b == n - 1
                drop_full = last and nxt == "hook" and rng.random() < p_drop * 0.6
                drop_half = last and nxt == "hook" and not drop_full and rng.random() < p_drop * 0.5
                if kind == "part" and mid_drop and n >= 16 and b == n // 2 - 1:
                    drop_full = True
                fade = 1.0
                if kind == "outro":
                    fade = 1 - (b + 0.5) / n * 0.8
                # Flächen
                for m in (root + 12, th + 12, fi + 12):
                    put(pad, self.tone(midi_hz(m), int(bar * SR), "saw", att=0.08) * 0.035 * fade, t0)
                # Melodie (Hauptloop)
                mg = {"intro": 0.9, "part": verse_mel, "hook": 1.0, "bridge": 0.7, "outro": 0.8}[kind] * fade
                if mg > 0:
                    for s in range(8):
                        m = 72 + tonic + scale[(deg + int(motif[s])) % 7]
                        if kind == "bridge":
                            m += 0 if s % 2 else -12
                        put(mel, self.tone(midi_hz(m), int(beat / 2 * SR * 0.95), "bell", decay=0.25) * 0.09 * mg, t0 + s * beat / 2)
                # Gegenmelodie / Vocal-Chop im Hook
                if kind == "hook" and hook_counter:
                    for s in range(6):
                        m = 79 + tonic + scale[(deg + int(motif2[s])) % 7]
                        put(extra, self.tone(midi_hz(m), int(beat * 0.6 * SR), "square", decay=0.3, att=0.02) * 0.05, t0 + s * beat * 2 / 3)
                # Drums + 808
                drums_on = kind in ("part", "hook") or (kind == "outro" and outro_drums and b < n // 2)
                build = kind == "part" and is_first_part and verse_build and b < 4
                if drop_full:
                    drums_on = False
                lim = 4 if not drop_half else 2  # nur die ersten 2 Schläge
                if drums_on:
                    pattern = [0, 1.5, 2.25] if not trap else [0, 1.75, 2.5]
                    for k in pattern:
                        if k < lim:
                            put(drums, self.kick() * 0.8, t0 + k * beat)
                    for k in ([1, 3] if not trap else [2]):
                        if k < lim and not build:
                            put(drums, (self.clap() if kind == "hook" and trap else self.snare()), t0 + k * beat)
                    steps = (16 if kind == "hook" else 8) if trap else 8
                    for s in range(steps):
                        tt = s * bar / steps
                        if tt >= lim * beat or build:
                            break
                        sw = swing * beat / 2 if (s % 2 == 1 and not trap) else 0
                        put(drums, self.hat(open_=(kind == "hook" and not trap and s % 4 == 2)), t0 + tt + sw)
                    if trap and kind == "hook" and b % 2 == 1 and lim == 4:
                        for r in range(6):  # Hi-Hat-Rolle
                            put(drums, self.hat(g=0.8), t0 + 3 * beat + r * beat / 6)
                    # 808
                    put(bass, self.bass808(midi_hz(root - 24 if root - 24 >= 28 else root - 12), int(min(lim, 2.4) * beat * SR)) * 0.5, t0)
                    if lim == 4:
                        put(bass, self.bass808(midi_hz(root - 24 if root - 24 >= 28 else root - 12), int(1.4 * beat * SR)) * 0.45, t0 + 2.5 * beat)
                elif kind == "intro" and intro_drums == "hats":
                    for s in range(8):
                        put(drums, self.hat(g=0.8), t0 + s * bar / 8)
                elif kind == "intro" and intro_drums == "gefiltert":
                    for k in (0, 2):
                        put(drums, self.kick() * 0.35, t0 + k * beat)
                elif kind == "bridge" and b % 2 == 0:
                    put(drums, self.kick() * 0.6, t0)
                # Übergänge
                if last and nxt and kind in ("part", "hook", "bridge") and not drop_full and rng.random() < p_fill:
                    for r in range(4):
                        put(drums, self.snare(0.4 + 0.15 * r), t0 + 3 * beat + r * beat / 4)
                if last and nxt == "hook" and rng.random() < p_riser:
                    put(fx, self.riser(bar), t0)
                if b == 0 and kind == "hook" and rng.random() < p_crash:
                    put(fx, self.crash(), t0)
            b0 += n

        if tag:
            n = int(0.8 * SR)
            t = np.arange(n) / SR
            f0 = 140 + 30 * np.sin(2 * np.pi * 3 * t)
            v = np.sign(np.sin(2 * np.pi * np.cumsum(f0) / SR)) * self.env(n, 0.4)
            put(fx, v * 0.08, 0.3)

        # Intro gefiltert (Tiefpass)
        if intro_lp and layout[0][0] == "intro":
            e = int((pre + layout[0][1] * bar) * SR)
            for buf in (mel, pad):
                y = buf[:e].copy()
                a = 0.12
                acc = 0.0
                for i in range(len(y)):
                    acc += a * (y[i] - acc)
                    y[i] = acc
                buf[:e] = y * 2.2

        mix = drums * 1.0 + bass * 0.9 + mel + pad + extra + fx
        # Mastering: langsame Kompression + Sättigung (macht Lautstärke-Unterschiede kleiner)
        strength = float(rng.uniform(0.3, 0.8))
        win = int(0.4 * SR)
        env = np.sqrt(np.convolve(mix ** 2, np.ones(win) / win, mode="same")) + 1e-4
        target = np.percentile(env, 70)
        gain = (env / target) ** (-strength)
        gain = np.minimum(gain, 4.0)
        mix = mix * gain
        mix /= np.max(np.abs(mix)) + 1e-9
        drive = float(rng.uniform(1.0, 2.5))
        mix = np.tanh(drive * mix) / np.tanh(drive)
        mix += rng.standard_normal(N) * 0.002
        mix /= np.max(np.abs(mix)) * 1.05

        return mix, {
            "name": name,
            "bpm": bpm,
            "key": f"{NOTE[tonic]}{'m' if mode == 'minor' else ''}",
            "beatsPerBar": 4,
            "firstDownbeat": pre,
            "barCount": nbars,
            "sections": truth,
            "entryBar": truth[1]["startBar"] if truth[0]["kind"] == "intro" else 1,
            "style": "trap" if trap else "boombap",
            "contrast": str(contrast),
            "traits": {
                "verseMel": round(verse_mel, 2),
                "hookProgDiff": bool(hook_prog_diff),
                "hookCounter": bool(hook_counter),
                "introDrums": str(intro_drums),
                "verseBuild": bool(verse_build),
                "midDrop": bool(mid_drop),
                "tag": bool(tag),
                "master": round(strength, 2),
            },
        }


def write_wav(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "real-beats")
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    out.mkdir(parents=True, exist_ok=True)
    for i in range(count):
        g = Gen(seed * 1000 + i)
        name = f"real_{seed}_{i:02d}"
        x, truth = g.make(name)
        write_wav(out / f"{name}.wav", x)
        (out / f"{name}.json").write_text(json.dumps(truth, indent=1))
        s = " ".join(f"{d['kind'][0].upper()}{d['startBar']}" for d in truth["sections"])
        print(name, f"{len(x)/SR:.0f}s", truth["bpm"], truth["contrast"], s)
