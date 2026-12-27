import { useState, useEffect } from 'react';
import { Bell, AlertCircle, Check, Plus, Pencil, Trash2 } from 'lucide-react';
import { ReminderEditor, type ReminderDraft } from './ReminderEditor';
import { formatReminderSchedule, formatReminderTarget } from '../utils/reminderFormat';
import {
    getReminderPrefs,
    isPushSupported,
    isPushConfigured,
    isSubscribed,
    enableReminder,
    disableReminder,
    updateReminder,
    resyncReminders,
    warmUpServiceWorker,
    createReminderId,
    reminderErrorMessage,
    REMINDER_CHANGED_EVENT,
    type Reminder,
    type ReminderPrefs,
} from '../utils/notifications';

type BusyAction = 'saving' | 'deleting' | null;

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
    const [showEditor, setShowEditor] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);

    useEffect(() => {
        // Start activating the service worker now so it is ready by save time.
        warmUpServiceWorker();
        let cancelled = false;
        (async () => {
            const isSub = await isSubscribed();
            if (cancelled) return;
            setSubscribed(isSub);
            setPermission(supported ? Notification.permission : 'default');
            // Self-heal: if a subscription exists, re-register its endpoint
            // (covers push-service endpoint rotation) with the current reminders.
            const stored = getReminderPrefs();
            if (isSub && stored.reminders.length > 0) {
                resyncReminders().catch(() => undefined);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [supported]);

    useEffect(() => {
        const onChanged = () => setPrefs(getReminderPrefs());
        window.addEventListener(REMINDER_CHANGED_EVENT, onChanged);
        return () => window.removeEventListener(REMINDER_CHANGED_EVENT, onChanged);
    }, []);

    const handleSave = async (draft: ReminderDraft) => {
        setBusy('saving');
        setError(null);
        setNotice(null);
        try {
            const current = getReminderPrefs();
            const reminder: Reminder = {
                id: editingId ?? createReminderId(),
                time: draft.time,
                surah: draft.surah,
                repeat: draft.repeat,
                days: draft.repeat === 'weekly' ? draft.days : [],
                date: draft.repeat === 'once' ? draft.date : null,
            };
            const nextReminders = editingId
                ? current.reminders.map((item) => (item.id === editingId ? reminder : item))
                : [...current.reminders, reminder];
            const nextPrefs: ReminderPrefs = { ...current, reminders: nextReminders };

            let saved: ReminderPrefs;
            if (subscribed) {
                saved = await updateReminder(nextPrefs);
            } else {
                saved = await enableReminder(nextPrefs);
                setSubscribed(true);
                setPermission(Notification.permission);
            }
            setPrefs(saved);
            setShowEditor(false);
            setEditingId(null);
            setNotice(editingId ? 'تم حفظ التعديل.' : 'تم إضافة التذكير.');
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
            const remaining = current.reminders.filter((item) => item.id !== id);

            let saved: ReminderPrefs;
            if (remaining.length === 0) {
                saved = await disableReminder();
                setSubscribed(false);
                setNotice('تم حذف آخر تذكير وإيقاف الإشعارات.');
            } else {
                saved = await updateReminder({ ...current, reminders: remaining });
                setNotice('تم حذف التذكير.');
            }
            setPrefs(saved);
            if (editingId === id) {
                setEditingId(null);
                setShowEditor(false);
            }
        } catch (err) {
            setError(reminderErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const startAdd = () => {
        setEditingId(null);
        setShowEditor(true);
        setError(null);
        setNotice(null);
    };

    const startEdit = (reminder: Reminder) => {
        setEditingId(reminder.id);
        setShowEditor(true);
        setError(null);
        setNotice(null);
    };

    const cancelEdit = () => {
        setShowEditor(false);
        setEditingId(null);
    };

    const editingReminder = editingId
        ? prefs.reminders.find((item) => item.id === editingId) ?? null
        : null;

    return (
        <div className="bg-bg-surface border border-border-subtle rounded-2xl px-4 py-4 space-y-4">
            <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-bg-hover flex items-center justify-center flex-shrink-0">
                    <Bell className="w-4 h-4 text-accent" />
                </div>
                <div>
                    <p className="text-sm font-medium text-text-heading">تذكيرات القراءة</p>
                    <p className="text-xs text-text-muted mt-0.5">
                        أضف أكثر من تذكير: يومي، أسبوعي، أو بتاريخ محدد، حتى لو كان التطبيق مغلقاً
                    </p>
                </div>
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
                    {prefs.reminders.length > 0 ? (
                        <div className="space-y-2">
                            {prefs.reminders.map((reminder) => (
                                <div
                                    key={reminder.id}
                                    className="flex items-center gap-2 rounded-xl border border-border-subtle bg-bg-base px-3 py-2.5"
                                >
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span
                                                dir="ltr"
                                                className="text-sm font-semibold text-text-heading tabular-nums"
                                            >
                                                {reminder.time}
                                            </span>
                                            <span className="text-xs px-2 py-0.5 rounded-full bg-bg-hover text-text-muted">
                                                {formatReminderSchedule(reminder)}
                                            </span>
                                        </div>
                                        <p className="text-xs text-text-muted mt-1 truncate">
                                            {formatReminderTarget(reminder.surah)}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => startEdit(reminder)}
                                        disabled={busy !== null}
                                        aria-label="تعديل التذكير"
                                        title="تعديل التذكير"
                                        className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-accent hover:bg-accent/10 transition-colors disabled:opacity-50 flex-shrink-0"
                                    >
                                        <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDelete(reminder.id)}
                                        disabled={busy !== null}
                                        aria-label="حذف التذكير"
                                        title="حذف التذكير"
                                        className="w-8 h-8 flex items-center justify-center rounded-lg text-red-500/80 hover:text-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-50 flex-shrink-0"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-xs text-text-muted leading-relaxed">
                            لا توجد تذكيرات بعد. أضف تذكيراً يومياً أو أسبوعياً أو بتاريخ محدد.
                        </p>
                    )}

                    {permission === 'denied' && (
                        <p className="flex items-start gap-1.5 text-xs text-red-500 leading-relaxed whitespace-pre-line">
                            <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                            إذن الإشعارات مرفوض. فعّله لهذا الموقع من إعدادات المتصفح (إعدادات الموقع ← الإشعارات) ثم أعد تحميل الصفحة.
                        </p>
                    )}

                    {showEditor ? (
                        <div className="rounded-xl border border-border-subtle bg-bg-base p-3">
                            <ReminderEditor
                                key={editingId ?? 'new'}
                                initial={
                                    editingReminder
                                        ? {
                                              time: editingReminder.time,
                                              surah: editingReminder.surah,
                                              repeat: editingReminder.repeat,
                                              days: editingReminder.days,
                                              date: editingReminder.date,
                                          }
                                        : undefined
                                }
                                showSurahSelect
                                submitLabel={editingReminder ? 'حفظ التعديلات' : 'إضافة التذكير'}
                                busy={busy === 'saving'}
                                onCancel={cancelEdit}
                                onSubmit={handleSave}
                            />
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={startAdd}
                            disabled={busy !== null}
                            className="w-full py-2.5 rounded-xl text-sm font-medium transition-colors duration-300 flex items-center justify-center gap-2 active:scale-95 bg-accent text-white hover:bg-accent/90 disabled:opacity-50"
                        >
                            <Plus className="w-4 h-4" />
                            إضافة تذكير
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
                        يُرسَل كل تذكير في الوقت المحلي المحدد له، سواء كان يومياً أو أسبوعياً أو بتاريخ محدد. تُخزَّن التذكيرات واشتراك الإشعارات على الخادم لإرسالها عند حلول وقتها.
                    </p>
                </>
            )}
        </div>
    );
}
