import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Pause-aware polish for word timings.
 *
 * The recognizer-based aligners are good at placing words, but a word's span
 * can still swallow a following silence (breath, verse pause, long madd gap),
 * start inside a silence, or overlap its neighbour. This pass fixes those
 * structurally, using only the cached audio:
 *
 *  - detects pauses from the PCM (same detector as align-verse-anchored.ts)
 *  - snaps a word start out of a pause to the pause end
 *  - trims a word end at a pause that starts inside its span
 *  - enforces global monotonicity (no overlapping words or verses)
 *  - widens near-zero words when there is room before the next word
 *  - recomputes each verse's s/e from its words
 *
 * Usage: bun run polish:timings -- --surah 6 [--dry-run] [--cap 1.8]
 */

interface WordTiming { i: number; s: number; e: number }
interface VerseTiming { v: number; s: number; e: number; w: WordTiming[] }
interface SurahTimings { surah: number; verses: VerseTiming[] }
interface Pause { start: number; end: number }

const ROOT = resolve(import.meta.dirname, '..');
const CACHE_DIR = join(ROOT, '.cache', 'rayan_audio');
const TIMINGS_DIR = join(ROOT, 'public', 'timings');
const SAMPLE_RATE = 16000;
const MIN_WORD = 0.06;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function decodeToPcmF32(mp3Path: string, pcmPath: string): Float32Array {
  if (!existsSync(pcmPath)) {
    execFileSync('ffmpeg', ['-y', '-i', mp3Path, '-f', 'f32le', '-ac', '1', '-ar', '16000', pcmPath], { stdio: 'pipe' });
  }
  const buf = readFileSync(pcmPath);
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength >> 2);
}

/** Detect pauses: 10ms RMS windows below the 10th-percentile level, >=120ms long. */
function detectPauses(samples: Float32Array): Pause[] {
  const W = 160;
  const n = Math.floor(samples.length / W);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const base = i * W;
    for (let k = 0; k < W; k++) {
      const x = samples[base + k];
      sum += x * x;
    }
    rms[i] = Math.sqrt(sum / W);
  }
  const sorted = Float32Array.from(rms).sort();
  const thresh = sorted[Math.floor(n * 0.1)];
  const pauses: Pause[] = [];
  let i = 0;
  while (i < n) {
    if (rms[i] < thresh) {
      let j = i;
      while (j < n && rms[j] < thresh) j++;
      if ((j - i) * 0.01 >= 0.12) pauses.push({ start: i * 0.01, end: j * 0.01 });
      i = j;
    } else {
      i++;
    }
  }
  return pauses;
}

interface Metrics {
  words: number;
  long15: number;
  long25: number;
  max: number;
  tiny: number;
  pauseCrossings: number;
  overlaps: number;
  verseOverlaps: number;
}

function measure(timings: SurahTimings, pauses: Pause[]): Metrics {
  const words = timings.verses.flatMap((v) => v.w);
  const durs = words.map((w) => w.e - w.s);
  let pauseCrossings = 0;
  let overlaps = 0;
  for (const v of timings.verses) {
    for (const w of v.w) {
      if (pauses.some((p) => p.start > w.s + 0.04 && p.start < w.e - 0.01)) pauseCrossings++;
    }
    for (let k = 1; k < v.w.length; k++) if (v.w[k].s < v.w[k - 1].e - 1e-6) overlaps++;
  }
  let verseOverlaps = 0;
  for (let k = 1; k < timings.verses.length; k++) {
    if (timings.verses[k].s < timings.verses[k - 1].e - 1e-6) verseOverlaps++;
  }
  return {
    words: words.length,
    long15: durs.filter((d) => d > 1.5).length,
    long25: durs.filter((d) => d > 2.5).length,
    max: Math.max(...durs),
    tiny: durs.filter((d) => d < MIN_WORD).length,
    pauseCrossings,
    overlaps,
    verseOverlaps,
  };
}

function fmt(m: Metrics): string {
  return (
    'words=' + m.words +
    ' >1.5s=' + m.long15 + ' (' + ((m.long15 / m.words) * 100).toFixed(1) + '%)' +
    ' >2.5s=' + m.long25 +
    ' max=' + m.max.toFixed(2) + 's' +
    ' <0.06s=' + m.tiny +
    ' pauseCrossings=' + m.pauseCrossings +
    ' wordOverlaps=' + m.overlaps +
    ' verseOverlaps=' + m.verseOverlaps
  );
}

function parseArgs(argv: string[]) {
  let surah: number | null = null;
  let cap = Infinity;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--surah' && argv[i + 1]) surah = Number(argv[++i]);
    else if (argv[i] === '--cap' && argv[i + 1]) cap = Number(argv[++i]);
    else if (argv[i] === '--dry-run') dryRun = true;
  }
  return { surah, cap, dryRun };
}

const { surah: surahId, cap, dryRun } = parseArgs(process.argv.slice(2));
if (surahId === null || !Number.isInteger(surahId)) {
  console.error('Usage: bun run polish:timings -- --surah 18 [--dry-run] [--cap 1.8]');
  process.exit(2);
}
const padded = String(surahId).padStart(3, '0');
const timingsPath = join(TIMINGS_DIR, padded + '.json');
const mp3Path = join(CACHE_DIR, padded + '.mp3');
const pcmPath = join(CACHE_DIR, padded + '.f32');
if (!existsSync(timingsPath)) {
  console.error('No timings at ' + timingsPath);
  process.exit(1);
}
if (!existsSync(mp3Path) && !existsSync(pcmPath)) {
  console.error('No cached audio for surah ' + surahId + ' (' + mp3Path + ')');
  process.exit(1);
}

const timings = JSON.parse(readFileSync(timingsPath, 'utf8')) as SurahTimings;
const samples = decodeToPcmF32(mp3Path, pcmPath);
const pauses = detectPauses(samples);
const before = measure(timings, pauses);

let changed = 0;
let cursor = 0;
for (const verse of timings.verses) {
  for (const w of verse.w) {
    const origS = w.s;
    const origE = w.e;

    let s = Math.max(cursor, w.s);
    const startPause = pauses.find((p) => s > p.start + 0.02 && s < p.end - 0.02);
    if (startPause) s = Math.max(s, startPause.end);
    // Late start: speech resumed at a pause end but this word begins well after
    // it. Pull the start back to the pause end when that does not overlap the
    // previous word.
    const priorPause = pauses
      .filter((p) => p.end <= s + 0.02 && s - p.end <= 0.35 && p.end >= cursor)
      .sort((a, b) => b.end - a.end)[0];
    if (priorPause && s - priorPause.end >= 0.05) s = priorPause.end;

    let e = Math.max(s + MIN_WORD, w.e);
    const insidePause = pauses.find((p) => p.start > s + 0.04 && p.start < e - 0.01);
    if (insidePause && insidePause.start - s >= 0.15) {
      // Enough audible width before the pause: end the word where silence starts.
      e = insidePause.start;
    } else if (insidePause && insidePause.end < e - MIN_WORD) {
      // Pause sits at the very start: begin the word when speech resumes.
      s = insidePause.end;
    }
    if (e - s > cap) e = s + cap;

    w.s = round2(s);
    w.e = round2(e);
    cursor = w.e;
    if (w.s !== origS || w.e !== origE) changed++;
  }
  // Backward clamp: a word may not run past the next word's start.
  for (let k = verse.w.length - 1; k >= 1; k--) {
    const next = verse.w[k];
    const prev = verse.w[k - 1];
    if (prev.e > next.s) prev.e = round2(Math.max(prev.s + MIN_WORD, next.s));
  }
  // Re-widen words left near-zero by the clamps, using the gap before the next word.
  for (let k = 0; k < verse.w.length; k++) {
    const w = verse.w[k];
    if (w.e - w.s >= MIN_WORD) continue;
    const limit = k + 1 < verse.w.length ? verse.w[k + 1].s : Infinity;
    w.e = round2(Math.min(limit - 0.01, w.s + 0.12));
    if (w.e < w.s + MIN_WORD) w.e = round2(w.s + MIN_WORD);
  }
  if (verse.w.length) {
    verse.s = verse.w[0].s;
    verse.e = verse.w[verse.w.length - 1].e;
  }
  cursor = verse.e;
}

const after = measure(timings, pauses);
console.log('Surah ' + surahId + ': ' + pauses.length + ' pauses detected');
console.log('before: ' + fmt(before));
console.log('after:  ' + fmt(after));
console.log('words changed: ' + changed);

if (dryRun) {
  console.log('--dry-run: not writing');
} else {
  const backupPath = join(CACHE_DIR, padded + '.pre-polish.json');
  if (!existsSync(backupPath)) copyFileSync(timingsPath, backupPath);
  writeFileSync(timingsPath, JSON.stringify(timings));
  console.log('Wrote ' + timingsPath + ' (backup: ' + backupPath + ')');
}
