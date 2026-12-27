import type { Reminder, ReminderRepeat, ReminderSurah } from './notifications';

export interface WeekdayOption {
    value: number;
    shortLabel: string;
    label: string;
}

/** JS `Date#getDay()` order: 0 = Sunday … 6 = Saturday. */
export const WEEKDAYS: WeekdayOption[] = [
    { value: 0, shortLabel: 'أحد', label: 'الأحد' },
    { value: 1, shortLabel: 'إثنين', label: 'الإثنين' },
    { value: 2, shortLabel: 'ثلاثاء', label: 'الثلاثاء' },
    { value: 3, shortLabel: 'أربعاء', label: 'الأربعاء' },
    { value: 4, shortLabel: 'خميس', label: 'الخميس' },
    { value: 5, shortLabel: 'جمعة', label: 'الجمعة' },
    { value: 6, shortLabel: 'سبت', label: 'السبت' },
];

export const REPEAT_OPTIONS: { value: ReminderRepeat; label: string }[] = [
    { value: 'daily', label: 'يومي' },
    { value: 'weekly', label: 'أسبوعي' },
    { value: 'once', label: 'بتاريخ محدد' },
];

export function todayLocalISODate(now = new Date()): string {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function formatReminderSchedule(
    reminder: Pick<Reminder, 'repeat' | 'days' | 'date'>,
): string {
    if (reminder.repeat === 'weekly') {
        const labels = WEEKDAYS.filter((day) => reminder.days.includes(day.value)).map(
            (day) => day.label,
        );
        return labels.length > 0 ? `أسبوعياً · ${labels.join('، ')}` : 'أسبوعياً';
    }
    if (reminder.repeat === 'once') {
        return reminder.date ? `بتاريخ ${reminder.date}` : 'بتاريخ محدد';
    }
    return 'يومياً';
}

export function formatReminderTarget(surah: ReminderSurah | null): string {
    return surah ? `سورة ${surah.arabicName}` : 'تذكير عام';
}
