import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TajweedClient } from '@quran-lab/tajweedformer';

/**
 * Verse-anchored realignment.
 *
 * The original whole-surah pass (align-rayan-audio.ts) aligns a sequence-only
 * banded DP over the entire surah, so a character can match a token from a
 * repeated phrase far away in time — producing words stretched over 5-12s.
 *
 * This script instead:
 *  1. Anchors verse boundaries, snapped to the nearest detected pause in the
 *     audio (the existing timings' verse boundaries are accurate to ~0.3s).
 *  2. Re-recognizes each verse separately, so tokens can only come from that
 *     verse — errors cannot propagate across verses.
 *  3. Splits each verse at interior pauses (>=180ms) and aligns each phrase
 *     separately, so word drift cannot cross a pause.
 *  4. Aligns at word level: each word consumes a span of consonant tokens,
 *     scored by consonant-sequence match minus a duration prior (expected
 *     duration proportional to consonant count) and a boundary prior.
 *  5. Reports per-verse anchor coverage and flags implausible word durations
 *     instead of silently interpolating over them.
 *
 * Usage:
 *   bun run tsx scripts/align-verse-anchored.ts --surah 18 [--limit 5] [--debug]
 * Requires an existing public/timings/<NNN>.json as the anchor source.
 */

interface QuranJsonSurah {
  id: number;
  verses: Array<{ id: number; text: string }>;
}

interface WordTiming { i: number; s: number; e: number }
interface VerseTiming { v: number; s: number; e: number; w: WordTiming[] }
interface SurahTimings { surah: number; verses: VerseTiming[] }

interface ConsonantToken {
  ch: string;
  firstSec: number;
  endSec: number;
}

interface Pause { start: number; end: number }

const ROOT = resolve(import.meta.dirname, '..');
const CACHE_DIR = join(ROOT, '.cache', 'rayan_audio');
const TIMINGS_DIR = join(ROOT, 'public', 'timings');
const QURAN_JSON_PATH = join(ROOT, 'src', 'data', 'quran_data.json');
const SAMPLE_RATE = 16000;

const ISTIADHA = 'أعوذ بالله من الشيطان الرجيم';
const BISMILLAH = 'بسم الله الرحمن الرحيم';

function normalizeArabicChars(text: string): string {
  return text
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآءؤئ]/g, 'ء')
    .replace(/ٱ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A]/g, '');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Expected-duration weight of a word: one unit per consonant, plus the extra
 * hold of madd (2 counts and up), shadda and tanween. Used only for the
 * duration/boundary priors, never for token-sequence matching.
 */
function arabicWeight(text: string): number {
  const consonants = normalizeArabicChars(text).length;
  const madd = (text.match(/[\u0653\u0670\u06E5\u06E6]/g) ?? []).length;
  const shadda = (text.match(/\u0651/g) ?? []).length;
  const tanween = (text.match(/[\u064B-\u064D]/g) ?? []).length;
  return Math.max(1, consonants + 1.5 * madd + 0.8 * shadda + 0.6 * tanween);
}

/** Consonant tokens (absolute seconds) from raw model tokens, vowels folded in. */
function extractConsonantTokens(
  tokens: Array<{ name: string; firstMs: number; lastMs: number }>,
  offsetSec: number,
): ConsonantToken[] {
  const result: ConsonantToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^[\u0621-\u064A]$/.test(t.name)) {
      let endMs = t.lastMs;
      let j = i + 1;
      while (j < tokens.length && /^[a-z]+$/.test(tokens[j].name)) {
        endMs = Math.max(endMs, tokens[j].lastMs);
        j++;
      }
      result.push({
        ch: t.name === 'ة' ? 'ه' : t.name,
        firstSec: offsetSec + t.firstMs / 1000,
        endSec: offsetSec + endMs / 1000,
      });
    }
  }
  return result;
}

/** Detect pauses: 10ms RMS windows below the 10th-percentile level, >=120ms long. */
function detectPauses(samples: Float32Array): Pause[] {
  const W = 160; // 10ms @ 16kHz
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

/** Small Needleman-Wunsch score between a word's consonants and a token span. */
function seqScore(a: string, b: string): number {
  const MATCH = 2.0;
  const MISMATCH = -1.2;
  const GAP = -0.9;
  const W = b.length + 1;
  const dp = new Float64Array((a.length + 1) * W);
  for (let i = 1; i <= a.length; i++) dp[i * W] = i * GAP;
  for (let j = 1; j <= b.length; j++) dp[j] = j * GAP;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const diag = dp[(i - 1) * W + (j - 1)] + (a[i - 1] === b[j - 1] ? MATCH : MISMATCH);
      const up = dp[(i - 1) * W + j] + GAP;
      const left = dp[i * W + (j - 1)] + GAP;
      dp[i * W + j] = Math.max(diag, up, left);
    }
  }
  return dp[a.length * W + b.length];
}

interface ExpectedWord {
  /** 0-based word index, or -1 for intro pseudo-words (alignment only). */
  wordIndex: number;
  chars: string;
  /** Duration weight: consonants plus extra hold for madd/shadda/tanween. */
  weight: number;
}

interface SegmentWordResult {
  s: number;
  e: number;
  anchored: boolean;
  matchedChars: number;
}

/**
 * Word-level DP alignment for one pause-bounded segment.
 * Each word consumes a span of 0..len+2 consonant tokens. A span is scored by
 * consonant-sequence match minus a duration prior (expected word duration
 * proportional to its consonant count within the segment) and a boundary
 * prior (deviation from the linearly expected word start). Unanchored
 * (0-token) words are interpolated between anchored neighbours inside this
 * segment only, proportionally to consonant count.
 */
function alignSegmentWords(
  words: ExpectedWord[],
  tokens: ConsonantToken[],
  segStart: number,
  segEnd: number,
): SegmentWordResult[] {
  const m = words.length;
  const n = tokens.length;
  const results: SegmentWordResult[] = words.map(() => ({ s: segStart, e: segStart, anchored: false, matchedChars: 0 }));
  if (m === 0) return results;

  const totalWeight = words.reduce((sum, w) => sum + w.weight, 0);
  const segDur = Math.max(0.3, segEnd - segStart);
  const cumBefore: number[] = [];
  {
    let c = 0;
    for (const w of words) { cumBefore.push(c); c += w.weight; }
  }
  const tokenStr = tokens.map((t) => t.ch);

  const at = (k: number, j: number) => k * (n + 1) + j;
  const dp = new Float64Array((m + 1) * (n + 1)).fill(-1e9);
  const choice = new Int16Array((m + 1) * (n + 1)).fill(-1);
  for (let j = 0; j <= n; j++) dp[at(0, j)] = -0.4 * j; // skip tokens before first word

  for (let k = 0; k < m; k++) {
    const w = words[k];
    const len = Math.max(1, w.chars.length);
    const expectedStart = segStart + segDur * (cumBefore[k] / Math.max(1, totalWeight));
    const expectedDur = Math.max(0.08, segDur * (w.weight / Math.max(1, totalWeight)));
    for (let j = 0; j <= n; j++) {
      if (dp[at(k, j)] <= -1e8) continue;
      const maxT = Math.min(len + 2, n - j);
      for (let t = 0; t <= maxT; t++) {
        let score: number;
        if (t === 0) {
          score = -4.0;
        } else {
          const spanStart = tokens[j].firstSec;
          const spanDur = Math.max(0.02, tokens[j + t - 1].endSec - spanStart);
          const durPen = Math.min(1.5, Math.abs(Math.log((spanDur + 0.08) / (expectedDur + 0.08))) * 1.2);
          // A late start is more perceptible than an early one: penalize it more.
          const late = spanStart - expectedStart;
          const boundPen = Math.min(1.8, (Math.abs(late) / segDur) * (late > 0 ? 6 : 3));
          score = seqScore(w.chars, tokenStr.slice(j, j + t).join('')) - durPen - boundPen;
        }
        const next = dp[at(k, j)] + score;
        if (next > dp[at(k + 1, j + t)]) {
          dp[at(k + 1, j + t)] = next;
          choice[at(k + 1, j + t)] = t;
        }
      }
    }
  }

  let bestJ = n;
  let best = -Infinity;
  for (let j = 0; j <= n; j++) {
    const v = dp[at(m, j)] - 0.4 * (n - j); // skip leftover tokens
    if (v > best) { best = v; bestJ = j; }
  }

  // Backtrack token spans per word.
  let j = bestJ;
  for (let k = m - 1; k >= 0; k--) {
    const t = Math.max(0, choice[at(k + 1, j)]);
    const j0 = j - t;
    if (t > 0 && j0 >= 0) {
      results[k].s = tokens[j0].firstSec;
      results[k].e = tokens[j - 1].endSec;
      results[k].anchored = true;
      let hits = 0;
      const lim = Math.min(words[k].chars.length, t);
      for (let x = 0; x < lim; x++) if (words[k].chars[x] === tokenStr[j0 + x]) hits++;
      results[k].matchedChars = hits;
    }
    j = j0;
  }

  // Interpolate unanchored runs between anchored neighbours, by char count.
  let k = 0;
  while (k < m) {
    if (results[k].anchored) { k++; continue; }
    let next = k;
    while (next < m && !results[next].anchored) next++;
    const spanStart = k > 0 ? results[k - 1].e : segStart;
    let spanEnd = next < m ? results[next].s : segEnd;
    const runWeight = words.slice(k, next).reduce((sum, w) => sum + Math.max(1, w.weight), 0);
    // Collapsed run (neighbours share a timestamp): expand at a typical
    // per-char rate so the words get non-zero width instead of stacking.
    if (!(spanEnd > spanStart)) spanEnd = spanStart + runWeight * 0.12;
    let cur = spanStart;
    for (let x = k; x < next; x++) {
      const share = Math.max(0, spanEnd - spanStart) * (Math.max(1, words[x].weight) / Math.max(1, runWeight));
      results[x].s = cur;
      results[x].e = x === next - 1 ? Math.max(cur, spanEnd) : cur + share;
      cur = results[x].e;
    }
    k = next;
  }
  return results;
}

function decodeToPcmF32(mp3Path: string, pcmPath: string): Float32Array {
  if (!existsSync(pcmPath)) {
    execFileSync('ffmpeg', ['-y', '-i', mp3Path, '-f', 'f32le', '-ac', '1', '-ar', '16000', pcmPath], { stdio: 'pipe' });
  }
  const buf = readFileSync(pcmPath);
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength >> 2);
}

async function recognizeSlice(
  model: Awaited<ReturnType<typeof TajweedClient.prototype.model>>,
  samples: Float32Array,
): Promise<Array<{ name: string; firstMs: number; lastMs: number }>> {
  const session = await model.listen({ from: samples, sampleRate: SAMPLE_RATE, pace: 'fast', heads: 'all' });
  for await (const _chunk of session.chunks) { /* drain */ }
  const heads = await session.finish();
  return heads.decoded().tokens;
}

function parseArgs(argv: string[]) {
  let surah: number | null = null;
  let limit: number | null = null;
  let fromVerse: number | null = null;
  let toVerse: number | null = null;
  let debug = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--surah' && argv[i + 1]) surah = Number(argv[++i]);
    else if (argv[i] === '--limit' && argv[i + 1]) limit = Number(argv[++i]);
    else if (argv[i] === '--from-verse' && argv[i + 1]) fromVerse = Number(argv[++i]);
    else if (argv[i] === '--to-verse' && argv[i + 1]) toVerse = Number(argv[++i]);
    else if (argv[i] === '--debug') debug = true;
  }
  return { surah, limit, fromVerse, toVerse, debug };
}

async function main() {
  const { surah: surahId, limit, fromVerse, toVerse, debug } = parseArgs(process.argv.slice(2));
  if (surahId === null || !Number.isInteger(surahId)) {
    console.error('Usage: bunx tsx scripts/align-verse-anchored.ts --surah 18 [--limit 5] [--debug]');
    process.exit(2);
  }
  const key = process.env.QURANLAB_KEY;
  if (!key) { console.error('Missing QURANLAB_KEY in .env'); process.exit(1); }

  const padded = String(surahId).padStart(3, '0');
  const timingsPath = join(TIMINGS_DIR, `${padded}.json`);
  const mp3Path = join(CACHE_DIR, `${padded}.mp3`);
  const pcmPath = join(CACHE_DIR, `${padded}.f32`);
  if (!existsSync(timingsPath)) {
    console.error(`No existing timings at ${timingsPath} — run align-rayan-audio.ts first to create anchors.`);
    process.exit(1);
  }
  if (!existsSync(mp3Path) && !existsSync(pcmPath)) {
    console.error(`No cached audio for surah ${surahId} (${mp3Path}).`);
    process.exit(1);
  }

  // Recognized tokens per verse slice, so the DP can be re-tuned without paying
  // for recognition again. Keyed by the slice bounds it was recognized on.
  const tokenCachePath = join(CACHE_DIR, `${padded}.verse-tokens.json`);
  const tokenCache: Record<string, Array<{ name: string; firstMs: number; lastMs: number }>> =
    existsSync(tokenCachePath) ? JSON.parse(readFileSync(tokenCachePath, 'utf8')) : {};

  const anchors = JSON.parse(readFileSync(timingsPath, 'utf8')) as SurahTimings;
  const quranSurahs = JSON.parse(readFileSync(QURAN_JSON_PATH, 'utf8')) as QuranJsonSurah[];
  const quranSurah = quranSurahs.find((q) => q.id === surahId);
  if (!quranSurah) { console.error(`Surah ${surahId} not found in quran_data.json`); process.exit(1); }

  const samples = decodeToPcmF32(mp3Path, pcmPath);
  const durationSec = samples.length / SAMPLE_RATE;
  const pauses = detectPauses(samples);
  console.log(`Surah ${surahId}: ${durationSec.toFixed(1)}s, ${pauses.length} pauses detected`);

  // Verse boundary pauses: between verse i and i+1, snapped to nearest pause.
  const boundaryPause: Array<Pause | null> = []; // index i = pause after verse i (0-based)
  for (let i = 0; i < anchors.verses.length - 1; i++) {
    const target = (anchors.verses[i].e + anchors.verses[i + 1].s) / 2;
    let best: Pause | null = null;
    let bestDist = 2.0;
    for (const p of pauses) {
      const mid = (p.start + p.end) / 2;
      const d = Math.abs(mid - target);
      if (d < bestDist) { bestDist = d; best = p; }
    }
    boundaryPause.push(best);
    if (!best) boundaryPause[i] = null;
  }

  const verseSlice = (idx: number): { start: number; end: number } => {
    const prevEnd = idx > 0 ? (boundaryPause[idx - 1]?.end ?? anchors.verses[idx].s) : 0;
    const nextEnd = idx < boundaryPause.length
      ? (boundaryPause[idx]?.end ?? anchors.verses[idx].e)
      : durationSec;
    const start = idx === 0 ? 0 : Math.min(prevEnd, anchors.verses[idx].s + 0.5);
    return { start: Math.max(0, start), end: Math.min(durationSec, Math.max(nextEnd, anchors.verses[idx].e)) };
  };

  const client = await TajweedClient.create({ key, appId: process.env.QURANLAB_APP_ID || 'com.quranreader.align' });
  try {
    const model = await client.model();
    console.log(`Loaded TajweedFormer ${model.id} v${model.version}`);

    const rangeMode = fromVerse !== null || toVerse !== null;
    const startVi = fromVerse !== null ? fromVerse - 1 : 0;
    const endVi = toVerse !== null ? toVerse : limit ? Math.min(limit, quranSurah.verses.length) : quranSurah.verses.length;
    const outVerses: VerseTiming[] = [];
    const flagged: Array<{ verse: number; issue: string }> = [];
    let totalWords = 0;
    let longWords = 0;

    for (let vi = startVi; vi < endVi; vi++) {
      const verse = quranSurah.verses[vi];
      const anchor = anchors.verses[vi];
      const { start, end } = verseSlice(vi);
      const startSample = Math.floor(start * SAMPLE_RATE);
      const endSample = Math.min(samples.length, Math.ceil(end * SAMPLE_RATE));
      const slice = samples.subarray(startSample, endSample);

      const cacheKey = `${start.toFixed(2)}-${end.toFixed(2)}`;
      let rawTokens = tokenCache[cacheKey];
      if (!rawTokens) {
        rawTokens = await recognizeSlice(model, slice);
        tokenCache[cacheKey] = rawTokens;
        writeFileSync(tokenCachePath, JSON.stringify(tokenCache));
      }
      const recognized = extractConsonantTokens(rawTokens, start);

      // Build expected words for this verse (+ optional intro pseudo-words on verse 1).
      const expectedWords: ExpectedWord[] = [];
      if (vi === 0 && surahId !== 1 && surahId !== 9) {
        const prefix = recognized.slice(0, 30).map((t) => t.ch).join('');
        const intros: string[] = [];
        if (prefix.includes('عذ') || prefix.includes('شط')) intros.push(ISTIADHA);
        if (prefix.includes('بسم') || prefix.includes('رحم')) intros.push(BISMILLAH);
        for (const intro of intros) {
          for (const part of intro.split(' ')) {
            const norm = normalizeArabicChars(part);
            if (norm) expectedWords.push({ wordIndex: -1, chars: norm, weight: arabicWeight(part) });
          }
        }
      }
      const introChars = expectedWords.reduce((sum, w) => sum + w.chars.length, 0);
      const words = verse.text.trim().split(/\s+/).filter(Boolean);
      words.forEach((w, wIdx) => {
        const norm = normalizeArabicChars(w);
        expectedWords.push({ wordIndex: wIdx, chars: norm.length > 0 ? norm : 'ا', weight: arabicWeight(w) });
      });
      const totalChars = expectedWords.reduce((sum, w) => sum + w.chars.length, 0);

      const speechStart = anchor ? Math.max(start, anchor.s - 1.0) : start;
      const speechEnd = anchor ? Math.min(end, anchor.e + 1.0) : end;

      // Split the verse at interior pauses (>=250ms) and align each phrase
      // separately, so drift cannot cross a pause. Each pause's word boundary
      // is chosen by matching the fraction of tokens before the pause to
      // cumulative consonant count (more robust than time fraction under
      // tempo changes, since the recognizer drops consonants roughly evenly).
      const cumChars = [0];
      for (const w of expectedWords) cumChars.push(cumChars[cumChars.length - 1] + w.chars.length);
      const splits: Array<{ wordIdx: number; pause: Pause }> = [];
      let lastSplit = 0;
      for (const p of pauses) {
        if (p.end - p.start < 0.25 || p.start <= speechStart + 0.4 || p.end >= speechEnd - 0.4) continue;
        const pauseMid = (p.start + p.end) / 2;
        const tokensBefore = recognized.filter((t) => t.firstSec < pauseMid).length;
        const frac = Math.min(1, Math.max(0, tokensBefore / Math.max(1, recognized.length)));
        const target = frac * totalChars;
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let b = lastSplit + 1; b < expectedWords.length; b++) {
          const d = Math.abs(cumChars[b] - target);
          if (d < bestDist) { bestDist = d; bestIdx = b; }
        }
        if (bestIdx > lastSplit && bestIdx < expectedWords.length) {
          splits.push({ wordIdx: bestIdx, pause: p });
          lastSplit = bestIdx;
        }
      }
      const segRanges: Array<{ from: number; to: number }> = [];
      {
        let from = 0;
        for (const sp of splits) { segRanges.push({ from, to: sp.wordIdx }); from = sp.wordIdx; }
        segRanges.push({ from, to: expectedWords.length });
      }

      const segResults: SegmentWordResult[] = new Array(expectedWords.length);
      let matchedCharsTotal = 0;
      segRanges.forEach((range, si) => {
        const segStartBound = si === 0
          ? (introChars > 0 ? start : (anchor ? anchor.s : speechStart))
          : splits[si - 1].pause.end;
        let segEndBound = si < splits.length ? splits[si].pause.start : (anchor ? anchor.e : speechEnd);
        if (!(segEndBound > segStartBound)) segEndBound = speechEnd;
        const tokFrom = si === 0 ? -Infinity : (splits[si - 1].pause.start + splits[si - 1].pause.end) / 2;
        const tokTo = si < splits.length ? (splits[si].pause.start + splits[si].pause.end) / 2 : Infinity;
        const segTokens = recognized.filter((t) => t.firstSec >= tokFrom && t.firstSec < tokTo);
        const res = alignSegmentWords(expectedWords.slice(range.from, range.to), segTokens, segStartBound, segEndBound);
        res.forEach((r, ri) => {
          segResults[range.from + ri] = r;
          matchedCharsTotal += r.matchedChars;
        });
      });
      const coverage = totalChars > 0 ? matchedCharsTotal / totalChars : 0;

      // Group into words, monotonic within this verse only.
      // Intro pseudo-words (wordIndex -1) are alignment-only, never emitted.
      const wList: WordTiming[] = [];
      let prevEnd = start;
      expectedWords.forEach((ew, idx) => {
        const r = segResults[idx];
        if (!r) return;
        if (ew.wordIndex < 0) { prevEnd = Math.max(prevEnd, r.e); return; }
        const s = round2(Math.max(prevEnd, Math.min(r.s, speechEnd)));
        let e = round2(Math.max(s, Math.min(r.e, speechEnd + 0.5)));
        if (e - s < 0.06) {
          // Avoid near-zero-duration artifacts: borrow a little room from the
          // gap before the next real word, without crossing its start.
          const nextIdx = expectedWords.findIndex((w2, j2) => j2 > idx && w2.wordIndex >= 0);
          const cap = nextIdx >= 0 && segResults[nextIdx] ? segResults[nextIdx].s : speechEnd + 0.5;
          e = round2(Math.max(e, Math.min(s + 0.12, cap - 0.01, speechEnd + 0.5)));
        }
        prevEnd = e;
        wList.push({ i: ew.wordIndex, s, e });
        totalWords++;
        const dur = e - s;
        if (dur > 1.5) longWords++;
        if (dur > 2.5) flagged.push({ verse: verse.id, issue: `word ${ew.wordIndex} is ${dur.toFixed(2)}s` });
      });
      if (coverage < 0.5) flagged.push({ verse: verse.id, issue: `low anchor coverage ${(coverage * 100).toFixed(0)}%` });

      outVerses.push({
        v: verse.id,
        s: wList.length ? wList[0].s : round2(start),
        e: wList.length ? wList[wList.length - 1].e : round2(start),
        w: wList,
      });

      if (debug || (vi + 1) % 20 === 0) {
        console.log(
          `verse ${verse.id}: slice ${start.toFixed(1)}-${end.toFixed(1)}s ` +
          `expected ${totalChars} chars (${introChars} intro), recognized ${recognized.length}, segments ${segRanges.length}, coverage ${(coverage * 100).toFixed(0)}%`,
        );
      }
    }

    console.log(
      `\nProcessed ${outVerses.length} verses, ${totalWords} words. ` +
      `Words >1.5s: ${longWords} (${((longWords / Math.max(1, totalWords)) * 100).toFixed(1)}%).`,
    );
    if (flagged.length) {
      console.log('Flagged:');
      for (const f of flagged.slice(0, 40)) console.log(`  verse ${f.verse}: ${f.issue}`);
      if (flagged.length > 40) console.log(`  …and ${flagged.length - 40} more`);
    }

    if (limit || rangeMode) {
      console.log('\n--limit/--from-verse run: not writing output.');
      if (rangeMode) console.log('RANGE_JSON_START\n' + JSON.stringify(outVerses) + '\nRANGE_JSON_END');
      return;
    }

    const backupPath = join(CACHE_DIR, `${padded}.pre-anchored.json`);
    if (!existsSync(backupPath)) copyFileSync(timingsPath, backupPath);
    const output: SurahTimings = { surah: surahId, verses: outVerses };
    writeFileSync(timingsPath, JSON.stringify(output));
    console.log(`Wrote ${timingsPath} (backup of previous timings: ${backupPath})`);
    await model.close();
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
