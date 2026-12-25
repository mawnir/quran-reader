import type { SurahAudio } from './types';

// Offline surah storage (MP3 + timings JSON), kept separate from the
// service worker's precache so app updates never evict downloads.
//
// Preferred backend is Cache Storage, but it only exists in secure
// contexts — on a phone opened over a LAN IP (http://192.168.x.x) neither
// Cache Storage nor service workers are available, which used to leave the
// download button dead. IndexedDB works there, so it is the fallback.
export const OFFLINE_CACHE_NAME = 'surah-offline-v1';
const IDB_DB_NAME = 'surah-offline-idb';
const IDB_STORE = 'files';

export const timingsUrl = (surahNumber: number): string =>
  `/timings/${String(surahNumber).padStart(3, '0')}.json`;

const cacheStorage = (): CacheStorage | undefined =>
  typeof window !== 'undefined' && 'caches' in window ? window.caches : undefined;

const isIdbSupported = (): boolean =>
  typeof window !== 'undefined' && 'indexedDB' in window;

export const isOfflineDownloadSupported = (): boolean =>
  Boolean(cacheStorage()) || isIdbSupported();

/** @deprecated kept for compatibility; downloads now also work via IndexedDB. */
export const isOfflineCacheSupported = (): boolean => Boolean(cacheStorage());

// --- IndexedDB fallback (minimal promise wrapper, no dependency) ---

let dbPromise: Promise<IDBDatabase> | null = null;

const openDb = (): Promise<IDBDatabase> => {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = window.indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
};

const idbRequest = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = run(db.transaction(IDB_STORE, mode).objectStore(IDB_STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );

const idbGet = async (key: string): Promise<Blob | null> =>
  isIdbSupported() ? ((await idbRequest<Blob | undefined>('readonly', (s) => s.get(key))) ?? null) : null;

const idbPut = (key: string, blob: Blob): Promise<void> =>
  idbRequest('readwrite', (s) => s.put(blob, key)).then(() => undefined);

const idbDelete = (key: string): Promise<void> =>
  idbRequest('readwrite', (s) => s.delete(key)).then(() => undefined);

// --- Unified blob store over Cache Storage / IndexedDB ---

const storeGet = async (request: string): Promise<Blob | null> => {
  const cs = cacheStorage();
  if (cs) {
    try {
      const cache = await cs.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(request, { ignoreSearch: true });
      if (match) return await match.blob();
    } catch {
      // fall through to IndexedDB
    }
  }
  try {
    return await idbGet(request);
  } catch {
    return null;
  }
};

const storePut = async (request: string, blob: Blob): Promise<void> => {
  const cs = cacheStorage();
  if (cs) {
    const cache = await cs.open(OFFLINE_CACHE_NAME);
    await cache.put(
      request,
      new Response(blob, {
        headers: {
          'Content-Type': blob.type || 'application/octet-stream',
          'Content-Length': String(blob.size),
        },
      }),
    );
    return;
  }
  await idbPut(request, blob);
};

const storeDelete = async (request: string): Promise<void> => {
  const cs = cacheStorage();
  if (cs) {
    try {
      const cache = await cs.open(OFFLINE_CACHE_NAME);
      await cache.delete(request, { ignoreSearch: true });
    } catch {
      // ignore
    }
  }
  if (isIdbSupported()) {
    try {
      await idbDelete(request);
    } catch {
      // ignore
    }
  }
};

// --- Public API ---

export interface OfflineSurahInfo {
  downloaded: boolean;
  /** Size of the downloaded MP3 in bytes. */
  bytes: number;
}

export const getOfflineSurahInfo = async (track: SurahAudio): Promise<OfflineSurahInfo> => {
  const blob = await storeGet(track.audio).catch(() => null);
  return blob ? { downloaded: true, bytes: blob.size } : { downloaded: false, bytes: 0 };
};

/**
 * Resolve a playable URL for a downloaded surah: an object URL over the
 * stored blob. Playing from a blob (rather than the remote URL) makes the
 * <audio> element fully offline and seekable without range requests.
 * Returns null when the surah is not downloaded. Caller owns the URL and
 * must revoke it.
 */
export const getCachedAudioObjectUrl = async (track: SurahAudio): Promise<string | null> => {
  const blob = await storeGet(track.audio).catch(() => null);
  return blob && blob.size > 0 ? URL.createObjectURL(blob) : null;
};

export const deleteOfflineSurah = async (track: SurahAudio): Promise<void> => {
  await storeDelete(track.audio);
  await storeDelete(timingsUrl(track.id));
};

/**
 * Download a surah's MP3 plus its timings JSON when one exists.
 *
 * The body is read chunk-by-chunk (progress reported along the way) into a
 * single Blob which is then stored. Spooling through a Blob — instead of
 * `cache.put(url, new Response(stream))` — is deliberate: several mobile
 * browsers reject or hang on streamed Response bodies in Cache Storage,
 * and nothing is stored until the download completes, so a cancelled or
 * dropped download never leaves a partial file behind.
 */
export const downloadSurahOffline = async (
  track: SurahAudio,
  onProgress: (receivedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<void> => {
  if (!isOfflineDownloadSupported()) {
    throw new Error('Offline storage is not available in this browser');
  }
  // Ask the browser not to evict this origin's storage under pressure.
  try {
    await navigator.storage?.persist?.();
  } catch {
    // ignore
  }

  const res = await fetch(track.audio, { signal });
  if (!res.ok) throw new Error(`Audio download failed (${res.status})`);

  const contentType = res.headers.get('content-type') ?? 'audio/mpeg';
  let blob: Blob;
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const total = Number(res.headers.get('content-length')) || 0;
    const chunks: Blob[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      onProgress(received, total);
      chunks.push(new Blob([value], { type: contentType }));
    }
    blob = new Blob(chunks, { type: contentType });
  } else {
    blob = await res.blob();
    onProgress(blob.size, blob.size);
  }
  if (blob.type !== contentType) {
    blob = blob.slice(0, blob.size, contentType);
  }
  await storePut(track.audio, blob);

  // Timings are best-effort: only some surahs have a timing file, and word
  // highlighting is a nice-to-have next to the audio itself.
  try {
    const timingsRes = await fetch(timingsUrl(track.id), { signal });
    if (timingsRes.ok) {
      await storePut(timingsUrl(track.id), await timingsRes.blob());
    }
  } catch {
    // Offline mid-download or aborted after the MP3 finished: keep the MP3.
  }
};

/** Look up cached timings without touching the network (for offline playback). */
export const getCachedSurahTimings = async <T>(surahNumber: number): Promise<T | null> => {
  const blob = await storeGet(timingsUrl(surahNumber)).catch(() => null);
  if (!blob) return null;
  try {
    return JSON.parse(await blob.text()) as T;
  } catch {
    return null;
  }
};

/** Cache a timings response fetched from the network (best-effort). */
export const putCachedTimings = async (surahNumber: number, res: Response): Promise<void> => {
  if (!isOfflineDownloadSupported()) return;
  await storePut(timingsUrl(surahNumber), await res.blob());
};

/** "118.2 MB" style label for a downloaded surah's size (Arabic UI, Latin digits). */
export const formatDownloadSize = (bytes: number): string => {
  if (!bytes) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
