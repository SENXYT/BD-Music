"""
Erzeugt synthetische Test-Beats mit bekannter Wahrheit (BPM, Tonart, Takt 1, Struktur)
für die Prüfung der Beat-Analyse.

  python3 scripts/gen_test_beats.py <ausgabeordner>

Schreibt pro Beat eine WAV-Datei und eine .json mit den Sollwerten.
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 44100
rng = np.random.default_rng(7)

MINOR = [0, 2, 3, 5, 7, 8, 10]
MAJOR = [0, 2, 4, 5, 7, 9, 11]


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def env_exp(n, tau):
    return np.exp(-np.arange(n) / (tau * SR))


def kick(n=int(0.35 * SR)):
    t = np.arange(n) / SR
    f = 45 + 80 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * env_exp(n, 0.12) * 0.9


def snare(n=int(0.2 * SR)):
    noise = rng.standard_normal(n)
    noise = np.diff(noise, prepend=0)  # Hochpass-artig
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * 190 * t) * env_exp(n, 0.04)
    return (noise * env_exp(n, 0.05) * 0.35 + tone * 0.4)


def hat(n=int(0.05 * SR), open_=False):
    if open_:
        n = int(0.25 * SR)
    noise = rng.standard_normal(n)
    noise = np.diff(np.diff(noise, prepend=0), prepend=0)
    return noise * env_exp(n, 0.08 if open_ else 0.012) * 0.08


def tone(freq, n, kind="sine", decay=None):
    t = np.arange(n) / SR
    if kind == "sine":
        x = np.sin(2 * np.pi * freq * t)
    elif kind == "saw":
        x = sum(np.sin(2 * np.pi * freq * k * t) / k for k in range(1, 7))
    else:  # square-ish
        x = sum(np.sin(2 * np.pi * freq * k * t) / k for k in (1, 3, 5, 7))
    a = int(0.01 * SR)
    e = np.ones(n)
    e[:a] = np.linspace(0, 1, a)
    if decay:
        e *= env_exp(n, decay)
    r = int(0.03 * SR)
    e[-r:] *= np.linspace(1, 0, r)
    return x * e


def add(buf, sig, start):
    s = int(round(start * SR))
    if s >= len(buf) or s < 0:
        return
    e = min(len(buf), s + len(sig))
    buf[s:e] += sig[: e - s]


def make_beat(name, bpm, tonic, mode, layout, style="boombap", pre_silence=0.0, meter=4, swing=0.0, noise=0.0):
    """layout: Liste (art, takte) mit art in intro/part/hook/outro
    swing: Verzögerung der Off-Beat-Hi-Hats (Anteil einer Achtel), noise: Rauschpegel"""
    scale = MINOR if mode == "minor" else MAJOR
    beat = 60.0 / bpm
    bar = beat * meter
    bars_total = sum(n for _, n in layout)
    dur = pre_silence + bars_total * bar + 1.0
    out = np.zeros(int(dur * SR))
    # Akkordfolge (Stufen): Moll i-VI-III-VII, Dur I-V-vi-IV
    degrees = [0, 5, 2, 6] if mode == "minor" else [0, 4, 5, 3]
    sections = []
    bar_i = 0
    for kind, nbars in layout:
        sections.append({"kind": kind, "startBar": bar_i + 1, "endBar": bar_i + nbars + 1})
        for b in range(nbars):
            t0 = pre_silence + (bar_i + b) * bar
            deg = degrees[(bar_i + b) % 4]
            root = 48 + tonic + scale[deg]
            third = 48 + tonic + scale[(deg + 2) % 7] + (12 if (deg + 2) >= 7 else 0)
            fifth = 48 + tonic + scale[(deg + 4) % 7] + (12 if (deg + 4) >= 7 else 0)
            # Pad (immer)
            padn = int(bar * SR)
            vol = 0.05 if kind in ("intro", "outro") else 0.045
            for m in (root + 12, third + 12, fifth + 12):
                add(out, tone(midi_hz(m), padn, "saw") * vol, t0)
            if kind in ("intro", "outro"):
                continue
            # Bass / 808
            add(out, tone(midi_hz(root - 12), int(beat * 1.5 * SR), "sine", decay=0.5) * 0.5, t0)
            add(out, tone(midi_hz(root - 12), int(beat * 1.0 * SR), "sine", decay=0.4) * 0.35, t0 + beat * 2.5)
            # Drums
            if style == "trap":
                for k in (0, 1.75, 2.5):
                    add(out, kick(), t0 + k * beat)
                add(out, snare(), t0 + 2 * beat)
                steps = 16 if kind == "hook" else 8
                for s in range(steps):
                    add(out, hat(), t0 + s * bar / steps)
            elif meter == 3:
                add(out, kick(), t0)
                add(out, snare() * 0.6, t0 + beat)
                add(out, snare() * 0.6, t0 + 2 * beat)
                for s in range(6):
                    add(out, hat(), t0 + s * beat / 2)
            else:
                for k in (0, 1.5, 2.25):
                    add(out, kick(), t0 + k * beat)
                add(out, snare(), t0 + beat)
                add(out, snare(), t0 + 3 * beat)
                for s in range(8):
                    sw = swing * beat / 2 if s % 2 == 1 else 0.0
                    add(out, hat(open_=(kind == "hook" and s % 2 == 1)), t0 + s * beat / 2 + sw)
            # Lead im Hook
            if kind == "hook":
                mel = [0, 2, 4, 2, 0, 4, 3, 1]
                for s in range(meter * 2):
                    deg2 = (deg + mel[s % len(mel)]) % 7
                    m = 72 + tonic + scale[deg2]
                    add(out, tone(midi_hz(m), int(beat / 2 * SR * 0.9), "square", decay=0.2) * 0.08, t0 + s * beat / 2)
        bar_i += nbars
    out /= np.max(np.abs(out)) * 1.1
    if noise > 0:
        out += rng.standard_normal(len(out)) * noise
        out /= np.max(np.abs(out)) * 1.05
    return out, {
        "name": name,
        "bpm": bpm,
        "key": f"{['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][tonic]}{'m' if mode=='minor' else ''}",
        "beatsPerBar": meter,
        "firstDownbeat": pre_silence,
        "barCount": bars_total,
        "sections": sections,
        "entryBar": sections[1]["startBar"] if sections[0]["kind"] == "intro" else 1,
        "style": style,
    }


def write_wav(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


STD = [("intro", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8), ("outro", 4)]
CASES = [
    ("boombap_92_Fsm", 92, 6, "minor", STD, "boombap", 0.0, 4),
    ("boombap_86_Am_offset", 86, 9, "minor", STD, "boombap", 0.37, 4),
    ("boombap_100_C", 100, 0, "major", [("intro", 4), ("hook", 8), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8)], "boombap", 0.0, 4),
    ("trap_140_Ebm", 140, 3, "minor", [("intro", 8), ("hook", 16), ("part", 16), ("hook", 16), ("part", 16), ("outro", 8)], "trap", 0.0, 4),
    ("slow_75_Dm", 75, 2, "minor", [("intro", 4), ("part", 16), ("hook", 8), ("part", 16), ("hook", 8)], "boombap", 0.21, 4),
    ("waltz_120_G", 120, 7, "major", [("intro", 4), ("part", 16), ("hook", 8), ("part", 8)], "boombap", 0.0, 3),
    # Endlosschleife ohne Hook, mit Swing
    ("loop_88_Gm", 88, 7, "minor", [("part", 32)], "boombap", 0.0, 4, 0.18, 0.0),
    # verrauscht + Swing
    ("noisy_95_Bm", 95, 11, "minor", STD, "boombap", 0.12, 4, 0.2, 0.03),
]

if __name__ == "__main__":
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "test-beats")
    out_dir.mkdir(parents=True, exist_ok=True)
    for case in CASES:
        x, truth = make_beat(*case)
        name = case[0]
        write_wav(out_dir / f"{name}.wav", x)
        (out_dir / f"{name}.json").write_text(json.dumps(truth, indent=1))
        print(name, f"{len(x)/SR:.1f}s")
