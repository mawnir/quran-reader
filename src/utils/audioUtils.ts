import audioData from '../data/rayan_moh_aud.json';
import { getCachedSurahTimings, putCachedTimings, timingsUrl } from './offlineAudio';
import { ActiveAudioPosition, SurahAudio, SurahTimings } from './types';

// Full-surah recitation metadata (one MP3 per surah).
export const surahAudioList = audioData as SurahAudio[];

const timingsCache = new Map<number, SurahTimings | null>();

// Resolve the audio entry for the surah currently being read.
export const getSurahAudio = (surahNumber: number | null): SurahAudio | null => {
  if (surahNumber == null) return null;
  return surahAudioList.find((entry) => entry.id === surahNumber) ?? null;
};

/**
 * Lazy-load per-surah timing JSON from /timings/<surah:03d>.json.
 * Returns null gracefully when a surah's timing file is not available yet.
 */
export const fetchSurahTimings = async (
  surahNumber: number,
  signal?: AbortSignal,
): Promise<SurahTimings | null> => {
  if (timingsCache.has(surahNumber)) {
    return timingsCache.get(surahNumber) ?? null;
  }

  // Offline-downloaded timings live in offline storage and /timings/*.json
  // is not runtime-cached by the service worker, so check the store first.
  const cached = await getCachedSurahTimings<SurahTimings>(surahNumber);
  if (cached) {
    timingsCache.set(surahNumber, cached);
    return cached;
  }
  if (signal?.aborted) return null;

  try {
    const res = await fetch(timingsUrl(surahNumber), { signal });
    if (!res.ok) {
      if (res.status === 404) {
        timingsCache.set(surahNumber, null);
      }
      return null;
    }
    // Keep a copy for offline use even when the user never tapped download.
    try {
      await putCachedTimings(surahNumber, res.clone());
    } catch {
      // ignore storage failures
    }
    const data = (await res.json()) as SurahTimings;
    timingsCache.set(surahNumber, data);
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return null;
  }
};

/**
 * Binary-search the active verse and word index at `timeSeconds`.
 */
export const findActiveAudioPosition = (
  timings: SurahTimings | null,
  timeSeconds: number,
): ActiveAudioPosition | null => {
  if (!timings || timings.verses.length === 0 || !Number.isFinite(timeSeconds) || timeSeconds < 0) {
    return null;
  }

  const verses = timings.verses;
  let lo = 0;
  let hi = verses.length - 1;
  let verseMatch = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = verses[mid];
    if (timeSeconds < v.s) {
      hi = mid - 1;
    } else if (timeSeconds > v.e) {
      lo = mid + 1;
    } else {
      verseMatch = mid;
      break;
    }
  }

  // Between verses (pause): keep the highlight on the nearest word instead of
  // clearing it, so it doesn't flicker off once per verse.
  if (verseMatch === -1) {
    const prev = verses[lo - 1];
    const next = verses[lo];
    const prevPos = prev
      ? { verse: prev.v, wordIndex: prev.w.length ? prev.w[prev.w.length - 1].i : null }
      : null;
    const nextPos = next
      ? { verse: next.v, wordIndex: next.w.length ? next.w[0].i : null }
      : null;
    if (prevPos && nextPos) {
      return timeSeconds - prev.e <= next.s - timeSeconds ? prevPos : nextPos;
    }
    return prevPos;
  }

  const activeVerse = verses[verseMatch];
  const words = activeVerse.w;
  if (!words || words.length === 0) {
    return { verse: activeVerse.v, wordIndex: null };
  }

  let wLo = 0;
  let wHi = words.length - 1;
  let wordIndex: number | null = null;

  while (wLo <= wHi) {
    const wMid = (wLo + wHi) >> 1;
    const w = words[wMid];
    if (timeSeconds < w.s) {
      wHi = wMid - 1;
    } else if (timeSeconds > w.e) {
      wLo = wMid + 1;
    } else {
      wordIndex = w.i;
      break;
    }
  }

  // Between words inside a verse: highlight the word just recited.
  if (wordIndex === null) {
    const prevWord = [...words].reverse().find((w) => timeSeconds >= w.e);
    wordIndex = prevWord ? prevWord.i : words[0].i;
  }

  return { verse: activeVerse.v, wordIndex };
};

export const formatAudioTime = (totalSeconds: number): string => {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const seconds = Math.floor(totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
};
