import { useEffect, RefObject } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import { Verse } from './types';

interface UseAudioFollowOptions {
  surahSlug: string;
  activeSurahPages: Verse[][];
  safePageIndex: number;
  versesContainerRef: RefObject<HTMLElement | null>;
}

/**
 * Automatically follows audio playback in the Quran reader:
 * - Turns to the page containing the active verse when recitation crosses a page boundary.
 * - Smoothly scrolls the active verse into the comfortable viewport band.
 */
export function useAudioFollow({
  surahSlug,
  activeSurahPages,
  safePageIndex,
  versesContainerRef,
}: UseAudioFollowOptions): void {
  const navigate = useNavigate();
  const { playing, activePosition, autoFollow } = useAudioPlayer();

  const activeVerse = activePosition?.verse ?? null;

  // Auto-page-turn when the recited verse belongs to another page
  useEffect(() => {
    if (!autoFollow || !playing || activeVerse == null || !activeSurahPages.length) {
      return;
    }

    const targetPageIndex = activeSurahPages.findIndex((pageVerses) =>
      pageVerses.some((v) => v.verse === activeVerse),
    );

    if (targetPageIndex !== -1 && targetPageIndex !== safePageIndex) {
      navigate({
        to: '/$surah/$page',
        params: { surah: surahSlug, page: String(targetPageIndex + 1) },
        replace: true,
      });
    }
  }, [autoFollow, playing, activeVerse, activeSurahPages, safePageIndex, surahSlug, navigate]);

  // Auto-scroll to keep the active verse comfortably visible above the sticky player
  useEffect(() => {
    if (!autoFollow || !playing || activeVerse == null) return;
    const container = versesContainerRef.current;
    if (!container) return;

    const targetEl = container.querySelector<HTMLElement>(`[data-verse="${activeVerse}"]`);
    if (!targetEl) return;

    const rect = targetEl.getBoundingClientRect();
    const topBound = 88;
    const bottomBound = window.innerHeight - 150;

    if (rect.top < topBound || rect.bottom > bottomBound) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [autoFollow, playing, activeVerse, safePageIndex, versesContainerRef]);
}
