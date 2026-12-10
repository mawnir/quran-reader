import React, { createContext, useContext, useMemo, useState } from 'react';

interface AudioPlayerContextValue {
  /** The surah being read. The player derives its track from this value. */
  surahNumber: number | null;
  setSurahNumber: (surahNumber: number | null) => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);

export const AudioPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [surahNumber, setSurahNumber] = useState<number | null>(null);
  const value = useMemo(() => ({ surahNumber, setSurahNumber }), [surahNumber]);
  return <AudioPlayerContext.Provider value={value}>{children}</AudioPlayerContext.Provider>;
};

export const useAudioPlayer = (): AudioPlayerContextValue => {
  const context = useContext(AudioPlayerContext);
  if (!context) throw new Error('useAudioPlayer must be used inside AudioPlayerProvider');
  return context;
};
