import React, { useState, useEffect, useMemo, useRef, useCallback, useLayoutEffect } from 'react';
import { createFileRoute, useNavigate, useParams } from '@tanstack/react-router';
import { motion, AnimatePresence } from 'motion/react';
import { fetchSurahInfo, fetchQuranText } from '../../../services/api';
import { ChapterInfo, Verse } from '../../../utils/types';
import hizbData from '../../../data/hizb_data.json';
import { useTheme } from '../../../utils/useTheme';
import { useAudioPlayer } from '../../../context/AudioPlayerContext';
import { useRegisterSettingsSurahActions } from '../../../context/SettingsSheetContext';
import { useAudioFollow } from '../../../utils/useAudioFollow';
import { findSurahBySlug, getSurahSlug } from '../../../utils/quranUtils';
import { Header } from '../../../components/Header';
import { Pagination } from '../../../components/Pagination';
import { SurahHeader } from '../../../components/SurahHeader';
import { LoadingState, ErrorState } from '../../../components/States';
import { X, Bookmark, Plus, Play, Loader2, AlertCircle } from 'lucide-react';
import { isBookmarked, toggleBookmark } from '../../../utils/bookmarks';
import { explainWord } from '@/src/services/groqService';
import { fetchVerseWordMeanings, findWordMeaning, WordMeaning } from '@/src/services/quranpediaService';

interface HizbEntry {
    hizb: number;
    quarter: number;
    surah: number;
    verse: number;
}

interface WordExplanationState {
    open: boolean;
    word: string | null;
    verseText: string | null;
    loading: boolean;
    error: string | null;
    explanation: string[] | null;
}

const initialWordExplanationState: WordExplanationState = {
    open: false,
    word: null,
    verseText: null,
    loading: false,
    error: null,
    explanation: null,
};

type TafsirTab = 'tafsir' | 'wordByWord';

interface WordItem {
    id: number;
    arabic: string;
    transliteration: string | null;
    translation: string | null;
}

interface TafsirState {
    open: boolean;
    surah: number | null;
    verse: number | null;
    activeTab: TafsirTab;

    tafsirLoading: boolean;
    tafsirError: string | null;
    tafsirText: string | null;

    wordsLoading: boolean;
    wordsError: string | null;
    words: WordItem[] | null;
}

const initialTafsirState: TafsirState = {
    open: false,
    surah: null,
    verse: null,
    activeTab: 'wordByWord',
    tafsirLoading: false,
    tafsirError: null,
    tafsirText: null,
    wordsLoading: false,
    wordsError: null,
    words: null,
};

interface WordPopoverState {
    open: boolean;
    word: string | null;
    meaning: string | null;
    loading: boolean;
    error: string | null;
    targetRect: { x: number; top: number; bottom: number } | null;
    surah: number | null;
    verse: number | null;
}

const initialWordPopoverState: WordPopoverState = {
    open: false,
    word: null,
    meaning: null,
    loading: false,
    error: null,
    targetRect: null,
    surah: null,
    verse: null,
};

interface PopoverPos {
    left: number;
    top: number;
    isBelow: boolean;
    arrowLeft: number | null;
    computed: boolean;
}

const initialPopoverPos: PopoverPos = {
    left: 0,
    top: 0,
    isBelow: false,
    arrowLeft: null,
    computed: false,
};

export const Route = createFileRoute('/$surah/$page/')({
    component: SurahPageRouteComponent,
})

function SurahPageRouteComponent() {
    const navigate = useNavigate();
    const params = useParams({ from: '/$surah/$page/' });
    const { surah, page } = params;

    const { theme, toggleTheme } = useTheme();
    const { setSurahNumber, activePosition, timings, seekToVerse } = useAudioPlayer();
    const versesContainerRef = useRef<HTMLDivElement>(null);

    const [chapters, setChapters] = useState<ChapterInfo[]>([]);
    const [verses, setVerses] = useState<Verse[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [selectedSurah, setSelectedSurah] = useState<number | null>(null);
    const [bookmarked, setBookmarked] = useState(false);
    const [wordExplanation, setWordExplanation] = useState<WordExplanationState>(initialWordExplanationState);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressFired = useRef(false);

    const [tafsir, setTafsir] = useState<TafsirState>(initialTafsirState);

    const [wordPopover, setWordPopover] = useState<WordPopoverState>(initialWordPopoverState);
    const [popoverPos, setPopoverPos] = useState<PopoverPos>(initialPopoverPos);
    const popoverRef = useRef<HTMLDivElement>(null);
    const mainBoxRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const verseWordsCache = useRef<Map<string, WordItem[]>>(new Map());
    const verseMeaningsCache = useRef<Map<string, WordMeaning[]>>(new Map());

    const pageIndex = Math.max(0, parseInt(page || '1', 10) - 1);

    useEffect(() => {
        async function loadData() {
            try {
                setLoading(true);
                const [infoData, quranData] = await Promise.all([
                    fetchSurahInfo(),
                    fetchQuranText(),
                ]);
                setChapters(infoData.chapters);
                setVerses(quranData.quran);
            } catch (err) {
                setError('تعذر تحميل بيانات المصحف الشريف. يرجى التحقق من الاتصال.');
                console.error(err);
            } finally {
                setLoading(false);
            }
        }
        loadData();
    }, []);

    useEffect(() => {
        if (chapters.length === 0) return;

        const matched = findSurahBySlug(surah || '', chapters);
        if (matched) {
            setSelectedSurah(matched.chapter);
        } else {
            setSelectedSurah(null);
        }
    }, [chapters, surah]);

    // Keep the player in sync with the surah being read. The player itself is
    // mounted in the root layout, so turning pages never interrupts playback.
    // No unmount cleanup, and ignore initial null while data loads
    // (see $surah/index.tsx): non-reader routes clear it on mount.
    useEffect(() => {
        if (selectedSurah != null) setSurahNumber(selectedSurah);
    }, [selectedSurah, setSurahNumber]);

    const activeSurahVerses = useMemo(() => {
        if (!selectedSurah) return [];
        return verses.filter((v) => v.chapter === selectedSurah);
    }, [selectedSurah, verses]);

    const activeSurahInfo = useMemo(() => {
        if (!selectedSurah) return null;
        return chapters.find((c) => c.chapter === selectedSurah);
    }, [selectedSurah, chapters]);

    const activeSurahPages = useMemo(() => {
        if (!activeSurahVerses.length) return [];

        const pages: Verse[][] = [];
        let currentChunk: Verse[] = [];
        let currentWordCount = 0;

        for (const verse of activeSurahVerses) {
            const verseWordCount = verse.text.trim().split(/\s+/).filter(Boolean).length;
            if (currentChunk.length > 0 && currentWordCount + verseWordCount > 100) {
                pages.push(currentChunk);
                currentChunk = [verse];
                currentWordCount = verseWordCount;
            } else {
                currentChunk.push(verse);
                currentWordCount += verseWordCount;
            }
        }
        if (currentChunk.length > 0) {
            pages.push(currentChunk);
        }
        return pages;
    }, [activeSurahVerses]);

    useEffect(() => {
        if (!tafsir.open || tafsir.surah == null || tafsir.verse == null) return;

        if (
            tafsir.activeTab === 'tafsir' &&
            tafsir.tafsirText === null &&
            !tafsir.tafsirLoading &&
            !tafsir.tafsirError
        ) {
            fetchTafsirText(tafsir.surah, tafsir.verse);
        }

        if (
            tafsir.activeTab === 'wordByWord' &&
            tafsir.words === null &&
            !tafsir.wordsLoading &&
            !tafsir.wordsError
        ) {
            fetchWordByWord(tafsir.surah, tafsir.verse);
        }
    }, [tafsir.open, tafsir.surah, tafsir.verse, tafsir.activeTab, tafsir.tafsirText, tafsir.wordsLoading, tafsir.wordsError, tafsir.tafsirLoading, tafsir.words]);

    const totalPages = activeSurahPages.length;
    const safePageIndex = Math.min(pageIndex, Math.max(0, totalPages - 1));

    useAudioFollow({
        surahSlug: surah || '',
        activeSurahPages,
        safePageIndex,
        versesContainerRef,
    });

    useEffect(() => {
        setBookmarked(isBookmarked(surah || '', safePageIndex + 1));
    }, [surah, safePageIndex]);

    useEffect(() => {
        setWordPopover((prev) => (prev.open ? { ...prev, open: false } : prev));
    }, [surah, safePageIndex]);

    const surahProgressPercent = useMemo(() => {
        if (!totalPages) return 0;
        return Math.round(((safePageIndex + 1) / totalPages) * 100);
    }, [safePageIndex, totalPages]);

    const versesOnCurrentPage = useMemo(() => {
        if (!totalPages) return [];
        return activeSurahPages[safePageIndex] || [];
    }, [activeSurahPages, safePageIndex, totalPages]);

    const currentHizbInfo = useMemo(() => {
        if (!versesOnCurrentPage.length) return { hizb: 1, quarter: 1 };

        const lastVerse = versesOnCurrentPage[versesOnCurrentPage.length - 1];
        let matched = { hizb: 1, quarter: 1 };

        for (const item of (hizbData as HizbEntry[])) {
            if (
                item.surah < lastVerse.chapter ||
                (item.surah === lastVerse.chapter && item.verse <= lastVerse.verse)
            ) {
                matched = { hizb: item.hizb, quarter: item.quarter };
            } else {
                break;
            }
        }

        return matched;
    }, [versesOnCurrentPage]);

    const handleNextPage = () => {
        if (safePageIndex < totalPages - 1) {
            navigate({
                to: '/$surah/$page',
                params: { surah, page: (safePageIndex + 2).toString() },
            });
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };

    const handlePrevPage = () => {
        if (safePageIndex > 0) {
            navigate({
                to: '/$surah/$page',
                params: { surah, page: safePageIndex.toString() },
            });
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };

    const navigateToHome = () => {
        navigate({ to: '/' });
    };

    const fetchTafsirText = async (surahNum: number, verseNum: number) => {
        setTafsir((prev) => ({ ...prev, tafsirLoading: true, tafsirError: null }));
        try {
            const res = await fetch(
                `https://api.alquran.cloud/v1/ayah/${surahNum}:${verseNum}/ar.muyassar`
            );
            if (!res.ok) throw new Error('network');
            const data = await res.json();
            const text = data?.data?.text as string | undefined;
            if (!text) throw new Error('empty');

            setTafsir((prev) => ({ ...prev, tafsirLoading: false, tafsirText: text }));
        } catch (err) {
            console.error(err);
            setTafsir((prev) => ({
                ...prev,
                tafsirLoading: false,
                tafsirError: 'تعذر تحميل التفسير. حاول مرة أخرى.',
            }));
        }
    };

    const getVerseWords = useCallback(async (surahNum: number, verseNum: number): Promise<WordItem[]> => {
        const key = `${surahNum}:${verseNum}`;
        const cached = verseWordsCache.current.get(key);
        if (cached) return cached;

        const res = await fetch(
            `https://api.quran.com/api/v4/verses/by_key/${surahNum}:${verseNum}?words=true&word_fields=text_uthmani,transliteration&word_translation_language=en`
        );
        if (!res.ok) throw new Error('network');
        const data = await res.json();
        const rawWords = data?.verse?.words as any[] | undefined;
        if (!rawWords) throw new Error('empty');

        const words: WordItem[] = rawWords
            .filter((w) => w.char_type_name !== 'end')
            .map((w) => ({
                id: w.id,
                arabic: w.text_uthmani ?? w.text ?? '',
                transliteration: w.transliteration?.text ?? null,
                translation: w.translation?.text ?? null,
            }));

        verseWordsCache.current.set(key, words);
        return words;
    }, []);

    const getVerseMeanings = useCallback(async (surahNum: number, verseNum: number): Promise<WordMeaning[]> => {
        const key = `${surahNum}:${verseNum}`;
        const cached = verseMeaningsCache.current.get(key);
        if (cached) return cached;

        const meanings = await fetchVerseWordMeanings(surahNum, verseNum);
        verseMeaningsCache.current.set(key, meanings);
        return meanings;
    }, []);

    const fetchWordByWord = async (surahNum: number, verseNum: number) => {
        setTafsir((prev) => ({ ...prev, wordsLoading: true, wordsError: null }));
        try {
            const words = await getVerseWords(surahNum, verseNum);
            setTafsir((prev) => ({ ...prev, wordsLoading: false, words }));
        } catch (err) {
            console.error(err);
            setTafsir((prev) => ({
                ...prev,
                wordsLoading: false,
                wordsError: 'Could not load word-by-word translation.',
            }));
        }
    };

    const openTafsir = (surahNum: number, verseNum: number) => {
        setTafsir({
            ...initialTafsirState,
            open: true,
            surah: surahNum,
            verse: verseNum,
        });
    };

    const closeTafsir = () => {
        setTafsir((prev) => ({ ...prev, open: false }));
    };

    const tafsirSurahInfo = useMemo(() => {
        if (tafsir.surah == null) return null;
        if (activeSurahInfo && activeSurahInfo.chapter === tafsir.surah) {
            return activeSurahInfo;
        }
        return chapters.find((c) => c.chapter === tafsir.surah) ?? null;
    }, [tafsir.surah, activeSurahInfo, chapters]);

    const openWordExplanation = async (word: string, verseText: string) => {
        setWordExplanation({
            open: true,
            word,
            verseText,
            loading: true,
            error: null,
            explanation: null,
        });
        try {
            const explanation = await explainWord(word, verseText, surah);
            setWordExplanation((prev) => ({ ...prev, loading: false, explanation }));
        } catch {
            setWordExplanation((prev) => ({
                ...prev,
                loading: false,
                error: 'تعذر تحميل الشرح. حاول مرة أخرى.',
            }));
        }
    };

    const closeWordExplanation = () => {
        setWordExplanation((prev) => ({ ...prev, open: false }));
    };

    const handleWordTouchStart = (word: string, verseText: string) => {
        longPressFired.current = false;
        longPressTimer.current = setTimeout(() => {
            longPressFired.current = true;
            if (navigator.vibrate) navigator.vibrate(10);
            openWordExplanation(word, verseText);
        }, 500);
    };

    const cancelLongPress = () => {
        if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
        }
    };

    const handleWordContextMenu = (
        e: React.MouseEvent,
        word: string,
        verseText: string,
    ) => {
        e.preventDefault();
        openWordExplanation(word, verseText);
    };

    const closeWordPopover = useCallback(() => {
        setWordPopover((prev) => (prev.open ? { ...prev, open: false } : prev));
        setPopoverPos(initialPopoverPos);
    }, []);

    useLayoutEffect(() => {
        if (!wordPopover.open || !wordPopover.targetRect || !popoverRef.current || !mainBoxRef.current) return;

        const target = wordPopover.targetRect;
        const popoverRect = popoverRef.current.getBoundingClientRect();
        const mainBoxRect = mainBoxRef.current.getBoundingClientRect();

        const padding = 8;
        const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
        const viewportHeight = window.visualViewport?.height ?? window.innerHeight;

        const mainWidth = mainBoxRect.width;
        const popoverHeight = popoverRect.height;
        const buttonWidthWithGap = buttonRef.current ? buttonRef.current.offsetWidth + 8 : 44;

        // Horizontal (unchanged, this part was fine)
        const minLeft = padding + buttonWidthWithGap;
        const maxLeft = Math.max(minLeft, viewportWidth - padding - mainWidth);
        const idealContainerLeft = target.x - mainWidth / 2;
        const clampedContainerLeft = Math.max(minLeft, Math.min(maxLeft, idealContainerLeft));

        const arrowOffset = target.x - clampedContainerLeft;
        const clampedArrowLeft = Math.max(12, Math.min(mainWidth - 12, arrowOffset));

        // Vertical: pick side with more room, then clamp the popover fully inside viewport
        const spaceAbove = target.top - padding;
        const spaceBelow = viewportHeight - target.bottom - padding;
        const isBelow = spaceAbove < popoverHeight && spaceBelow >= spaceAbove;

        let top = isBelow ? target.bottom + 6 : target.top - 6;
        if (isBelow) {
            // visible top = top, must not push bottom off-screen
            top = Math.min(top, viewportHeight - padding - popoverHeight);
        } else {
            // container is translateY(-100%), so visible top = top - popoverHeight
            top = Math.max(top, padding + popoverHeight);
        }

        setPopoverPos({
            left: clampedContainerLeft,
            top,
            isBelow,
            arrowLeft: clampedArrowLeft,
            computed: true,
        });
    }, [
        wordPopover.open,
        wordPopover.meaning,
        wordPopover.loading,
        wordPopover.error,
        wordPopover.targetRect,
    ]);

    useEffect(() => {
        if (!wordPopover.open) return;
        const handleScrollOrResize = (e: Event) => {
            if (e.type === 'scroll' && popoverRef.current?.contains(e.target as Node)) return;
            closeWordPopover();
        };
        window.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });
        window.addEventListener('resize', handleScrollOrResize, { passive: true });
        return () => {
            window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
            window.removeEventListener('resize', handleScrollOrResize);
        };
    }, [wordPopover.open, closeWordPopover]);

    const handleWordClick = useCallback(
        async (
            e: React.MouseEvent<HTMLSpanElement>,
            wordIndex: number,
            surahNum: number,
            verseNum: number,
            word: string,
            verseText: string,
        ) => {
            if (longPressFired.current) {
                longPressFired.current = false;
                return;
            }

            const rect = e.currentTarget.getBoundingClientRect();

            setWordPopover({
                open: true,
                word,
                meaning: null,
                loading: true,
                error: null,
                targetRect: {
                    x: rect.left + rect.width / 2,
                    top: rect.top,
                    bottom: rect.bottom,
                },
                surah: surahNum,
                verse: verseNum,
            });

            try {
                const entries = await getVerseMeanings(surahNum, verseNum);
                const match = findWordMeaning(entries, word, wordIndex, verseText);
                setWordPopover((prev) =>
                    prev.open
                        ? {
                            ...prev,
                            loading: false,
                            meaning: match?.meaning ?? 'لا يوجد معنى متاح لهذه الكلمة',
                        }
                        : prev
                );
            } catch (err) {
                console.error(err);
                setWordPopover((prev) =>
                    prev.open ? { ...prev, loading: false, error: 'تعذر تحميل المعنى' } : prev
                );
            }
        },
        [getVerseMeanings]
    );

    const switchTab = (tab: TafsirTab) => {
        setTafsir((prev) => ({ ...prev, activeTab: tab }));
    };

    const handleBookmarkToggle = () => {
        if (!activeSurahInfo) return;
        const added = toggleBookmark({
            surahSlug: surah || '',
            page: safePageIndex + 1,
            surahArabicName: activeSurahInfo.arabicname,
            surahEnglishName: activeSurahInfo.englishname,
        });
        setBookmarked(added);
    };

    // Bookmark + reminder actions for this surah live in the settings sheet.
    useRegisterSettingsSurahActions(
        activeSurahInfo
            ? {
                reminderSurah: { slug: getSurahSlug(activeSurahInfo), arabicName: activeSurahInfo.arabicname },
                isBookmarked: bookmarked,
                onToggleBookmark: handleBookmarkToggle,
            }
            : null,
    );

    if (loading) return <LoadingState />;
    if (error) return <ErrorState error={error} />;

    return (
        <div dir="rtl" className="min-h-screen bg-bg-base text-text-base flex flex-col transition-colors duration-300 font-sans">
            <Header
                surahTitle={activeSurahInfo ? activeSurahInfo.arabicname : null}
                onGoHome={navigateToHome}
                theme={theme}
                onToggleTheme={toggleTheme}
                progressPercent={activeSurahInfo ? surahProgressPercent : null}
            />

            <main className="max-w-5xl mx-auto px-3 sm:px-6 pt-4 sm:pt-8 w-full flex-1"
        style={{
          paddingBottom: 'calc(var(--audio-player-height) + env(safe-area-inset-bottom, 0px) + 3rem)',
        }}>
                {selectedSurah && activeSurahInfo ? (
                    <div className="animate-in fade-in duration-300">
                        <SurahHeader
                            surahNumber={selectedSurah}
                            showBismillah={safePageIndex === 0}
                            progressPercent={surahProgressPercent}
                            hizbInfo={currentHizbInfo}
                            showHizbInfo={safePageIndex !== 0}
                        />

                        <AnimatePresence mode="wait">
                            <motion.div
                                ref={versesContainerRef}
                                key={safePageIndex}
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.15 }}
                                className="bg-bg-surface border border-border-subtle rounded-2xl p-1 sm:p-8 md:p-12 shadow-xs mb-8"
                            >
                                <p className="font-hafs-uthmanic font-bold text-2xl sm:text-2xl md:text-3xl leading-[2.3] sm:leading-[2.6] md:leading-[2.8] text-text-base text-justify">
                                    {versesOnCurrentPage.map((verse) => {
                                        const words = verse.text.trim().split(/\s+/).filter(Boolean);
                                        const isVerseActive = activePosition?.verse === verse.verse;
                                        return (
                                            <React.Fragment key={verse.verse}>
                                                <span data-verse={verse.verse} className="inline">
                                                    {words.map((w, i) => {
                                                        const isWordActive = isVerseActive && activePosition?.wordIndex === i;
                                                        return (
                                                            <span
                                                                key={i}
                                                                className={`inline rounded transition-colors duration-150 active:bg-accent/15 select-none ${
                                                                    isWordActive
                                                                        ? 'quran-word-active'
                                                                        : isVerseActive
                                                                            ? 'quran-verse-active'
                                                                            : ''
                                                                }`}
                                                                onClick={(e) => handleWordClick(e, i, verse.chapter, verse.verse, w, verse.text)}
                                                                onContextMenu={(e) => handleWordContextMenu(e, w, verse.text)}
                                                                onTouchStart={() => handleWordTouchStart(w, verse.text)}
                                                                onTouchEnd={cancelLongPress}
                                                                onTouchMove={cancelLongPress}
                                                            >
                                                                {w}{i < words.length - 1 ? ' ' : ''}
                                                            </span>
                                                        );
                                                    })}
                                                </span>
                                                {' '}
                                                <span
                                                    className={`inline-flex font-hafs-uthmanic mx-1.5 text-accent text-md cursor-pointer transition-transform duration-150 ${
                                                        isVerseActive ? 'scale-110 font-bold' : ''
                                                    }`}
                                                    onClick={() => openTafsir(verse.chapter, verse.verse)}
                                                >
                                                    {new Intl.NumberFormat('ar-EG').format(verse.verse)}
                                                </span>
                                            </React.Fragment>
                                        );
                                    })}
                                </p>
                            </motion.div>
                        </AnimatePresence>

                        <Pagination
                            currentPage={safePageIndex}
                            totalPages={totalPages}
                            onPrev={handlePrevPage}
                            onNext={handleNextPage}
                        />

                        
                    </div>
                ) : (
                    <div className="text-center py-16 text-text-muted bg-bg-surface rounded-3xl border border-border-subtle p-6">
                        <p className="text-base font-medium">السورة غير موجودة</p>
                    </div>
                )}
            </main>

            {/* Quick tap-for-meaning popover */}
            <AnimatePresence>
                {wordPopover.open && (
                    <>
                        <div className="fixed inset-0 z-40" onClick={closeWordPopover} />
                        <div
                            ref={popoverRef}
                            className={`fixed z-50 pointer-events-none ${popoverPos.computed && !popoverPos.isBelow ? '-translate-y-full' : ''
                                }`}
                            style={{
                                left: `${popoverPos.left}px`,
                                top: `${popoverPos.top}px`,
                                opacity: popoverPos.computed ? 1 : 0,
                            }}
                        >
                            <motion.div
                                className="pointer-events-auto"
                                initial={{ opacity: 0, scale: 0.9 }}
                                animate={{ opacity: popoverPos.computed ? 1 : 0, scale: popoverPos.computed ? 1 : 0.9 }}
                                exit={{ opacity: 0, scale: 0.9 }}
                                transition={{ duration: 0.12 }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="relative flex items-center justify-center">
                                    <button
                                        ref={buttonRef}
                                        onClick={() => {
                                            closeWordPopover();
                                            if (wordPopover.surah && wordPopover.verse) {
                                                openTafsir(wordPopover.surah, wordPopover.verse);
                                            }
                                        }}
                                        aria-label="معلومات الآية"
                                        title="معلومات الآية"
                                        className="absolute right-[calc(100%+8px)] top-1/2 -translate-y-1/2 flex items-center justify-center w-9 h-9 rounded-full bg-bg-surface text-text-base border border-border-subtle shadow-xl shadow-black/20 transition-all duration-150 hover:bg-bg-hover hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-base shrink-0"
                                    >
                                        <Plus size={18} />
                                    </button>

                                    <div
                                        ref={mainBoxRef}
                                        className="relative bg-bg-surface text-text-base rounded-2xl px-4 py-3 shadow-2xl shadow-black/20 border border-border-subtle flex items-start gap-2.5 max-w-[calc(100vw-64px)] sm:max-w-[340px]"
                                        dir="rtl"
                                    >
                                        {(wordPopover.loading || wordPopover.error) && (
                                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                                                {wordPopover.loading && (
                                                    <Loader2 size={15} className="animate-spin" />
                                                )}
                                                {wordPopover.error && (
                                                    <AlertCircle size={15} className="text-red-500" />
                                                )}
                                            </span>
                                        )}

                                        <div className="min-w-0 flex-1">
                                            {wordPopover.loading && (
                                                <span className="text-sm text-text-muted">
                                                    جارٍ تحميل المعنى...
                                                </span>
                                            )}
                                            {wordPopover.error && (
                                                <span className="text-sm text-text-base">
                                                    {wordPopover.error}
                                                </span>
                                            )}
                                            {!wordPopover.loading && !wordPopover.error && (
                                                <p className="text-base sm:text-lg font-medium leading-loose text-text-heading text-right max-h-56 overflow-y-auto">
                                                    {wordPopover.meaning}
                                                </p>
                                            )}
                                        </div>

                                        <div
                                            className={`absolute w-3 h-3 bg-bg-surface rotate-45 -translate-x-1/2 border-border-subtle ${
                                                popoverPos.isBelow
                                                    ? '-top-1.5 border-t border-l'
                                                    : '-bottom-1.5 border-b border-r'
                                            }`}
                                            style={{
                                                left: popoverPos.arrowLeft !== null
                                                    ? `${popoverPos.arrowLeft}px`
                                                    : '50%',
                                            }}
                                        />
                                    </div>
                                </div>
                            </motion.div>
                        </div>
                    </>
                )}
            </AnimatePresence>

            <AnimatePresence>
                {tafsir.open && (
                    <motion.div
                        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={closeTafsir}
                    >
                        <motion.div
                            className="bg-bg-surface w-full sm:max-w-lg sm:rounded-3xl rounded-t-3xl border border-border-subtle p-6 max-h-[80vh] flex flex-col"
                            initial={{ y: 40, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={{ y: 40, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div dir="rtl" className="flex items-center justify-between mb-4">
                                <div className='flex items-baseline gap-2'>
                                    {tafsirSurahInfo && (
                                        <p className="text-sm font-semibold text-accent">
                                            سورة {tafsirSurahInfo.arabicname}
                                        </p>
                                    )}
                                    <p className="text-sm text-text-muted">
                                        · الآية {tafsir.verse ? new Intl.NumberFormat('ar-EG').format(tafsir.verse) : ''}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    {timings && tafsir.verse != null && tafsir.surah === selectedSurah && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                seekToVerse(tafsir.verse!, true);
                                                closeTafsir();
                                            }}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 transition-colors"
                                            title="تشغيل التلاوة من هذه الآية"
                                        >
                                            <Play size={13} fill="currentColor" />
                                            <span>استمع</span>
                                        </button>
                                    )}
                                    <button
                                        onClick={closeTafsir}
                                        className="text-text-muted hover:text-text-base transition-colors"
                                    >
                                        <X size={20} />
                                    </button>
                                </div>
                            </div>

                            {/* Tabs */}
                            <div className="flex gap-2 mb-4 border-b border-border-subtle">
                                <button
                                    onClick={() => switchTab('wordByWord')}
                                    className={`px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${tafsir.activeTab === 'wordByWord'
                                        ? 'border-accent text-accent'
                                        : 'border-transparent text-text-muted hover:text-text-base'
                                        }`}
                                >
                                    Word by Word
                                </button>

                                <button
                                    onClick={() => switchTab('tafsir')}
                                    className={`px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${tafsir.activeTab === 'tafsir'
                                        ? 'border-accent text-accent'
                                        : 'border-transparent text-text-muted hover:text-text-base'
                                        }`}
                                >
                                    التفسير الميسر
                                </button>

                            </div>

                            <div className="overflow-y-auto flex-1">

                                {tafsir.activeTab === 'wordByWord' && (
                                    <div dir="ltr">
                                        {tafsir.wordsLoading && (
                                            <div className="py-8 text-center text-text-muted">
                                                Loading...
                                            </div>
                                        )}
                                        {tafsir.wordsError && (
                                            <div className="py-8 text-center text-red-500">
                                                {tafsir.wordsError}
                                            </div>
                                        )}
                                        {tafsir.words && (
                                            <div className="flex flex-wrap gap-1 justify-start" dir="rtl">
                                                {tafsir.words.map((word) => (
                                                    <div
                                                        key={word.id}
                                                        className="flex flex-col items-center bg-bg-base border border-border-subtle rounded-xl px-1 py-2 min-w-11"
                                                    >
                                                        <span className="font-hafs-uthmanic text-xl text-text-base mb-1">
                                                            {word.arabic}
                                                        </span>

                                                        {word.translation && (
                                                            <span className="text-xs text-accent">
                                                                {word.translation}
                                                            </span>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {tafsir.activeTab === 'tafsir' && (
                                    <div dir="rtl">
                                        {tafsir.tafsirLoading && (
                                            <div className="py-8 text-center text-text-muted">
                                                جارٍ التحميل...
                                            </div>
                                        )}
                                        {tafsir.tafsirError && (
                                            <div className="py-8 text-center text-red-500">
                                                {tafsir.tafsirError}
                                            </div>
                                        )}
                                        {tafsir.tafsirText && (
                                            <p className="text-base leading-loose text-text-base text-justify">
                                                {tafsir.tafsirText}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
            <AnimatePresence>
                {wordExplanation.open && (
                    <motion.div
                        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={closeWordExplanation}
                    >
                        <motion.div
                            dir="rtl"
                            className="bg-bg-surface w-full sm:max-w-sm sm:rounded-3xl rounded-t-3xl border border-border-subtle p-6 max-h-[70vh] flex flex-col"
                            initial={{ y: 40, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={{ y: 40, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between mb-4">
                                <p className="font-hafs-uthmanic text-2xl text-accent">
                                    {wordExplanation.word}
                                </p>
                                <button
                                    onClick={closeWordExplanation}
                                    className="text-text-muted hover:text-text-base transition-colors"
                                >
                                    <X size={20} />
                                </button>
                            </div>

                            <div className="overflow-y-auto flex-1">
                                {wordExplanation.loading && (
                                    <div className="py-8 text-center text-text-muted">
                                        جارٍ التحميل...
                                    </div>
                                )}
                                {wordExplanation.error && (
                                    <div className="py-8 text-center text-red-500">
                                        {wordExplanation.error}
                                    </div>
                                )}
                                {wordExplanation.explanation && (
                                    <ul className="space-y-3">
                                        {wordExplanation.explanation.map((point, i) => (
                                            <li
                                                key={i}
                                                className="text-base leading-relaxed text-text-base text-justify"
                                            >
                                                {point}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}