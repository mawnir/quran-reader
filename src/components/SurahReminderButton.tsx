import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, AlertCircle, Check, X, Trash2 } from 'lucide-react';
import { ReminderEditor, type ReminderDraft } from './ReminderEditor';
import { formatReminderSchedule } from '../utils/reminderFormat';
import {
    getReminderPrefs,
    isPushSupported,
    isPushConfigured,
    isSubscribed,
    enableReminder,
    disableReminder,
    updateReminder,
    warmUpServiceWorker,
    createReminderId,
    reminderErrorMessage,
    REMINDER_CHANGED_EVENT,
    type Reminder,
    type ReminderPrefs,
} from '../utils/notifications';

interface SurahReminderButtonProps {
    slug: string;
    arabicName: string;
}

type BusyAction = 'saving' | 'deleting' | null;

export function SurahReminderButton({ slug, arabicName }: SurahReminderButtonProps) {
    const [open, setOpen] = useState(false);
    const [supported] = useState(isPushSupported);
    const [configured] = useState(isPushConfigured);
    const [prefs, setPrefs] = useState<ReminderPrefs>(getReminderPrefs);
    const [subscribed, setSubscribed] = useState(false);
    const [permission, setPermission] = useState<NotificationPermission | 'default'>(
        () => (supported ? Notification.permission : 'default'),
    );
    const [busy, setBusy] = useState<BusyAction>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const surahReminders = prefs.reminders.filter((reminder) => reminder.surah?.slug === slug);
    const active = subscribed && surahReminders.length > 0;

    const refresh = useCallback(async () => {
        setPrefs(getReminderPrefs());
        setPermission(supported ? Notification.permission : 'default');
        const isSub = await isSubscribed();
        setSubscribed(isSub);
    }, [supported]);

    useEffect(() => {
        warmUpServiceWorker();
        refresh();
        const onChanged = () => setPrefs(getReminderPrefs());
        window.addEventListener(REMINDER_CHANGED_EVENT, onChanged);
        window.addEventListener('focus', onChanged);
        return () => {
            window.removeEventListener(REMINDER_CHANGED_EVENT, onChanged);
            window.removeEventListener('focus', onChanged);
        };
    }, [refresh]);

    // Navigating to another surah: close the dialog and re-evaluate active state.
    useEffect(() => {
        setOpen(false);
        setError(null);
        setNotice(null);
        refresh();
    }, [slug, refresh]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open]);

    const openDialog = () => {
        setError(null);
        setNotice(null);
        setOpen(true);
        warmUpServiceWorker();
        refresh();
    };

    const closeDialog = () => {
        setOpen(false);
        setError(null);
        setNotice(null);
    };

    const handleAdd = async (draft: ReminderDraft) => {
        setBusy('saving');
        setError(null);
        setNotice(null);
        try {
            const current = getReminderPrefs();
            const reminder: Reminder = {
                id: createReminderId(),
                time: draft.time,
                surah: { slug, arabicName },
                repeat: draft.repeat,
                days: draft.repeat === 'weekly' ? draft.days : [],
                date: draft.repeat === 'once' ? draft.date : null,
            };
            const nextPrefs: ReminderPrefs = {
                ...current,
                reminders: [...current.reminders, reminder],
            };

            let saved: ReminderPrefs;
            if (subscribed) {
                saved = await updateReminder(nextPrefs);
            } else {
                saved = await enableReminder(nextPrefs);
                setSubscribed(true);
                setPermission(Notification.permission);
            }
            setPrefs(saved);
            setNotice(`تم إضافة تذكير لسورة ${arabicName}.`);
        } catch (err) {
            setError(reminderErrorMessage(err));
            setPermission(supported ? Notification.permission : 'default');
        } finally {
            setBusy(null);
        }
    };

    const handleDelete = async (id: string) => {
        setBusy('deleting');
        setError(null);
        setNotice(null);
        try {
            const current = getReminderPrefs();
            const remaining = current.reminders.filter((reminder) => reminder.id !== id);

            let saved: ReminderPrefs;
            if (remaining.length === 0) {
                saved = await disableReminder();
                setSubscribed(false);
                setNotice('تم إيقاف التذكير.');
            } else {
                saved = await updateReminder({ ...current, reminders: remaining });
                setNotice('تم حذف التذكير.');
            }
            setPrefs(saved);
        } catch (err) {
            setError(reminderErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const triggerLabel = active
        ? `تذكير مفعّل لسورة ${arabicName}`
        : `تذكير بقراءة سورة ${arabicName}`;

    return (
        <>
            <button
                onClick={openDialog}
                aria-label={triggerLabel}
                title={triggerLabel}
                className={`w-10 h-10 flex items-center justify-center rounded-full border transition-all duration-150 flex-shrink-0 active:scale-95 ${active
                    ? 'text-white bg-accent border-accent shadow-sm shadow-accent/30 hover:bg-accent/90'
                    : 'text-text-muted border-border-subtle hover:text-accent hover:border-accent/20 hover:bg-accent/10'
                    }`}
            >
                <Bell className="w-5 h-5" fill={active ? 'currentColor' : 'none'} />
            </button>

            {createPortal(
                <AnimatePresence>
                    {open && (
                        <>
                            <motion.div
                                className="fixed inset-0 bg-black/50 z-[60]"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                onClick={closeDialog}
                            />
                            <motion.div
                                dir="rtl"
                                role="dialog"
                                aria-modal="true"
                                aria-label={`تذكير بقراءة سورة ${arabicName}`}
                                className="fixed inset-x-4 top-24 sm:top-32 z-[70] mx-auto max-w-sm max-h-[calc(100dvh-8rem)] overflow-y-auto bg-bg-base border border-border-subtle rounded-3xl shadow-xl p-5 space-y-4"
                                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                                transition={{ duration: 0.15 }}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center flex-shrink-0 text-accent">
                                            <Bell className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <p className="text-base font-bold text-text-heading">
                                                تذكير بقراءة سورة {arabicName}
                                            </p>
                                            <p className="text-xs text-text-muted mt-0.5">
                                                أضف تذكيراً يومياً أو أسبوعياً أو بتاريخ محدد
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={closeDialog}
                                        aria-label="إغلاق"
                                        className="w-8 h-8 -mt-1 -ml-1 flex items-center justify-center rounded-full text-text-muted hover:text-text-heading hover:bg-bg-hover transition-colors flex-shrink-0"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>

                                {!supported ? (
                                    <p className="text-xs text-text-muted leading-relaxed">
                                        الإشعارات تتطلب اتصالاً آمناً (HTTPS) ومتصفحاً مدعوماً. جرّب تثبيت التطبيق وفتحه بـ Chrome على Android، أو افتحه عبر HTTPS.
                                    </p>
                                ) : !configured ? (
                                    <p className="text-xs text-text-muted leading-relaxed">
                                        الإشعارات غير مُعدّة على الخادم بعد. أضف مفتاح VAPID العام في إعدادات النشر ثم أعد نشر التطبيق.
                                    </p>
                                ) : (
                                    <>
                                        {surahReminders.length > 0 && (
                                            <div className="space-y-2">
                                                <p className="text-xs font-medium text-text-muted">
                                                    تذكيراتك لهذه السورة
                                                </p>
                                                {surahReminders.map((reminder) => (
                                                    <div
                                                        key={reminder.id}
                                                        className="flex items-center gap-2 rounded-xl border border-border-subtle bg-bg-surface px-3 py-2.5"
                                                    >
                                                        <div className="flex-1 min-w-0">
                                                            <span
                                                                dir="ltr"
                                                                className="text-sm font-semibold text-text-heading tabular-nums"
                                                            >
                                                                {reminder.time}
                                                            </span>
                                                            <p className="text-xs text-text-muted mt-0.5 truncate">
                                                                {formatReminderSchedule(reminder)}
                                                            </p>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(reminder.id)}
                                                            disabled={busy !== null}
                                                            aria-label="حذف التذكير"
                                                            title="حذف التذكير"
                                                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-500/90 hover:text-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-50 flex-shrink-0"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                            حذف
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {permission === 'denied' && (
                                            <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed whitespace-pre-line">
                                                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                                                إذن الإشعارات مرفوض. فعّله لهذا الموقع من إعدادات المتصفح ثم أعد تحميل الصفحة.
                                            </p>
                                        )}

                                        <div className="rounded-xl border border-border-subtle bg-bg-surface p-3">
                                            <ReminderEditor
                                                key={`${slug}-${surahReminders.length}`}
                                                initial={{ surah: { slug, arabicName } }}
                                                submitLabel={
                                                    surahReminders.length > 0
                                                        ? 'إضافة تذكير آخر'
                                                        : `تفعيل التذكير لسورة ${arabicName}`
                                                }
                                                busy={busy === 'saving'}
                                                onSubmit={handleAdd}
                                            />
                                        </div>

                                        {error && (
                                            <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed whitespace-pre-line">
                                                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                                                {error}
                                            </p>
                                        )}
                                        {notice && !error && (
                                            <p className="flex items-start gap-1.5 text-xs text-green-600 leading-relaxed">
                                                <Check className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                                                {notice}
                                            </p>
                                        )}

                                        <p className="text-xs text-text-muted leading-relaxed">
                                            تُرسَل الإشعارات في الوقت المحلي المحدد، وعند النقر عليها تُفتح سورة {arabicName}. التذكيرات الأخرى تبقى محفوظة.
                                        </p>
                                    </>
                                )}
                            </motion.div>
                        </>
                    )}
                </AnimatePresence>,
                document.body,
            )}
        </>
    );
}
