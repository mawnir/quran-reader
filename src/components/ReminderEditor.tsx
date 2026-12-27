import { useState, type FormEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import { SURAHS, findSurahOptionBySlug } from '../data/surahs';
import { REPEAT_OPTIONS, WEEKDAYS, todayLocalISODate } from '../utils/reminderFormat';
import type { ReminderRepeat, ReminderSurah } from '../utils/notifications';

export interface ReminderDraft {
    time: string;
    surah: ReminderSurah | null;
    repeat: ReminderRepeat;
    days: number[];
    date: string | null;
}

interface ReminderEditorProps {
    initial?: Partial<ReminderDraft>;
    showSurahSelect?: boolean;
    submitLabel: string;
    busy?: boolean;
    onCancel?: () => void;
    onSubmit: (draft: ReminderDraft) => void | Promise<void>;
}

const TIME_RE = /^\d{2}:\d{2}$/;

export function ReminderEditor({
    initial,
    showSurahSelect = false,
    submitLabel,
    busy = false,
    onCancel,
    onSubmit,
}: ReminderEditorProps) {
    const [time, setTime] = useState(initial?.time ?? '20:00');
    const [surahSlug, setSurahSlug] = useState(initial?.surah?.slug ?? '');
    const [repeat, setRepeat] = useState<ReminderRepeat>(initial?.repeat ?? 'daily');
    const [days, setDays] = useState<number[]>(initial?.days?.length ? [...initial.days] : []);
    const [date, setDate] = useState(initial?.date ?? todayLocalISODate());
    const [formError, setFormError] = useState<string | null>(null);

    const toggleDay = (day: number) => {
        setFormError(null);
        setDays((prev) =>
            prev.includes(day)
                ? prev.filter((value) => value !== day)
                : [...prev, day].sort((a, b) => a - b),
        );
    };

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!TIME_RE.test(time)) {
            setFormError('اختر وقت التذكير.');
            return;
        }
        if (repeat === 'weekly' && days.length === 0) {
            setFormError('اختر يوماً واحداً على الأقل من أيام الأسبوع.');
            return;
        }
        if (repeat === 'once' && !date) {
            setFormError('اختر تاريخ التذكير.');
            return;
        }

        let surah: ReminderSurah | null;
        if (showSurahSelect) {
            const option = findSurahOptionBySlug(surahSlug);
            surah = option ? { slug: option.slug, arabicName: option.name } : null;
        } else {
            surah = initial?.surah ?? null;
        }

        setFormError(null);
        await onSubmit({
            time,
            surah,
            repeat,
            days: repeat === 'weekly' ? days : [],
            date: repeat === 'once' ? date : null,
        });
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-3">
            {showSurahSelect && (
                <div className="space-y-2">
                    <label htmlFor="reminder-surah" className="text-xs font-medium text-text-muted block">
                        السورة
                    </label>
                    <select
                        id="reminder-surah"
                        value={surahSlug}
                        disabled={busy}
                        onChange={(e) => {
                            setSurahSlug(e.target.value);
                            setFormError(null);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-base border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                    >
                        <option value="">بدون سورة محددة (تذكير عام)</option>
                        {SURAHS.map((s) => (
                            <option key={s.slug} value={s.slug}>
                                {s.number}. {s.name}
                            </option>
                        ))}
                    </select>
                </div>
            )}

            <div className="space-y-2">
                <label htmlFor="reminder-time" className="text-xs font-medium text-text-muted block">
                    وقت التذكير
                </label>
                <input
                    id="reminder-time"
                    type="time"
                    dir="ltr"
                    value={time}
                    disabled={busy}
                    onChange={(e) => {
                        setTime(e.target.value);
                        setFormError(null);
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-base border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                />
            </div>

            <div className="space-y-2">
                <span className="text-xs font-medium text-text-muted block">التكرار</span>
                <div className="grid grid-cols-3 gap-2">
                    {REPEAT_OPTIONS.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            disabled={busy}
                            aria-pressed={repeat === option.value}
                            onClick={() => {
                                setRepeat(option.value);
                                setFormError(null);
                            }}
                            className={`py-2 px-2 rounded-xl text-xs font-medium border transition-colors duration-200 disabled:opacity-50 ${
                                repeat === option.value
                                    ? 'bg-accent text-white border-accent'
                                    : 'bg-bg-base text-text-muted border-border-input hover:border-accent/40 hover:text-text-heading'
                            }`}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
            </div>

            {repeat === 'weekly' && (
                <div className="space-y-2">
                    <span className="text-xs font-medium text-text-muted block">أيام الأسبوع</span>
                    <div className="grid grid-cols-7 gap-1.5">
                        {WEEKDAYS.map((day) => {
                            const selected = days.includes(day.value);
                            return (
                                <button
                                    key={day.value}
                                    type="button"
                                    disabled={busy}
                                    aria-pressed={selected}
                                    aria-label={day.label}
                                    onClick={() => toggleDay(day.value)}
                                    className={`py-2 rounded-lg text-xs font-medium border transition-colors duration-200 disabled:opacity-50 ${
                                        selected
                                            ? 'bg-accent text-white border-accent'
                                            : 'bg-bg-base text-text-muted border-border-input hover:border-accent/40'
                                    }`}
                                >
                                    {day.shortLabel}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {repeat === 'once' && (
                <div className="space-y-2">
                    <label htmlFor="reminder-date" className="text-xs font-medium text-text-muted block">
                        التاريخ
                    </label>
                    <input
                        id="reminder-date"
                        type="date"
                        dir="ltr"
                        value={date}
                        min={todayLocalISODate()}
                        disabled={busy}
                        onChange={(e) => {
                            setDate(e.target.value);
                            setFormError(null);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-base border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                    />
                </div>
            )}

            {formError && (
                <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed">
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                    {formError}
                </p>
            )}

            <div className="flex items-center gap-2 pt-1">
                {onCancel && (
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={busy}
                        className="px-4 py-2.5 rounded-xl text-sm font-medium text-text-muted bg-bg-hover hover:text-text-heading transition-colors disabled:opacity-50"
                    >
                        إلغاء
                    </button>
                )}
                <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-accent text-white hover:bg-accent/90 disabled:opacity-50"
                >
                    {busy ? 'جارٍ الحفظ…' : submitLabel}
                </button>
            </div>
        </form>
    );
}
