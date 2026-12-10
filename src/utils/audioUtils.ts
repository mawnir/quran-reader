import audioData from '../data/rayan_moh_aud.json';
import { SurahAudio } from './types';

// Full-surah recitation metadata (one MP3 per surah).
export const surahAudioList = audioData as SurahAudio[];

// Resolve the audio entry for the surah currently being read.
export const getSurahAudio = (surahNumber: number | null): SurahAudio | null => {
  if (surahNumber == null) return null;
  return surahAudioList.find((item) => item.id === surahNumber) ?? null;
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
