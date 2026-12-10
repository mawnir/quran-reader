export interface Verse {
  chapter: number;
  verse: number;
  text: string;
}

export interface QuranEdition {
  quran: Verse[];
}

export interface VerseInfo {
  verse: number;
  line: number;
  juz: number;
  manzil: number;
  page: number;
  ruku: number;
  maqra: number;
  sajda: boolean;
}

export interface ChapterInfo {
  chapter: number;
  name: string;
  englishname: string;
  arabicname: string;
  revelation: string;
  verses?: VerseInfo[];
}

export interface QuranInfo {
  chapters: ChapterInfo[];
}

export interface SurahAudio {
  id: number;
  name: string;
  aya: number;
  arabic: string;
  audio: string;
}

export interface WordTiming {
  /** 0-based word index within the verse */
  i: number;
  /** Start time in seconds */
  s: number;
  /** End time in seconds */
  e: number;
}

export interface VerseTiming {
  /** 1-based verse number */
  v: number;
  /** Start time in seconds */
  s: number;
  /** End time in seconds */
  e: number;
  /** Word-level timings */
  w: WordTiming[];
}

export interface SurahTimings {
  surah: number;
  verses: VerseTiming[];
}

export interface ActiveAudioPosition {
  verse: number;
  wordIndex: number | null;
}
