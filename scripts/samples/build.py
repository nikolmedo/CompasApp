"""
Builds the bundled sample banks from CC0 community libraries.

Downloads the chosen WAV files from VCSL and VSCO 2 CE (both CC0), trims the silence before
each attack, measures the real pitch of every note, cuts long tails, builds crossfaded loops
for sustained sounds, encodes mono Ogg Vorbis into public/samples/ and writes
src/audio/sampleBanks.ts. Needs Python 3 with numpy, and ffmpeg on the PATH.

  python scripts/samples/build.py --cache <folder for the downloaded WAV files>

The output is committed; run this only to change which recordings are bundled.
"""
import argparse
import concurrent.futures
import json
import math
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_AUDIO = os.path.join(ROOT, 'public', 'samples')
OUT_TS = os.path.join(ROOT, 'src', 'audio', 'sampleBanks.ts')
RATE = 44100
LIBRARIES = {
    'VCSL': 'https://raw.githubusercontent.com/sgossner/VCSL/master/',
    'VSCO': 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
}
NOTE_RE = re.compile(r'_([A-G]#?)(-?\d)(?=_|\.wav)')
PITCH_CLASSES = {n: i for i, n in enumerate(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])}


def nominal_midi(name):
    match = NOTE_RE.search(name)
    if not match:
        raise ValueError(f'no note name in {name}')
    return PITCH_CLASSES[match.group(1)] + (int(match.group(2)) + 1) * 12


# A melodic bank: every file in `folder` whose name contains one of `layers` (in order, soft to
# loud) and none of `skip`. `seconds` caps the length; `loop` builds a sustain loop instead.
MELODIC = [
    dict(id='piano', lib='VCSL', folder='Chordophones/Zithers/Grand Piano, Steinway B/Sus/',
         layers=['_vl2_', '_vl4_'], seconds=(8, 2.5), release=0.45),
    dict(id='harpsichord', lib='VCSL', folder='Chordophones/Zithers/Harpsichord, English/Sustains/Normal/',
         layers=['_rr1'], seconds=(4, 2), release=0.25),
    dict(id='vibes', lib='VCSL', folder='Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/',
         layers=['_v1_', '_v2_'], seconds=(5, 3), release=0.6),
    dict(id='marimba', lib='VCSL', folder='Idiophones/Struck Idiophones/Marimba/',
         layers=['_soft_', '_loud_'], seconds=(3, 1.2), release=0.4),
    dict(id='harp', lib='VCSL', folder='Chordophones/Composite Chordophones/Concert Harp/',
         layers=['_mf', '_f'], seconds=(6, 2.5), release=0.8),
    dict(id='glockenspiel', lib='VCSL', folder='Idiophones/Struck Idiophones/Glockenspiel/',
         layers=['_soft_', '_loud_'], seconds=(3, 3), release=0.6),
    dict(id='kalimba', lib='VCSL', folder='Idiophones/Plucked Idiophones/Kalimba, Kenya/',
         layers=['_vl3_'], seconds=(3, 2), release=0.4),
    dict(id='upright', lib='VSCO', folder='Strings/Solo Contrabass/Pizz/',
         layers=['_v1_rr1', '_v3_rr1'], seconds=(2.5, 1.5), release=0.25),
    dict(id='pizzicato', lib='VSCO', folder='Strings/Violin Section/Pizz/',
         layers=['_v1_rr1', '_v2_rr1'], seconds=(1.5, 1), release=0.2),
    dict(id='strings', lib='VSCO', loop=True, release=0.5, parts=[
        dict(folder='Strings/Violin Section/susVib/', layers=['_v1', '_v2']),
        dict(folder='Strings/Viola Section/susvib/', layers=['_v1_1', '_v2_1']),
        dict(folder='Strings/Cello Section/susvib/', layers=['_v1_1', '_v3_1']),
    ]),
    dict(id='flute', lib='VSCO', folder='Woodwinds/Flute/susvib/', layers=['_v1_1'], loop=True, release=0.25),
    dict(id='clarinet', lib='VSCO', folder='Woodwinds/Clarinet/susLong/', layers=['_v1_', '_v3_'], loop=True, release=0.2),
    dict(id='trumpet', lib='VSCO', folder='Brass/Trumpet/sus/', layers=['_v1_', '_v3_'], loop=True, release=0.2),
    dict(id='frenchhorn', lib='VSCO', folder='Brass/F Horn/sus/', layers=['_v1_1', '_v3_1'], loop=True, release=0.3),
    dict(id='sax', lib='VCSL', folder='Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato/',
         layers=['_vl2_', '_vl3_'], loop=True, release=0.2),
]

# Drum hits: one bank each, files listed soft to loud. Files that share a layer are round robins.
V, M = 'VCSL', 'Membranophones/Struck Membranophones/'
I = 'Idiophones/Struck Idiophones/'
DRUMS = {
    'snare': [[M + 'Snare Drum, Modern 1/Snare2_HitSN_v3_rr1_Mid.wav', M + 'Snare Drum, Modern 1/Snare2_HitSN_v3_rr2_Mid.wav'],
              [M + 'Snare Drum, Modern 1/Snare2_HitSN_v6_rr1_Mid.wav', M + 'Snare Drum, Modern 1/Snare2_HitSN_v6_rr2_Mid.wav'],
              [M + 'Snare Drum, Modern 1/Snare2_HitSN_v9_rr1_Mid.wav', M + 'Snare Drum, Modern 1/Snare2_HitSN_v9_rr2_Mid.wav']],
    'snare2': [[M + 'Snare Drum, Modern 2/Snare3M_HitSN_v2_rr1_Mid.wav', M + 'Snare Drum, Modern 2/Snare3M_HitSN_v2_rr2_Mid.wav'],
               [M + 'Snare Drum, Modern 2/Snare3M_HitSN_v5_rr1_Mid.wav', M + 'Snare Drum, Modern 2/Snare3M_HitSN_v5_rr2_Mid.wav']],
    'rim': [[M + 'Snare Drum, Modern 2/Snare3M_Xstick_v2_rr1_Mid.wav', M + 'Snare Drum, Modern 2/Snare3M_Xstick_v2_rr2_Mid.wav']],
    'hatclosed': [[I + 'Hi-Hat Cymbal/HiHat_HitC_v1_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitC_v1_rr2_Mid.wav'],
                  [I + 'Hi-Hat Cymbal/HiHat_HitC_v3_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitC_v3_rr2_Mid.wav'],
                  [I + 'Hi-Hat Cymbal/HiHat_HitC_v4_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitC_v4_rr2_Mid.wav']],
    'hatopen': [[I + 'Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitO_rr2_Mid.wav']],
    'clap': [[I + 'Claps/Clap_rr1.wav', I + 'Claps/Clap_rr2.wav', I + 'Claps/Clap_rr3.wav', I + 'Claps/Clap_rr4.wav']],
    'tomlow': [[M + 'Tom 2/Stick/TomL_HitS_v2_rr1_Mid.wav', M + 'Tom 2/Stick/TomL_HitS_v2_rr2_Mid.wav'],
               [M + 'Tom 2/Stick/TomL_HitS_v4_rr1_Mid.wav', M + 'Tom 2/Stick/TomL_HitS_v4_rr2_Mid.wav']],
    'tomhigh': [[M + 'Tom 1/Stick/TomH_HitS_v2_rr1_Mid.wav', M + 'Tom 1/Stick/TomH_HitS_v2_rr2_Mid.wav'],
                [M + 'Tom 1/Stick/TomH_HitS_v4_rr1_Mid.wav', M + 'Tom 1/Stick/TomH_HitS_v4_rr2_Mid.wav']],
    'ride': [[I + 'Suspended Cymbal 2/susCymb2_hit_stick_mp1.wav'], [I + 'Suspended Cymbal 2/susCymb2_hit_stick_mf1.wav']],
    'crash': [[I + 'Suspended Cymbal 1/susCymb1_hit_mp1.wav'], [I + 'Suspended Cymbal 1/susCymb1_hit_f1.wav'],
              [I + 'Suspended Cymbal 1/susCymb1_hit_fff1.wav']],
    'cowbell': [[I + 'Cowbells/Cowbell1_Normal_v2_rr1_Mid.wav'], [I + 'Cowbells/Cowbell1_Normal_v3_rr1_Mid.wav']],
    'conga': [[M + 'Conga/Conga_HitN_v1_rr1_Sum.wav', M + 'Conga/Conga_HitN_v1_rr2_Sum.wav'],
              [M + 'Conga/Conga_HitN_v3_rr1_Sum.wav', M + 'Conga/Conga_HitN_v3_rr2_Sum.wav']],
    'congalow': [[M + 'Conga/Tumba_HitN_v1_rr1_Sum.wav', M + 'Conga/Tumba_HitN_v1_rr2_Sum.wav'],
                 [M + 'Conga/Tumba_HitN_v2_rr1_Sum.wav', M + 'Conga/Tumba_HitN_v2_rr2_Sum.wav']],
    'congahigh': [[M + 'Conga/Quinto_HitN_v1_rr1_Sum.wav', M + 'Conga/Quinto_HitN_v1_rr2_Sum.wav'],
                  [M + 'Conga/Quinto_HitN_v3_rr1_Sum.wav', M + 'Conga/Quinto_HitN_v3_rr2_Sum.wav']],
    'bongo': [[M + 'Bongos/BongoH_Hit1_v1_rr1_Mid.wav', M + 'Bongos/BongoH_Hit1_v1_rr2_Mid.wav'],
              [M + 'Bongos/BongoH_Hit1_v3_rr1_Mid.wav', M + 'Bongos/BongoH_Hit1_v3_rr2_Mid.wav']],
    'shaker': [[I + 'Shaker, Small/Mid_ShakerHighFaster_Down_rr1.wav', I + 'Shaker, Small/Mid_ShakerHighFaster_Down_rr2.wav']],
    'maracas': [[I + 'Shaker, Small/Mid_ShakerDouble_Down_rr1.wav', I + 'Shaker, Small/Mid_ShakerDouble_Down_rr2.wav']],
    'cabasa': [[I + 'Cabasa/Cabasa1_Hit_rr1_Mid.wav', I + 'Cabasa/Cabasa1_Hit_rr2_Mid.wav']],
    'clave': [[I + 'Claves/Claves1_Hit_v1_rr1_Mid.wav'], [I + 'Claves/Claves1_Hit_v3_rr1_Mid.wav']],
    'agogo': [[I + 'Agogo Bells/Agogo_High_v1_rr1_Mid.wav'], [I + 'Agogo Bells/Agogo_High_v3_rr1_Mid.wav']],
    'tambourine': [[I + 'Tambourine 1/Tamb1_Hit_v1_rr1_Mid.wav'], [I + 'Tambourine 1/Tamb1_Hit_v2_rr1_Mid.wav']],
}
DRUM_SECONDS = {'crash': 4, 'ride': 3, 'hatopen': 1.6}


def fetch(job):
    lib, path, cache = job
    target = os.path.join(cache, lib, *path.split('/'))
    if os.path.exists(target) and os.path.getsize(target) > 0:
        return target
    os.makedirs(os.path.dirname(target), exist_ok=True)
    url = LIBRARIES[lib] + urllib.parse.quote(path)
    with urllib.request.urlopen(url, timeout=120) as response, open(target + '.part', 'wb') as out:
        out.write(response.read())
    os.replace(target + '.part', target)
    return target


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def encode(signal, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '4', path], input=signal.astype(np.float32).tobytes(), check=True)


def trim_start(signal):
    """Drops the silence before the attack, keeping 2 ms so the transient is intact."""
    peak = np.max(np.abs(signal)) or 1
    above = np.nonzero(np.abs(signal) > peak * 0.02)[0]
    start = max(0, (above[0] if len(above) else 0) - int(0.002 * RATE))
    return signal[start:]


def cap(signal, seconds):
    """Cuts the tail at `seconds` with a fade, so long decays do not end in a click."""
    length = min(len(signal), int(seconds * RATE))
    out = signal[:length].copy()
    fade = min(length // 3, int(0.25 * RATE))
    out[length - fade:] *= np.linspace(1, 0, fade) ** 2
    return out


def measure_pitch(signal):
    """Fundamental in MIDI note numbers (YIN), from a steady stretch after the attack."""
    start = int(0.08 * RATE)
    frame = signal[start:start + int(0.25 * RATE)]
    if len(frame) < 4096:
        return None
    frame = frame - frame.mean()
    lag_max = int(RATE / 30)
    size = len(frame) - lag_max
    if size < 1024:
        return None
    x = frame
    diff = np.array([np.sum((x[:size] - x[tau:tau + size]) ** 2) for tau in range(lag_max)])
    cumulative = np.cumsum(diff[1:])
    normalized = np.ones_like(diff)
    normalized[1:] = diff[1:] * np.arange(1, lag_max) / np.where(cumulative == 0, 1, cumulative)
    lag_min = int(RATE / 4500)
    candidates = np.nonzero(normalized[lag_min:] < 0.15)[0]
    if len(candidates):
        tau = candidates[0] + lag_min
        while tau + 1 < lag_max and normalized[tau + 1] < normalized[tau]:
            tau += 1
    else:
        tau = int(np.argmin(normalized[lag_min:])) + lag_min
        if normalized[tau] > 0.4:
            return None
    if 1 <= tau < lag_max - 1:
        a, b, c = normalized[tau - 1], normalized[tau], normalized[tau + 1]
        shift = (a - c) / (2 * (a - 2 * b + c)) if (a - 2 * b + c) else 0
    else:
        shift = 0
    frequency = RATE / (tau + shift)
    return 69 + 12 * math.log2(frequency / 440)


def make_loop(signal):
    """
    Loops a steady stretch of a sustained note: the end of the loop is crossfaded with what
    comes before its start, so the jump back is seamless. Returns the shortened signal and the
    loop points in seconds.
    """
    length = len(signal)
    end = int(length * 0.88)
    loop_len = min(int(1.6 * RATE), int(length * 0.4))
    start = end - loop_len
    fade = min(int(0.3 * RATE), loop_len // 2, start)
    out = signal[:end].copy()
    ramp = np.linspace(0, 1, fade)
    gain_in, gain_out = np.sin(ramp * np.pi / 2), np.cos(ramp * np.pi / 2)
    out[end - fade:end] = signal[end - fade:end] * gain_out + signal[start - fade:start] * gain_in
    return out, start / RATE, end / RATE


def melodic_files(bank, tree):
    parts = bank.get('parts') or [dict(folder=bank['folder'], layers=bank['layers'])]
    chosen = []
    lowest_so_far = None
    for part in parts:
        names = sorted(p[len(part['folder']):] for p in tree[bank['lib']]
                       if p.startswith(part['folder']) and '/' not in p[len(part['folder']):] and p.endswith('.wav'))
        picked = []
        seen = set()
        for name in names:
            layer = next((i for i, token in enumerate(part['layers']) if token in name), None)
            if layer is None:
                continue
            note = nominal_midi(name)
            if (note, layer) in seen:
                continue
            seen.add((note, layer))
            picked.append((part['folder'] + name, note, layer))
        # A later part (a lower section) only fills the notes below the ones already covered.
        if lowest_so_far is not None:
            picked = [p for p in picked if p[1] < lowest_so_far]
        if picked:
            lowest_so_far = min(p[1] for p in picked) if lowest_so_far is None else min(lowest_so_far, min(p[1] for p in picked))
        chosen += picked
    return chosen


def tree_of(lib):
    repo = {'VCSL': 'sgossner/VCSL', 'VSCO': 'sgossner/VSCO-2-CE'}[lib]
    out = subprocess.run(['gh', 'api', f'repos/{repo}/git/trees/master?recursive=1'], check=True, capture_output=True, text=True).stdout
    return [x['path'] for x in json.loads(out)['tree'] if x['type'] == 'blob']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', required=True, help='folder for the downloaded WAV files, outside the repository')
    args = parser.parse_args()
    tree = {lib: tree_of(lib) for lib in LIBRARIES}

    plans = {bank['id']: melodic_files(bank, tree) for bank in MELODIC}
    jobs = [(bank['lib'], path, args.cache) for bank in MELODIC for path, _, _ in plans[bank['id']]]
    jobs += [(V, path, args.cache) for layers in DRUMS.values() for layer in layers for path in layer]
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        local = dict(zip([(j[0], j[1]) for j in jobs], pool.map(fetch, jobs)))
    print(f'{len(local)} source files ready', file=sys.stderr)

    banks = {}
    report = []
    for bank in MELODIC:
        entries = []
        for path, note, layer in plans[bank['id']]:
            signal = trim_start(decode(local[(bank['lib'], path)]))
            entries.append(dict(path=path, note=note, layer=layer, signal=signal, measured=measure_pitch(signal)))
        # Libraries number octaves differently: the most common whole-octave gap between the
        # name and the measured pitch is the library's offset for this bank.
        gaps = [round((e['measured'] - e['note']) / 12) * 12 for e in entries if e['measured'] is not None]
        offset = max(set(gaps), key=gaps.count) if gaps else 0
        peak = max(np.max(np.abs(e['signal'])) for e in entries) or 1
        # A note named a semitone off its sound is renamed only when every layer of it measures
        # the same shift: one stray measurement (struck bars, low pizzicato) is not enough.
        votes = {}
        for e in entries:
            if e['measured'] is None:
                continue
            deviation = e['measured'] - (e['note'] + offset)
            if abs(deviation) <= 0.4:
                votes.setdefault(e['note'], []).append(0)
            elif abs(deviation) < 1.4 and abs(deviation - round(deviation)) <= 0.4:
                votes.setdefault(e['note'], []).append(round(deviation))
            else:
                votes.setdefault(e['note'], []).append(None)
        shifts = {note: v[0] for note, v in votes.items() if len(v) >= 2 and v[0] and all(x == v[0] for x in v)}
        zones = []
        low, high = min(e['note'] for e in entries) + offset, max(e['note'] for e in entries) + offset
        for e in entries:
            root = e['note'] + offset
            tune = 0
            if e['measured'] is not None:
                deviation = e['measured'] - root
                if abs(deviation) <= 0.4:
                    tune = round(deviation * 100)
                elif shifts.get(e['note']) == round(deviation):
                    report.append(f"{bank['id']}: {e['path']} named {root}, measured {e['measured']:.2f}; rerooted")
                    root += round(deviation)
                    tune = round((e['measured'] - root) * 100)
                else:
                    report.append(f"{bank['id']}: {e['path']} measured {e['measured']:.2f}, named {root}; kept untuned")
            signal = e['signal'] / peak * 0.89
            zone = dict(root=root, layer=e['layer'])
            if bank.get('loop'):
                signal, loop_start, loop_end = make_loop(cap(signal, 8))
                zone['loop'] = [round(loop_start, 4), round(loop_end, 4)]
            else:
                longest, shortest = bank['seconds']
                position = (root - low) / max(1, high - low)
                signal = cap(signal, longest + (shortest - longest) * position)
            name = f"{bank['id']}/{root}-{e['layer']}.ogg"
            encode(signal, os.path.join(OUT_AUDIO, *name.split('/')))
            zone['file'] = name
            if tune:
                zone['tune'] = tune
            zones.append(zone)
        zones.sort(key=lambda z: (z['layer'], z['root']))
        banks[bank['id']] = dict(source=bank['lib'], layers=max(z['layer'] for z in zones) + 1, zones=zones)
        report.append(f"{bank['id']}: {len(zones)} zones, octave offset {offset:+d}, roots {low}-{high}")

    for hit, layers in DRUMS.items():
        signals = [[trim_start(decode(local[(V, path)])) for path in layer] for layer in layers]
        peak = max(np.max(np.abs(s)) for layer in signals for s in layer) or 1
        zones = []
        for layer_index, layer in enumerate(signals):
            for rr, signal in enumerate(layer):
                name = f'drums/{hit}-{layer_index}-{rr}.ogg'
                encode(cap(signal / peak * 0.89, DRUM_SECONDS.get(hit, 1.2)), os.path.join(OUT_AUDIO, *name.split('/')))
                zones.append(dict(root=60, layer=layer_index, file=name))
        banks[f'drum:{hit}'] = dict(source='VCSL', layers=len(layers), zones=zones)

    with open(OUT_TS, 'w', newline='\n') as out:
        out.write('// Generated by scripts/samples/build.py from CC0 libraries (see CREDITS.md). Do not edit by hand.\n')
        out.write("import type { SampleBank } from '../core/samples'\n\n")
        out.write('export const SAMPLE_BANKS: Record<string, SampleBank> = {\n')
        for bank_id, bank in banks.items():
            out.write(f"  '{bank_id}': {{\n    source: '{bank['source']}',\n    layers: {bank['layers']},\n    zones: [\n")
            for z in bank['zones']:
                extra = ''
                if 'tune' in z:
                    extra += f", tune: {z['tune']}"
                if 'loop' in z:
                    extra += f", loop: [{z['loop'][0]}, {z['loop'][1]}]"
                out.write(f"      {{ file: '{z['file']}', root: {z['root']}, layer: {z['layer']}{extra} }},\n")
            out.write('    ],\n  },\n')
        out.write('}\n')
    # Recordings no bank lists any more (a dropped note, a renamed bank) must not ship.
    listed = {os.path.normpath(os.path.join(OUT_AUDIO, *z['file'].split('/'))) for b in banks.values() for z in b['zones']}
    for folder, _, files in os.walk(OUT_AUDIO):
        for name in files:
            path = os.path.normpath(os.path.join(folder, name))
            if name.endswith('.ogg') and path not in listed:
                os.remove(path)
    total = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT_AUDIO) for f in fs)
    report.append(f'total bundled audio: {total / 1e6:.1f} MB')
    print('\n'.join(report))


if __name__ == '__main__':
    main()
