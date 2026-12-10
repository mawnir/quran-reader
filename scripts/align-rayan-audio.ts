import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TajweedClient } from '@quran-lab/tajweedformer';

interface SurahAudioEntry {
  id: number;
  name: string;
  aya: number;
  arabic: string;
  audio: string;
}

interface QuranJsonSurah {
  id: number;
  name: string;
  verses: Array<{ id: number; text: string }>;
}

interface WordTiming {
  i: number;
  s: number;
  e: number;
}

interface VerseTiming {
  v: number;
  s: number;
  e: number;
  w: WordTiming[];
}

interface SurahTimings {
  surah: number;
  verses: VerseTiming[];
}

interface ExpectedChar {
  verse: number; // 0 for optional Isti'adha / Bismillah prefix
  wordIndex: number;
  ch: string;
}

interface ConsonantToken {
  ch: string;
  firstMs: number;
  /** End time including any immediately trailing vowel token */
  endMsWithVowel: number;
}

const ROOT = resolve(import.meta.dirname, '..');
const CACHE_DIR = join(ROOT, '.cache', 'rayan_audio');
const TIMINGS_DIR = join(ROOT, 'public', 'timings');
const AUDIO_JSON_PATH = join(ROOT, 'src', 'data', 'rayan_moh_aud.json');
const QURAN_JSON_PATH = join(ROOT, 'src', 'data', 'quran_data.json');

const ISTIADHA_WORDS = ['أعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'];
const BISMILLAH_WORDS = ['بسم', 'الله', 'الرحمن', 'الرحيم'];

// TajweedFormer enforces a 20-minute (1200s) per-session limit.
// Process audio in 10-minute windows with 10s overlap and stitch tokens cleanly.
const WINDOW_SEC = 600;
const OVERLAP_SEC = 10;
const SAMPLE_RATE = 16000;

function normalizeArabicChars(text: string): string {
  return text
    // Strip Uthmani annotation/pause marks & diacritics (tashkeel + superscript alef)
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    // Normalize hamza/alef carriers to match TajweedFormer's consonant tokens
    .replace(/[أإآءؤئ]/g, 'ء')
    .replace(/ٱ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A]/g, '');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractConsonantTokens(
  tokens: Array<{ name: string; firstMs: number; lastMs: number }>,
): ConsonantToken[] {
  const result: ConsonantToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^[\u0621-\u064A]$/.test(t.name)) {
      let endMs = t.lastMs;
      // Include immediately following vowel token(s) (e.g. 'a', 'uu', 'ii')
      let j = i + 1;
      while (j < tokens.length && /^[a-z]+$/.test(tokens[j].name)) {
        endMs = Math.max(endMs, tokens[j].lastMs);
        j++;
      }
      const ch = t.name === 'ة' ? 'ه' : t.name;
      result.push({ ch, firstMs: t.firstMs, endMsWithVowel: endMs });
    }
  }
  return result;
}

/**
 * Banded Needleman-Wunsch alignment between expected Arabic consonant chars
 * and TajweedFormer's emitted consonant tokens.
 */
function alignCharsToTokens(
  expected: ExpectedChar[],
  recognized: ConsonantToken[],
  audioDurationSec: number,
): Map<string, { s: number; e: number }> {
  const N = expected.length;
  const M = recognized.length;
  const wordBounds = new Map<string, { s: number; e: number }>();

  if (N === 0) return wordBounds;

  const matchedTok = new Int32Array(N).fill(-1);

  if (M > 0) {
    // Band width scales with length difference + generous slack for skips/madd
    const band = Math.max(600, Math.min(2500, Math.abs(N - M) + 1000));
    const GAP_EXP = -0.25; // expected silent alef/lam dropped in speech is common
    const GAP_REC = -0.6;
    const MATCH = 2.0;
    const MISMATCH = -1.2;

    // Sparse/banded DP using a Map-free offset array per row
    const rowOffsets = new Int32Array(N + 1);
    const rowLens = new Int32Array(N + 1);
    let totalCells = 0;

    for (let i = 0; i <= N; i++) {
      const center = Math.round((i / N) * M);
      const jMin = Math.max(0, center - band);
      const jMax = Math.min(M, center + band);
      rowOffsets[i] = jMin;
      rowLens[i] = jMax - jMin + 1;
      totalCells += rowLens[i];
    }

    const rowStartIdx = new Int32Array(N + 1);
    let acc = 0;
    for (let i = 0; i <= N; i++) {
      rowStartIdx[i] = acc;
      acc += rowLens[i];
    }

    const dp = new Float32Array(totalCells).fill(-1e9);
    const bt = new Uint8Array(totalCells); // 0=diag, 1=up, 2=left

    const getDp = (i: number, j: number): number => {
      const off = rowOffsets[i];
      const len = rowLens[i];
      if (j < off || j >= off + len) return -1e9;
      return dp[rowStartIdx[i] + (j - off)];
    };

    const setDp = (i: number, j: number, val: number, dir: number) => {
      const off = rowOffsets[i];
      const idx = rowStartIdx[i] + (j - off);
      dp[idx] = val;
      bt[idx] = dir;
    };

    // Init row 0 and col 0
    for (let j = rowOffsets[0]; j < rowOffsets[0] + rowLens[0]; j++) {
      setDp(0, j, j * GAP_REC, 2);
    }
    for (let i = 1; i <= N; i++) {
      if (rowOffsets[i] === 0) {
        setDp(i, 0, i * GAP_EXP, 1);
      }
    }

    for (let i = 1; i <= N; i++) {
      const expCh = expected[i - 1].ch;
      const jMin = rowOffsets[i];
      const jMax = jMin + rowLens[i] - 1;
      for (let j = Math.max(1, jMin); j <= jMax; j++) {
        const recCh = recognized[j - 1].ch;
        const score = expCh === recCh ? MATCH : MISMATCH;

        const diag = getDp(i - 1, j - 1) + score;
        const up = getDp(i - 1, j) + GAP_EXP;
        const left = getDp(i, j - 1) + GAP_REC;

        if (diag >= up && diag >= left) {
          setDp(i, j, diag, 0);
        } else if (up >= left) {
          setDp(i, j, up, 1);
        } else {
          setDp(i, j, left, 2);
        }
      }
    }

    // Backtrack from (N, M)
    let i = N;
    let j = M;
    while (i > 0 || j > 0) {
      const off = rowOffsets[i];
      const len = rowLens[i];
      if (j < off || j >= off + len) break;
      const dir = bt[rowStartIdx[i] + (j - off)];

      if (i > 0 && j > 0 && dir === 0) {
        if (expected[i - 1].ch === recognized[j - 1].ch) {
          matchedTok[i - 1] = j - 1;
        }
        i--;
        j--;
      } else if (i > 0 && (j === 0 || dir === 1)) {
        i--;
      } else {
        j--;
      }
    }
  }

  // Build per-char start/end in seconds, interpolating across unanchored chars
  const starts = new Float64Array(N);
  const ends = new Float64Array(N);
  const anchored = new Uint8Array(N);

  for (let k = 0; k < N; k++) {
    const r = matchedTok[k];
    if (r >= 0) {
      starts[k] = recognized[r].firstMs / 1000;
      ends[k] = recognized[r].endMsWithVowel / 1000;
      anchored[k] = 1;
    }
  }

  let cursor = 0;
  while (cursor < N) {
    if (anchored[cursor]) {
      cursor++;
      continue;
    }
    let nextAnchor = cursor;
    while (nextAnchor < N && !anchored[nextAnchor]) {
      nextAnchor++;
    }

    const spanStart = cursor > 0 ? ends[cursor - 1] : 0;
    const spanEnd = nextAnchor < N ? starts[nextAnchor] : audioDurationSec;
    const safeEnd = Math.max(spanStart, spanEnd);
    const count = nextAnchor - cursor;
    const step = (safeEnd - spanStart) / count;

    for (let k = cursor; k < nextAnchor; k++) {
      const idx = k - cursor;
      starts[k] = spanStart + idx * step;
      ends[k] = spanStart + (idx + 1) * step;
    }
    cursor = nextAnchor;
  }

  // Group char timings into word timings
  for (let k = 0; k < N; k++) {
    const { verse, wordIndex } = expected[k];
    if (verse === 0) continue;
    const key = `${verse}:${wordIndex}`;
    const existing = wordBounds.get(key);
    const s = starts[k];
    const e = ends[k];
    if (!existing) {
      wordBounds.set(key, { s, e });
    } else {
      existing.s = Math.min(existing.s, s);
      existing.e = Math.max(existing.e, e);
    }
  }

  return wordBounds;
}

async function downloadIfNeeded(url: string, destPath: string): Promise<void> {
  if (existsSync(destPath)) return;
  console.log(`Downloading ${url}...`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
}

function decodeToPcmF32(mp3Path: string, pcmPath: string): Float32Array {
  if (!existsSync(pcmPath)) {
    execFileSync(
      'ffmpeg',
      ['-y', '-i', mp3Path, '-f', 'f32le', '-ac', '1', '-ar', '16000', pcmPath],
      { stdio: 'pipe' },
    );
  }
  const buf = readFileSync(pcmPath);
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength >> 2);
}

function parseSurahArgs(argv: string[]): number[] {
  const surahs: number[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--surah' && argv[i + 1]) {
      surahs.push(Number(argv[++i]));
    } else if (arg === '--range' && argv[i + 1] && argv[i + 2]) {
      const start = Number(argv[++i]);
      const end = Number(argv[++i]);
      for (let s = start; s <= end; s++) surahs.push(s);
    } else if (arg === '--all') {
      for (let s = 1; s <= 114; s++) surahs.push(s);
    }
  }
  return surahs.filter((n) => Number.isInteger(n) && n >= 1 && n <= 114);
}

async function main() {
  const argv = process.argv.slice(2);
  const resume = argv.includes('--resume');
  const debug = argv.includes('--debug');
  const surahIds = parseSurahArgs(argv);

  if (surahIds.length === 0) {
    console.error('Usage: bun run align:audio -- --surah 1 | --range 1 10 | --all [--resume]');
    process.exit(2);
  }

  const key = process.env.QURANLAB_KEY;
  const appId = process.env.QURANLAB_APP_ID || 'com.quranreader.align';
  if (!key) {
    console.error('Missing QURANLAB_KEY in .env');
    process.exit(1);
  }

  mkdirSync(CACHE_DIR, { recursive: true });
  mkdirSync(TIMINGS_DIR, { recursive: true });

  const audioEntries = JSON.parse(readFileSync(AUDIO_JSON_PATH, 'utf8')) as SurahAudioEntry[];
  const quranSurahs = JSON.parse(readFileSync(QURAN_JSON_PATH, 'utf8')) as QuranJsonSurah[];

  const client = await TajweedClient.create({ key, appId });
  try {
    const model = await client.model();
    console.log(`Loaded TajweedFormer ${model.id} v${model.version}`);

    for (const surahId of surahIds) {
      const padded = String(surahId).padStart(3, '0');
      const outPath = join(TIMINGS_DIR, `${padded}.json`);

      if (resume && existsSync(outPath)) {
        console.log(`Skipping surah ${surahId} (already exists)`);
        continue;
      }

      const audioEntry = audioEntries.find((a) => a.id === surahId);
      const quranSurah = quranSurahs.find((q) => q.id === surahId);
      if (!audioEntry || !quranSurah) {
        console.warn(`Surah ${surahId} not found in data files, skipping.`);
        continue;
      }

      const mp3Path = join(CACHE_DIR, `${padded}.mp3`);
      const pcmPath = join(CACHE_DIR, `${padded}.f32`);

      await downloadIfNeeded(audioEntry.audio, mp3Path);
      const samples = decodeToPcmF32(mp3Path, pcmPath);
      const durationSec = samples.length / SAMPLE_RATE;
      console.log(`Aligning Surah ${surahId} (${audioEntry.name}, ${durationSec.toFixed(1)}s)...`);

      const allRawTokens: Array<{ name: string; firstMs: number; lastMs: number }> = [];
      const stepSamples = (WINDOW_SEC - OVERLAP_SEC) * SAMPLE_RATE;
      const windowSamples = WINDOW_SEC * SAMPLE_RATE;

      let winIdx = 0;
      for (let startSample = 0; startSample < samples.length; startSample += stepSamples) {
        const endSample = Math.min(samples.length, startSample + windowSamples);
        const slice = samples.subarray(startSample, endSample);
        if (slice.length < SAMPLE_RATE * 0.5) break;

        const windowOffsetMs = (startSample / SAMPLE_RATE) * 1000;
        const isFirstWindow = winIdx === 0;
        const isLastWindow = endSample >= samples.length;

        const session = await model.listen({
          from: slice,
          sampleRate: SAMPLE_RATE,
          pace: 'fast',
          heads: 'all',
        });
        for await (const _chunk of session.chunks) {
          // drain streaming chunks until completion
        }
        const heads = await session.finish();
        const decoded = heads.decoded();

        // Stitch windows at the midpoint of each 10s overlap so boundary words aren't duplicated
        const minKeepMs = isFirstWindow ? 0 : windowOffsetMs + (OVERLAP_SEC / 2) * 1000;
        const maxKeepMs = isLastWindow
          ? Infinity
          : windowOffsetMs + (WINDOW_SEC - OVERLAP_SEC / 2) * 1000;

        for (const t of decoded.tokens) {
          const absFirst = t.firstMs + windowOffsetMs;
          const absLast = t.lastMs + windowOffsetMs;
          if (absFirst >= minKeepMs && absFirst < maxKeepMs) {
            allRawTokens.push({ name: t.name, firstMs: absFirst, lastMs: absLast });
          }
        }

        winIdx++;
        if (isLastWindow) break;
      }

      const recognized = extractConsonantTokens(allRawTokens);

      if (debug) {
        console.log('windows:', winIdx, 'decoded.tokens:', allRawTokens.length, 'consonants:', recognized.length);
      }

      // Build expected character list, detecting optional Isti'adha & Bismillah intros
      const expected: ExpectedChar[] = [];
      const recPrefix = recognized.slice(0, 25).map((t) => t.ch).join('');

      if (recPrefix.includes('عذ') || recPrefix.includes('شط')) {
        ISTIADHA_WORDS.forEach((w, wIdx) => {
          for (const ch of normalizeArabicChars(w)) {
            expected.push({ verse: 0, wordIndex: wIdx, ch });
          }
        });
      }

      if (surahId !== 1 && surahId !== 9 && (recPrefix.includes('بسم') || recPrefix.includes('رحم'))) {
        BISMILLAH_WORDS.forEach((w, wIdx) => {
          for (const ch of normalizeArabicChars(w)) {
            expected.push({ verse: 0, wordIndex: 100 + wIdx, ch });
          }
        });
      }

      for (const verse of quranSurah.verses) {
        const words = verse.text.trim().split(/\s+/).filter(Boolean);
        words.forEach((w, wIdx) => {
          const norm = normalizeArabicChars(w);
          const chars = norm.length > 0 ? norm : 'ا';
          for (const ch of chars) {
            expected.push({ verse: verse.id, wordIndex: wIdx, ch });
          }
        });
      }

      const wordBounds = alignCharsToTokens(expected, recognized, durationSec);

      const verses: VerseTiming[] = [];
      let prevEnd = 0;

      for (const verse of quranSurah.verses) {
        const words = verse.text.trim().split(/\s+/).filter(Boolean);
        const wList: WordTiming[] = [];

        for (let wIdx = 0; wIdx < words.length; wIdx++) {
          const b = wordBounds.get(`${verse.id}:${wIdx}`);
          const rawS = b ? b.s : prevEnd;
          const rawE = b ? b.e : rawS;
          const s = round2(Math.max(prevEnd, rawS));
          const e = round2(Math.max(s, rawE));
          prevEnd = e;
          wList.push({ i: wIdx, s, e });
        }

        const s = wList.length > 0 ? wList[0].s : round2(prevEnd);
        const e = wList.length > 0 ? wList[wList.length - 1].e : s;
        verses.push({ v: verse.id, s, e, w: wList });
      }

      const output: SurahTimings = { surah: surahId, verses };
      writeFileSync(outPath, JSON.stringify(output));
      console.log(`Wrote ${outPath} (${verses.length} verses, ${recognized.length} consonant tokens)`);
    }

    await model.close();
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
