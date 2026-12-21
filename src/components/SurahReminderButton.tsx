import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, BellOff, AlertCircle, Check, Send, X } from 'lucide-react';
import {
    getReminderPrefs,
    saveReminderPrefs,
    isPushSupported,
    isPushConfigured,
    isSubscribed,
    enableReminder,
    disableReminder,
    updateReminder,
    sendTestNotification,
    reminderErrorMessage,
    REMINDER_CHANGED_EVENT,
    type ReminderPrefs,
} from '../utils/notifications';

interface SurahReminderButtonProps {
    slug: string;
    arabicName: string;
}

type BusyAction = 'enable' | 'disable' | 'test' | null;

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
    const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingPrefs = useRef<ReminderPrefs | null>(null);

    const active =
        prefs.enabled && subscribed && prefs.surah?.slug === slug;

    const refresh = useCallback(async () => {
        setPrefs(getReminderPrefs());
        setPermission(supported ? Notification.permission : 'default');
        const isSub = await isSubscribed();
        setSubscribed(isSub);
    }, [supported]);

    useEffect(() => {
        refresh();
        const onChanged = () => setPrefs(getReminderPrefs());
        window.addEventListener(REMINDER_CHANGED_EVENT, onChanged);
        window.addEventListener('focus', onChanged);
        return () => {
            window.removeEventListener(REMINDER_CHANGED_EVENT, onChanged);
            window.removeEventListener('focus', onChanged);
            if (syncTimer.current) clearTimeout(syncTimer.current);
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
        refresh();
    };

    const closeDialog = () => {
        setOpen(false);
        setError(null);
        setNotice(null);
    };

    const scheduleSync = (next: ReminderPrefs) => {
        if (!next.enabled || !subscribed) return;
        pendingPrefs.current = next;
        if (syncTimer.current) clearTimeout(syncTimer.current);
        syncTimer.current = setTimeout(() => {
            const toSync = pendingPrefs.current;
            if (toSync) {
                updateReminder(toSync).catch((err) => setError(reminderErrorMessage(err)));
            }
        }, 400);
    };

    const handleTimeChange = (time: string) => {
        const next: ReminderPrefs = { ...prefs, time };
        setPrefs(next);
        saveReminderPrefs(next);
        setNotice(null);
        if (/^\d{2}:\d{2}$/.test(time)) scheduleSync(next);
    };

    const handleEnable = async () => {
        setBusy('enable');
        setError(null);
        setNotice(null);
        const surah = { slug, arabicName };
        try {
            if (prefs.enabled && subscribed) {
                // Already subscribed (possibly for another surah): just switch surah/time.
                const next: ReminderPrefs = { ...prefs, enabled: true, surah };
                await updateReminder(next);
                setPrefs(next);
                setNotice(`تم تفعيل التذكير اليومي بسورة ${arabicName}.`);
            } else {
                const next = await enableReminder({ time: prefs.time, surah });
                setPrefs(next);
                setSubscribed(true);
                setPermission(Notification.permission);
                setNotice(`تم تفعيل التذكير اليومي بسورة ${arabicName}.`);
            }
        } catch (err) {
            setError(reminderErrorMessage(err));
            setPermission(supported ? Notification.permission : 'default');
        } finally {
            setBusy(null);
        }
    };

    const handleDisable = async () => {
        setBusy('disable');
        setError(null);
        setNotice(null);
        try {
            const next = await disableReminder();
            setPrefs(next);
            setSubscribed(false);
            setNotice('تم إيقاف التذكير.');
        } catch (err) {
            setError(reminderErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const handleTest = async () => {
        setBusy('test');
        setError(null);
        setNotice(null);
        try {
            await sendTestNotification({ slug, arabicName });
            setNotice('تم إرسال إشعار تجريبي. إذا لم يصلك، تحقق من إعدادات الإشعارات للجهاز.');
        } catch (err) {
            setError(reminderErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const triggerLabel = active
        ? `التذكير اليومي مفعّل لسورة ${arabicName}`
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
                                className="fixed inset-x-4 top-24 sm:top-32 z-[70] mx-auto max-w-sm bg-bg-base border border-border-subtle rounded-3xl shadow-xl p-5 space-y-4"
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
                                                إشعار يومي في وقت محدد، حتى لو كان التطبيق مغلقاً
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
                                        الإشعارات غير مدعومة في هذا المتصفح. جرّب تثبيت التطبيق وفتحه بـ Chrome على Android.
                                    </p>
                                ) : !configured ? (
                                    <p className="text-xs text-text-muted leading-relaxed">
                                        الإشعارات غير مُعدّة على الخادم بعد. أضف مفتاح VAPID العام في إعدادات النشر ثم أعد نشر التطبيق.
                                    </p>
                                ) : (
                                    <>
                                        <div className="space-y-2">
                                            <label htmlFor="surah-reminder-time" className="text-xs font-medium text-text-muted block">
                                                وقت التذكير
                                            </label>
                                            <input
                                                id="surah-reminder-time"
                                                type="time"
                                                dir="ltr"
                                                value={prefs.time}
                                                disabled={busy !== null}
                                                onChange={(e) => handleTimeChange(e.target.value)}
                                                className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-surface border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                                            />
                                        </div>

                                        {permission === 'denied' && (
                                            <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed whitespace-pre-line">
                                                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                                                إذن الإشعارات مرفوض. فعّله لهذا الموقع من إعدادات المتصفح ثم أعد تحميل الصفحة.
                                            </p>
                                        )}

                                        {active ? (
                                            <>
                                                <div className="space-y-2">
                                                    <button
                                                        onClick={handleTest}
                                                        disabled={busy !== null}
                                                        className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 border border-border-input text-text-heading hover:bg-bg-hover disabled:opacity-50"
                                                    >
                                                        <Send className="w-4 h-4" />
                                                        {busy === 'test' ? 'جارٍ الإرسال…' : 'إرسال إشعار تجريبي'}
                                                    </button>
                                                    <button
                                                        onClick={handleDisable}
                                                        disabled={busy !== null}
                                                        className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-red-500/10 text-red-600 hover:bg-red-500/20 disabled:opacity-50"
                                                    >
                                                        <BellOff className="w-4 h-4" />
                                                        {busy === 'disable' ? 'جارٍ الإيقاف…' : 'إيقاف التذكير'}
                                                    </button>
                                                </div>
                                            </>
                                        ) : (
                                            <button
                                                onClick={handleEnable}
                                                disabled={busy !== null}
                                                className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-accent text-white hover:bg-accent/90 disabled:opacity-50"
                                            >
                                                <Bell className="w-4 h-4" />
                                                {busy === 'enable'
                                                    ? 'جارٍ التفعيل…'
                                                    : prefs.enabled && subscribed
                                                        ? `تفعيل التذكير لسورة ${arabicName}`
                                                        : 'تفعيل التذكير اليومي'}
                                            </button>
                                        )}

                                        {prefs.enabled && subscribed && !active && prefs.surah && (
                                            <p className="text-xs text-text-muted leading-relaxed">
                                                التذكير الحالي مخصّص لسورة {prefs.surah.arabicName}. التفعيل هنا سيستبدله بسورة {arabicName}.
                                            </p>
                                        )}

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
                                            يُرسَل الإشعار يومياً في الوقت والتوقيت المحلي المحددين أعلاه، وعند النقر عليه يفتح سورة {arabicName}.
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
