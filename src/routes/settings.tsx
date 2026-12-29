import { createFileRoute, useNavigate, Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import {
    Moon,
    Sun,
    Bookmark,
    ArrowLeft,
    Settings,
} from 'lucide-react';
import { useTheme } from '../utils/useTheme';
import { Header } from '../components/Header';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import { ReminderSettings } from '../components/ReminderSettings';

export const Route = createFileRoute('/settings')({
    component: SettingsRouteComponent,
});

function SettingsRouteComponent() {
    const navigate = useNavigate();
    const { theme, toggleTheme } = useTheme();
    const { setSurahNumber } = useAudioPlayer();

    useEffect(() => {
        setSurahNumber(null);
    }, [setSurahNumber]);

    return (
        <div dir="rtl" className="min-h-screen bg-bg-base text-text-base flex flex-col transition-colors duration-300 font-sans">
            <Header
                surahTitle="الإعدادات"
                onGoHome={() => navigate({ to: '/' })}
                bookmark={true}
            />

            <main className="max-w-2xl mx-auto w-full px-3 sm:px-6 pt-6 sm:pt-10 pb-28 flex-1">
                <div className="mb-8 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center flex-shrink-0 text-accent">
                        <Settings className="w-5 h-5" />
                    </div>
                    <div>
                        <h1 className="text-xl sm:text-2xl font-bold text-text-heading font-amiri">الإعدادات</h1>
                        <p className="text-xs text-text-muted mt-0.5">تخصيص تجربة القراءة</p>
                    </div>
                </div>

                <div className="space-y-4">
                    {/* General: theme + bookmarks, flattened into one card */}
                    <div className="bg-bg-surface border border-border-subtle rounded-2xl divide-y divide-border-subtle">
                        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                            <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-xl bg-bg-hover flex items-center justify-center flex-shrink-0">
                                    {theme === 'dark' ? <Moon className="w-4 h-4 text-accent" /> : <Sun className="w-4 h-4 text-accent" />}
                                </div>
                                <div>
                                    <p className="text-sm font-medium text-text-heading">
                                        {theme === 'dark' ? 'الوضع الليلي' : 'الوضع النهاري'}
                                    </p>
                                    <p className="text-xs text-text-muted mt-0.5">
                                        {theme === 'dark' ? 'انقر للتبديل إلى الوضع النهاري' : 'انقر للتبديل إلى الوضع الليلي'}
                                    </p>
                                </div>
                            </div>
                            <ThemeToggle theme={theme} onToggle={toggleTheme} />
                        </div>

                        <Link
                            to="/bookmarks"
                            className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-bg-hover transition-colors group"
                        >
                            <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-xl bg-bg-hover flex items-center justify-center flex-shrink-0">
                                    <Bookmark className="w-4 h-4 text-accent" />
                                </div>
                                <div>
                                    <p className="text-sm font-medium text-text-heading">المفضلة</p>
                                    <p className="text-xs text-text-muted mt-0.5">الصفحات المحفوظة</p>
                                </div>
                            </div>
                            <ArrowLeft className="w-4 h-4 text-text-muted group-hover:text-accent transition-colors" />
                        </Link>
                    </div>

                    {/* Reading reminders (Web Push) */}
                    <ReminderSettings />
                </div>
            </main>
        </div>
    );
}

function ThemeToggle({ theme, onToggle }: { theme: 'light' | 'dark'; onToggle: () => void }) {
    const isDark = theme === 'dark';
    return (
        <button
            onClick={onToggle}
            role="switch"
            aria-checked={isDark}
            aria-label="تبديل الوضع"
            className={`relative inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${isDark ? 'bg-accent' : 'bg-border-input'
                }`}
        >
            <span
                className={`flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-md transition-transform duration-300 ${isDark ? '-translate-x-5 ' : 'translate-x-0'
                    }`}
            >
                {isDark ? <Moon className="w-3 h-3 text-accent" /> : <Sun className="w-3 h-3 text-amber-500" />}
            </span>
        </button>
    );
}