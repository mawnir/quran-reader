import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { fetchSurahTimings } from '../utils/audioUtils';
import { ActiveAudioPosition, SurahTimings } from '../utils/types';

const AUTO_FOLLOW_STORAGE_KEY = 'quran_audio_auto_follow';

function readInitialAutoFollow(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_FOLLOW_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

interface AudioPlayerContextValue {
  /** The surah being read. The player derives its track from this value. */
  surahNumber: number | null;
  setSurahNumber: (surahNumber: number | null) => void;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  timings: SurahTimings | null;
  activePosition: ActiveAudioPosition | null;
  setActivePosition: (pos: ActiveAudioPosition | null) => void;
  autoFollow: boolean;
  setAutoFollow: (enabled: boolean) => void;
  seekTo: (timeSeconds: number, autoPlay?: boolean) => void;
  seekToVerse: (verseNumber: number, autoPlay?: boolean) => void;
  registerSeekHandler: (handler: ((timeSeconds: number, autoPlay?: boolean) => void) | null) => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);

export const AudioPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [surahNumber, setSurahNumberState] = useState<number | null>(null);

  const setSurahNumber = useCallback((next: number | null) => {
    setSurahNumberState((prev) => (prev === next ? prev : next));
  }, []);

  const [playing, setPlaying] = useState(false);
  const [timings, setTimings] = useState<SurahTimings | null>(null);
  const [activePosition, setActivePositionState] = useState<ActiveAudioPosition | null>(null);
  const [autoFollow, setAutoFollowState] = useState<boolean>(readInitialAutoFollow);

  const seekHandlerRef = useRef<((timeSeconds: number, autoPlay?: boolean) => void) | null>(null);

  useEffect(() => {
    setActivePositionState(null);
    if (surahNumber == null) {
      setTimings(null);
      return;
    }

    const controller = new AbortController();
    fetchSurahTimings(surahNumber, controller.signal).then((data) => {
      if (!controller.signal.aborted) {
        setTimings(data);
      }
    });

    return () => controller.abort();
  }, [surahNumber]);

  const setActivePosition = useCallback((next: ActiveAudioPosition | null) => {
    setActivePositionState((prev) => {
      if (prev === next) return prev;
      if (prev && next && prev.verse === next.verse && prev.wordIndex === next.wordIndex) {
        return prev;
      }
      return next;
    });
  }, []);

  const setAutoFollow = useCallback((enabled: boolean) => {
    setAutoFollowState(enabled);
    try {
      window.localStorage.setItem(AUTO_FOLLOW_STORAGE_KEY, String(enabled));
    } catch {
      // ignore storage errors
    }
  }, []);

  const registerSeekHandler = useCallback(
    (handler: ((timeSeconds: number, autoPlay?: boolean) => void) | null) => {
      seekHandlerRef.current = handler;
    },
    [],
  );

  const seekTo = useCallback((timeSeconds: number, autoPlay = false) => {
    seekHandlerRef.current?.(timeSeconds, autoPlay);
  }, []);

  const seekToVerse = useCallback(
    (verseNumber: number, autoPlay = true) => {
      if (!timings) return;
      const target = timings.verses.find((v) => v.v === verseNumber);
      if (!target) return;
      seekHandlerRef.current?.(target.s, autoPlay);
    },
    [timings],
  );

  const value = useMemo(
    () => ({
      surahNumber,
      setSurahNumber,
      playing,
      setPlaying,
      timings,
      activePosition,
      setActivePosition,
      autoFollow,
      setAutoFollow,
      seekTo,
      seekToVerse,
      registerSeekHandler,
    }),
    [
      surahNumber,
      setSurahNumber,
      playing,
      timings,
      activePosition,
      setActivePosition,
      autoFollow,
      setAutoFollow,
      seekTo,
      seekToVerse,
      registerSeekHandler,
    ],
  );

  return <AudioPlayerContext.Provider value={value}>{children}</AudioPlayerContext.Provider>;
};

export const useAudioPlayer = (): AudioPlayerContextValue => {
  const context = useContext(AudioPlayerContext);
  if (!context) throw new Error('useAudioPlayer must be used inside AudioPlayerProvider');
  return context;
};
