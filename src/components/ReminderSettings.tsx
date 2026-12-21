import { useState, useEffect, useRef } from 'react';
import { Bell, BellOff, AlertCircle, Check, Send } from 'lucide-react';
import { SURAHS, findSurahOptionBySlug } from '../data/surahs';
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
    type ReminderPrefs,
} from '../utils/notifications';

type BusyAction = 'enable' | 'disable' | 'test' | null;

export function ReminderSettings() {
    const [supported] = useState(isPushSupported);
    const [configured] = useState(isPushConfigured);
    const [permission, setPermission] = useState<NotificationPermission | 'default'>(
        () => (supported ? Notification.permission : 'default'),
    );
    const [prefs, setPrefs] = useState<ReminderPrefs>(getReminderPrefs);
    const [subscribed, setSubscribed] = useState(false);
    const [busy, setBusy] = useState<BusyAction>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingPrefs = useRef<ReminderPrefs | null>(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const isSub = await isSubscribed();
            if (cancelled) return;
            setSubscribed(isSub);
            setPermission(supported ? Notification.permission : 'default');
            // Self-heal: if a subscription exists, re-register its endpoint
            // (covers push-service endpoint rotation) with current prefs.
            if (isSub && getReminderPrefs().enabled) {
                updateReminder(getReminderPrefs()).catch(() => undefined);
            }
        })();
        return () => {
            cancelled = true;
            if (syncTimer.current) clearTimeout(syncTimer.current);
        };
    }, [supported]);

    const enabled = prefs.enabled && subscribed;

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

    const handleEnable = async () => {
        setBusy('enable');
        setError(null);
        setNotice(null);
        try {
            const next = await enableReminder({ time: prefs.time, surah: prefs.surah });
            setPrefs(next);
            setSubscribed(true);
            setPermission(Notification.permission);
            setNotice('تم تفعيل التذكير اليومي.');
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

    const handleTimeChange = (time: string) => {
        const next: ReminderPrefs = { ...prefs, time };
        setPrefs(next);
        saveReminderPrefs(next);
        setNotice(null);
        if (/^\d{2}:\d{2}$/.test(time)) scheduleSync(next);
    };

    const handleSurahChange = (slug: string) => {
        const option = findSurahOptionBySlug(slug);
        const surah = option ? { slug: option.slug, arabicName: option.name } : null;
        const next: ReminderPrefs = { ...prefs, surah };
        setPrefs(next);
        saveReminderPrefs(next);
        setNotice(null);
        scheduleSync(next);
    };

    const handleTest = async () => {
        setBusy('test');
        setError(null);
        setNotice(null);
        try {
            await sendTestNotification(prefs.surah);
            setNotice('تم إرسال إشعار تجريبي. إذا لم يصلك، تحقق من إعدادات الإشعارات للجهاز.');
        } catch (err) {
            setError(reminderErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const selectedSlug = prefs.surah?.slug ?? '';

    return (
        <div className="bg-bg-surface border border-border-subtle rounded-2xl px-4 py-4 space-y-4">
            <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-bg-hover flex items-center justify-center flex-shrink-0">
                    <Bell className="w-4 h-4 text-accent" />
                </div>
                <div>
                    <p className="text-sm font-medium text-text-heading">التذكير اليومي</p>
                    <p className="text-xs text-text-muted mt-0.5">
                        إشعار لقراءة القرآن في وقت محدد، حتى لو كان التطبيق مغلقاً
                    </p>
                </div>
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
                        <label htmlFor="reminder-surah" className="text-xs font-medium text-text-muted block">
                            السورة
                        </label>
                        <select
                            id="reminder-surah"
                            value={selectedSlug}
                            disabled={busy !== null}
                            onChange={(e) => handleSurahChange(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-base border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                        >
                            <option value="">بدون سورة محددة (تذكير عام)</option>
                            {SURAHS.map((s) => (
                                <option key={s.slug} value={s.slug}>
                                    {s.number}. {s.name}
                                </option>
                            ))}
                        </select>
                        {prefs.surah && (
                            <p className="text-xs text-text-muted">
                                نص الإشعار: «حان وقت قراءة سورة {prefs.surah.arabicName}» ويفتح السورة عند النقر.
                            </p>
                        )}
                    </div>

                    <div className="space-y-2">
                        <label htmlFor="reminder-time" className="text-xs font-medium text-text-muted block">
                            وقت التذكير
                        </label>
                        <input
                            id="reminder-time"
                            type="time"
                            dir="ltr"
                            value={prefs.time}
                            disabled={busy !== null}
                            onChange={(e) => handleTimeChange(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-xl text-sm bg-bg-base border border-border-input text-text-heading outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all duration-200 disabled:opacity-50"
                        />
                    </div>

                    {permission === 'denied' && (
                        <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed whitespace-pre-line">
                            <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                            إذن الإشعارات مرفوض. فعّله لهذا الموقع من إعدادات المتصفح (إعدادات الموقع ← الإشعارات) ثم أعد تحميل الصفحة.
                        </p>
                    )}

                    {enabled ? (
                        <button
                            onClick={handleDisable}
                            disabled={busy !== null}
                            className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-red-500/10 text-red-600 hover:bg-red-500/20 disabled:opacity-50"
                        >
                            <BellOff className="w-4 h-4" />
                            {busy === 'disable' ? 'جارٍ الإيقاف…' : 'إيقاف التذكير'}
                        </button>
                    ) : (
                        <button
                            onClick={handleEnable}
                            disabled={busy !== null}
                            className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-accent text-white hover:bg-accent/90 disabled:opacity-50"
                        >
                            <Bell className="w-4 h-4" />
                            {busy === 'enable' ? 'جارٍ التفعيل…' : 'تفعيل التذكير اليومي'}
                        </button>
                    )}

                    {enabled && (
                        <button
                            onClick={handleTest}
                            disabled={busy !== null}
                            className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 border border-border-input text-text-heading hover:bg-bg-hover disabled:opacity-50"
                        >
                            <Send className="w-4 h-4" />
                            {busy === 'test' ? 'جارٍ الإرسال…' : 'إرسال إشعار تجريبي'}
                        </button>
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
                        يُرسَل الإشعار يومياً في الوقت والتوقيت المحلي المحددين أعلاه. يُخزَّن وقت التذكير والسورة واشتراك الإشعار على الخادم لإرساله عند حلول الوقت.
                    </p>
                </>
            )}
        </div>
    );
}
