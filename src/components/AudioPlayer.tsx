import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CircleAlert,
  Download,
  LoaderCircle,
  LocateFixed,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import { findActiveAudioPosition, formatAudioTime, getSurahAudio } from '../utils/audioUtils';
import {
  deleteOfflineSurah,
  downloadSurahOffline,
  formatDownloadSize,
  getCachedAudioObjectUrl,
  getOfflineSurahInfo,
  isOfflineDownloadSupported,
} from '../utils/offlineAudio';

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 1.75, 2] as const;

export const AudioPlayer: React.FC = () => {
  const {
    surahNumber,
    playing,
    setPlaying,
    timings,
    setActivePosition,
    autoFollow,
    setAutoFollow,
    registerSeekHandler,
  } = useAudioPlayer();
  const audioRef = useRef<HTMLAudioElement>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [error, setError] = useState(false);
  // Offline playback: src is the remote URL unless a downloaded copy exists,
  // in which case it is a blob object URL over the cached MP3.
  const [playbackSrc, setPlaybackSrc] = useState<string | undefined>(undefined);
  const [downloaded, setDownloaded] = useState(false);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [downloadErrorMsg, setDownloadErrorMsg] = useState<string | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  // Position/playback to restore after swapping to a freshly downloaded
  // blob source mid-listen (consumed by onLoadedMetadata).
  const restoreRef = useRef<{ time: number; play: boolean } | null>(null);

  const track = useMemo(() => getSurahAudio(surahNumber), [surahNumber]);

  const syncPositionAt = useCallback(
    (timeSeconds: number) => {
      setActivePosition(findActiveAudioPosition(timings, timeSeconds));
    },
    [timings, setActivePosition],
  );

  // Register seek handler so reader components can jump to any verse timestamp.
  useEffect(() => {
    registerSeekHandler((timeSeconds: number, autoPlay = false) => {
      const audio = audioRef.current;
      if (!audio) return;
      const clamped = Math.max(0, Number.isFinite(audio.duration) ? Math.min(timeSeconds, audio.duration) : timeSeconds);
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      syncPositionAt(clamped);
      if (autoPlay && audio.paused) {
        setError(false);
        audio.play().catch(() => {
          setError(true);
          setLoading(false);
        });
      }
    });
    return () => registerSeekHandler(null);
  }, [registerSeekHandler, syncPositionAt]);

  // 60fps active word/verse tracking while playing; setActivePosition deduplicates
  // unchanged positions so React only re-renders when the active word changes.
  useEffect(() => {
    if (!playing || !timings) return;

    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        syncPositionAt(audio.currentTime);
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, timings, syncPositionAt]);

  // Resolve the playback source for a surah: prefer a downloaded offline
  // copy (blob URL), fall back to the remote MP3. Runs on surah change,
  // when playback is already stopped, so the swap never interrupts audio.
  useEffect(() => {
    let cancelled = false;
    downloadAbortRef.current?.abort();
    downloadAbortRef.current = null;
    restoreRef.current = null;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setDownloaded(false);
    setDownloadedBytes(0);
    setDownloading(false);
    setDownloadPct(null);
    setDownloadFailed(false);
    setDownloadErrorMsg(null);
    setPlaybackSrc(track?.audio);

    if (track) {
      getOfflineSurahInfo(track).then((info) => {
        if (cancelled || !info.downloaded) return;
        setDownloaded(true);
        setDownloadedBytes(info.bytes);
      });
      getCachedAudioObjectUrl(track).then((url) => {
        if (!url) return;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrlRef.current = url;
        setPlaybackSrc(url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [track?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A source change (new surah, or a swap to the downloaded blob copy):
  // stop playback and reload so the element picks up the new src. A
  // download completing mid-listen records its position in restoreRef,
  // which onLoadedMetadata resumes from.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playbackSrc) return;

    audio.pause();
    setPlaying(false);
    if (!restoreRef.current) {
      setCurrentTime(0);
      setDuration(0);
      setActivePosition(null);
    }
    setError(false);
    setLoading(true);
    audio.load();
  }, [playbackSrc, setPlaying, setActivePosition]);

  // A removed-from-DOM media element can keep playing in some browsers, so
  // pause explicitly on unmount instead of relying on removal to stop it.
  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
      audioRef.current?.pause();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  // Playback rate survives track changes on the same <audio> element, but
  // reapply it after a reload so a fresh media source always honours the choice.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = speed;
  }, [speed, track?.id]);

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        setError(false);
        await audio.play();
      } catch {
        setError(true);
        setLoading(false);
      }
    } else {
      audio.pause();
    }
  };

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const nextTime = Number(event.target.value);
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
    syncPositionAt(nextTime);
  };

  const handleRetry = () => {
    const audio = audioRef.current;
    if (!audio) return;
    setError(false);
    setLoading(true);
    audio.load();
  };

  const toggleMute = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !audio.muted;
    setMuted(audio.muted);
  };

  const cycleSpeed = () => {
    const index = SPEED_OPTIONS.indexOf(speed);
    setSpeed(SPEED_OPTIONS[(index + 1) % SPEED_OPTIONS.length]);
  };

  // Download button: starts an offline download, cancels it while running,
  // or deletes the downloaded copy once present.
  const handleDownloadToggle = async () => {
    if (!track) return;
    if (downloading) {
      downloadAbortRef.current?.abort();
      return;
    }
    if (downloaded) {
      try {
        await deleteOfflineSurah(track);
      } catch {
        // ignore: the toggle below simply follows the cache state check
      }
      setDownloaded(false);
      setDownloadedBytes(0);
      setDownloadFailed(false);
      setDownloadErrorMsg(null);
      return;
    }

    if (!isOfflineDownloadSupported()) {
      setDownloadErrorMsg('التنزيل دون اتصال غير متاح في هذا المتصفح أو الاتصال');
      setDownloadFailed(true);
      return;
    }

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadFailed(false);
    setDownloadErrorMsg(null);
    setDownloading(true);
    setDownloadPct(null);
    try {
      await downloadSurahOffline(
        track,
        (received, total) => setDownloadPct(total > 0 ? Math.round((received / total) * 100) : null),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const info = await getOfflineSurahInfo(track);
      setDownloaded(info.downloaded);
      setDownloadedBytes(info.bytes);
      // Switch playback to the local copy so it works offline right away,
      // resuming from the current position if a download finished mid-listen.
      const url = await getCachedAudioObjectUrl(track);
      if (url && downloadAbortRef.current !== controller) URL.revokeObjectURL(url);
      if (url && downloadAbortRef.current === controller) {
        const audio = audioRef.current;
        if (audio) {
          restoreRef.current = { time: audio.currentTime, play: !audio.paused };
        }
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = url;
        setPlaybackSrc(url);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error('[offline-audio] download failed', err);
        const name = err instanceof DOMException ? err.name : '';
        setDownloadErrorMsg(
          name === 'QuotaExceededError' || /quota/i.test(err instanceof Error ? err.message : '')
            ? 'مساحة تخزين الجهاز ممتلئة — تعذّر حفظ التلاوة'
            : null,
        );
        setDownloadFailed(true);
      }
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
        setDownloading(false);
        setDownloadPct(null);
      }
    }
  };

  return (
    <>
      {/* The <audio> stays mounted even with no track: unmounting it while it
          plays can leave a detached element sounding next to the new one. */}
      <audio
        ref={audioRef}
        src={playbackSrc}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          const value = audio.duration;
          setDuration(Number.isFinite(value) ? value : 0);
          setLoading(false);
          const restore = restoreRef.current;
          if (restore) {
            restoreRef.current = null;
            const time = Number.isFinite(value) ? Math.min(restore.time, value) : restore.time;
            audio.currentTime = time;
            setCurrentTime(time);
            syncPositionAt(time);
            if (restore.play) {
              audio.play().catch(() => {
                setError(true);
                setLoading(false);
              });
            }
          }
        }}
        onCanPlay={() => setLoading(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
          setActivePosition(null);
        }}
        onError={() => {
          setLoading(false);
          setPlaying(false);
          setError(true);
        }}
      />

      {track && (
        <aside
          dir="rtl"
          aria-label="مشغل التلاوة"
          className="audio-player-bar fixed inset-x-0 bottom-0 z-40 backdrop-blur-md shadow-[0_-4px_24px_rgba(15,23,42,0.06)]"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-2.5">
        {/* Mobile: title + play on row 1, the secondary toolbar wraps full-width
            below it, then the scrubber. Desktop (sm+): all on one row. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-hafs-uthmanic text-base sm:text-lg text-text-heading truncate">
                سورة {track.arabic}
              </span>
              <span className="hidden sm:inline-block text-[10px] font-medium text-accent bg-accent/10 border border-accent/20 px-1.5 py-0.5 rounded-md">
                تلقائي
              </span>
            </div>
            <p className="text-[11px] text-text-muted truncate">
              {error ? (
                <button onClick={handleRetry} className="inline-flex items-center gap-1 text-red-500 hover:underline">
                  <CircleAlert className="w-3 h-3" />
                  تعذر تحميل التلاوة — اضغط لإعادة المحاولة
                </button>
              ) : downloadFailed ? (
                <button onClick={handleDownloadToggle} className="inline-flex items-center gap-1 text-red-500 hover:underline">
                  <CircleAlert className="w-3 h-3" />
                  {downloadErrorMsg ?? 'تعذّر التنزيل دون اتصال — اضغط للمحاولة مجدداً'}
                </button>
              ) : downloading ? (
                downloadPct !== null
                  ? `جارٍ تنزيل التلاوة دون اتصال... ${new Intl.NumberFormat('ar-EG').format(downloadPct)}٪`
                  : 'جارٍ تنزيل التلاوة دون اتصال...'
              ) : loading ? (
                'جارٍ تحميل التلاوة...'
              ) : downloaded ? (
                `${track.name} · ${new Intl.NumberFormat('ar-EG').format(track.aya)} آيات · محمّلة دون اتصال${downloadedBytes ? ` (${formatDownloadSize(downloadedBytes)})` : ''}`
              ) : (
                `${track.name} · ${new Intl.NumberFormat('ar-EG').format(track.aya)} آيات`
              )}
            </p>
          </div>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل التلاوة'}
              title={playing ? 'إيقاف مؤقت' : 'تشغيل التلاوة'}
              className="audio-icon-btn w-11 h-11 shrink-0 rounded-full bg-accent text-white shadow-sm shadow-accent/30 hover:bg-accent/90 active:scale-95 transition-all"
            >
              {loading && !error ? (
                <LoaderCircle className="w-5 h-5 animate-spin" />
              ) : playing ? (
                <Pause className="w-5 h-5" fill="currentColor" />
              ) : (
                <Play className="w-5 h-5 translate-x-px" fill="currentColor" />
              )}
            </button>

          {/* Secondary controls: full-width equal segments on mobile
              (order-3 wraps them below title+play), inline on desktop. */}
          <div dir="ltr" className="order-3 flex w-full items-center gap-1.5 sm:order-none sm:w-auto sm:gap-1">
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`سرعة التشغيل ${speed}× — اضغط لتغييرها`}
              title="سرعة التشغيل"
              className="audio-icon-btn min-w-11 flex-1 rounded-lg border border-border-subtle bg-bg-base px-1 text-xs font-medium tabular-nums text-accent hover:border-accent/40 hover:bg-accent/10 transition-colors sm:flex-none"
            >
              {speed}×
            </button>

            <button
              type="button"
              onClick={() => setAutoFollow(!autoFollow)}
              aria-pressed={autoFollow}
              aria-label={autoFollow ? 'إيقاف المتابعة التلقائية' : 'تفعيل المتابعة التلقائية'}
              title={autoFollow ? 'المتابعة التلقائية مفعّلة' : 'تفعيل المتابعة التلقائية'}
              className={`audio-icon-btn flex-1 rounded-lg border px-2 transition-colors sm:flex-none ${
                autoFollow
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-base text-text-muted hover:border-accent/40 hover:text-accent'
              }`}
            >
              <LocateFixed className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleDownloadToggle}
              aria-pressed={downloaded}
              aria-label={
                downloading
                  ? 'إلغاء تنزيل التلاوة دون اتصال'
                  : downloaded
                    ? 'حذف التلاوة المحمّلة دون اتصال'
                    : 'تنزيل التلاوة للاستماع دون اتصال'
              }
              title={
                downloading
                  ? `جارٍ التنزيل${downloadPct !== null ? ` ${downloadPct}٪` : ''} — اضغط للإلغاء`
                  : downloaded
                    ? 'محمّلة دون اتصال — اضغط للحذف'
                    : 'تنزيل التلاوة للاستماع دون اتصال'
              }
              className={`audio-icon-btn flex-1 rounded-lg border px-2 transition-colors sm:flex-none ${
                downloaded && !downloading
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-base text-text-muted hover:border-accent/40 hover:text-accent'
              }`}
            >
              {downloading ? (
                downloadPct !== null ? (
                  <span dir="ltr" className="text-[11px] font-medium tabular-nums">
                    {downloadPct}%
                  </span>
                ) : (
                  <LoaderCircle className="w-4 h-4 animate-spin" />
                )
              ) : downloaded ? (
                <Check className="w-4 h-4" />
              ) : (
                <Download className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={muted}
              aria-label={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
              title={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
              className={`audio-icon-btn flex-1 rounded-lg border px-2 transition-colors sm:flex-none ${
                muted
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-base text-text-muted hover:border-accent/40 hover:text-accent'
              }`}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div dir="ltr" className="mt-1 flex items-center gap-2 sm:mt-1.5 sm:gap-3">
          <span className="w-9 text-right text-[10px] tabular-nums text-text-muted">
            {formatAudioTime(currentTime)}
          </span>
          <input
            type="range"
            className="player-range flex-1"
            min={0}
            max={duration || 0}
            step={0.1}
            value={Math.min(currentTime, duration || 0)}
            onChange={handleSeek}
            disabled={!duration || error}
            aria-label="موضع التلاوة"
            style={{ '--progress': `${progress}%` } as React.CSSProperties}
          />
          <span className="w-9 text-left text-[10px] tabular-nums text-text-muted">
            {formatAudioTime(duration)}
          </span>
          </div>
          </div>
        </aside>
      )}
    </>
  );
};
