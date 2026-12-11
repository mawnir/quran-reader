import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleAlert,
  LoaderCircle,
  LocateFixed,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import { findActiveAudioPosition, formatAudioTime, getSurahAudio } from '../utils/audioUtils';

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

  // A surah change is detected from the reading context: stop the old track,
  // clear its progress and let React swap the <audio src> before reloading.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.pause();
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setActivePosition(null);
    setError(false);
    setLoading(true);
    audio.load();
  }, [track?.id, setPlaying, setActivePosition]);

  // A removed-from-DOM media element can keep playing in some browsers, so
  // pause explicitly on unmount instead of relying on removal to stop it.
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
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

  return (
    <>
      {/* The <audio> stays mounted even with no track: unmounting it while it
          plays can leave a detached element sounding next to the new one. */}
      <audio
        ref={audioRef}
        src={track?.audio}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          setDuration(Number.isFinite(value) ? value : 0);
          setLoading(false);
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
        <div className="flex items-center gap-3">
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
              ) : loading ? (
                'جارٍ تحميل التلاوة...'
              ) : (
                `${track.name} · ${new Intl.NumberFormat('ar-EG').format(track.aya)} آيات`
              )}
            </p>
          </div>

          <div dir="ltr" className="flex items-center gap-1">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل التلاوة'}
              title={playing ? 'إيقاف مؤقت' : 'تشغيل التلاوة'}
              className="audio-icon-btn w-11 h-11 rounded-full bg-accent text-white shadow-sm shadow-accent/30 hover:bg-accent/90 active:scale-95 transition-all"
            >
              {loading && !error ? (
                <LoaderCircle className="w-5 h-5 animate-spin" />
              ) : playing ? (
                <Pause className="w-5 h-5" fill="currentColor" />
              ) : (
                <Play className="w-5 h-5 translate-x-px" fill="currentColor" />
              )}
            </button>

            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`سرعة التشغيل ${speed}× — اضغط لتغييرها`}
              title="سرعة التشغيل"
              className="audio-icon-btn min-w-11 rounded-lg border border-border-subtle bg-bg-base px-1 text-xs font-medium tabular-nums text-accent hover:border-accent/40 hover:bg-accent/10 transition-colors"
            >
              {speed}×
            </button>

            <button
              type="button"
              onClick={() => setAutoFollow(!autoFollow)}
              aria-pressed={autoFollow}
              aria-label={autoFollow ? 'إيقاف المتابعة التلقائية' : 'تفعيل المتابعة التلقائية'}
              title={autoFollow ? 'المتابعة التلقائية مفعّلة' : 'تفعيل المتابعة التلقائية'}
              className={`audio-icon-btn rounded-lg border px-2 transition-colors ${
                autoFollow
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-base text-text-muted hover:border-accent/40 hover:text-accent'
              }`}
            >
              <LocateFixed className="w-4 h-4" />
            </button>

          </div>
        </div>

        <div dir="ltr" className="mt-1.5 flex items-center gap-2 sm:gap-3">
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
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
            title={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
            className="audio-icon-btn rounded-full text-text-muted hover:text-accent hover:bg-accent/10 transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          </div>
          </div>
        </aside>
      )}
    </>
  );
};
