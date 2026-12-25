// context/SettingsSheetContext.tsx
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** Actions for the surah currently being read, shown inside the settings sheet. */
export interface SettingsSurahActions {
    reminderSurah: { slug: string; arabicName: string };
    isBookmarked: boolean;
    onToggleBookmark: () => void;
}

const SettingsSheetContext = createContext<{
    isOpen: boolean;
    open: () => void;
    close: () => void;
    surahActions: SettingsSurahActions | null;
    setSurahActions: (actions: SettingsSurahActions | null) => void;
} | null>(null);

export function SettingsSheetProvider({ children }: { children: ReactNode }) {
    const [isOpen, setIsOpen] = useState(false);
    const [surahActions, setSurahActionsState] = useState<SettingsSurahActions | null>(null);
    const setSurahActions = useCallback((actions: SettingsSurahActions | null) => {
        setSurahActionsState(actions);
    }, []);
    return (
        <SettingsSheetContext.Provider
            value={{
                isOpen,
                open: () => setIsOpen(true),
                close: () => setIsOpen(false),
                surahActions,
                setSurahActions,
            }}
        >
            {children}
        </SettingsSheetContext.Provider>
    );
}

export function useSettingsSheet() {
    const ctx = useContext(SettingsSheetContext);
    if (!ctx) throw new Error('useSettingsSheet must be used within SettingsSheetProvider');
    return ctx;
}

/**
 * Register the current surah's bookmark/reminder actions with the settings
 * sheet (the surah header itself only carries back/title/settings). Clears
 * on unmount or when `actions` becomes null. The toggle handler is kept in
 * a ref behind a stable callback so re-renders with fresh closures don't
 * churn the provider state.
 */
export function useRegisterSettingsSurahActions(actions: SettingsSurahActions | null) {
    const { setSurahActions } = useSettingsSheet();
    const actionsRef = useRef(actions);
    actionsRef.current = actions;
    const stableToggle = useCallback(() => actionsRef.current?.onToggleBookmark(), []);

    const slug = actions?.reminderSurah.slug;
    const arabicName = actions?.reminderSurah.arabicName;
    const isBookmarked = actions?.isBookmarked;

    useEffect(() => {
        if (!slug || !arabicName) {
            setSurahActions(null);
            return;
        }
        setSurahActions({
            reminderSurah: { slug, arabicName },
            isBookmarked: Boolean(isBookmarked),
            onToggleBookmark: stableToggle,
        });
    }, [slug, arabicName, isBookmarked, stableToggle, setSurahActions]);

    useEffect(() => () => setSurahActions(null), [setSurahActions]);
}
