const STORAGE_KEY = 'quran-reader-reminder';
const SUBSCRIBE_ENDPOINT = '/api/push-subscribe';
export const REMINDER_CHANGED_EVENT = 'quran-reminder-changed';

export interface ReminderSurah {
    /** Route slug used in the app, e.g. "al-kahf". */
    slug: string;
    /** Arabic surah name without the "سورة" prefix, e.g. "الكهف". */
    arabicName: string;
}

export interface ReminderPrefs {
    enabled: boolean;
    /** Daily reminder time, local to `timeZone`, as "HH:mm". */
    time: string;
    /** IANA timezone name, e.g. "Africa/Casablanca". */
    timeZone: string;
    /** Surah the reminder should point to, or null for a generic reminder. */
    surah: ReminderSurah | null;
}

const DEFAULT_TIME = '20:00';

function deviceTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

function parseSurah(value: unknown): ReminderSurah | null {
    if (!value || typeof value !== 'object') return null;
    const { slug, arabicName } = value as Partial<ReminderSurah>;
    if (
        typeof slug !== 'string' ||
        !/^[a-z0-9-]{1,60}$/.test(slug) ||
        typeof arabicName !== 'string' ||
        arabicName.trim().length === 0
    ) {
        return null;
    }
    return { slug, arabicName: arabicName.trim() };
}

export function getReminderPrefs(): ReminderPrefs {
    const fallback: ReminderPrefs = {
        enabled: false,
        time: DEFAULT_TIME,
        timeZone: deviceTimeZone(),
        surah: null,
    };
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as Partial<ReminderPrefs>;
        return {
            enabled: Boolean(parsed.enabled),
            time: parsed.time && /^\d{2}:\d{2}$/.test(parsed.time) ? parsed.time : DEFAULT_TIME,
            timeZone: parsed.timeZone || fallback.timeZone,
            surah: parseSurah(parsed.surah),
        };
    } catch {
        return fallback;
    }
}

export function saveReminderPrefs(prefs: ReminderPrefs): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(REMINDER_CHANGED_EVENT));
    }
}

function codedError(code: string, details?: unknown): Error {
    const error = new Error(code);
    if (details !== undefined) {
        (error as Error & { details?: string }).details = String(details);
    }
    return error;
}

/** Technical details, shown under the error so failures are diagnosable. */
export function reminderErrorDetails(error: unknown): string | null {
    const details = (error as Error & { details?: string } | null)?.details;
    return details || null;
}

export function reminderErrorMessage(error: unknown): string {
    const code = error instanceof Error ? error.message : '';
    const detail = reminderErrorDetails(error);
    const suffix = detail ? `\nالتفاصيل: ${detail}` : '';

    let message: string;
    switch (code) {
        case 'PERMISSION_DENIED':
            message = 'تم رفض إذن الإشعارات. فعّل الإشعارات لهذا الموقع من إعدادات المتصفح ثم حاول مرة أخرى.';
            break;
        case 'PERMISSION_DISMISSED':
            message = 'لم يتم منح إذن الإشعارات.';
            break;
        case 'PUSH_UNSUPPORTED':
            message = 'الإشعارات غير مدعومة في هذا المتصفح. جرّب Chrome على Android.';
            break;
        case 'PUSH_NOT_CONFIGURED':
        case 'VAPID_NOT_CONFIGURED':
            message = 'الإشعارات غير مُعدّة على الخادم بعد. أضف مفاتيح VAPID في إعدادات Netlify ثم أعد النشر.';
            break;
        case 'NOT_SUBSCRIBED':
            message = 'لا يوجد اشتراك إشعارات حالي. فعّل التذكير أولاً.';
            break;
        case 'NETWORK_ERROR':
            message = 'تعذر الاتصال بالخادم. تحقق من الشبكة ثم حاول مرة أخرى.';
            break;
        case 'PUSH_SUBSCRIBE_FAILED':
            message = 'فشل الاشتراك في الإشعارات. تحقق من مفتاح VAPID العام المستخدم في البناء.';
            break;
        case 'SW_UNAVAILABLE':
            message = 'عامل الخدمة (service worker) غير جاهز. أعد تحميل الصفحة ثم حاول مرة أخرى.';
            break;
        case 'INVALID_SUBSCRIPTION':
            message = 'بيانات الاشتراك غير صالحة. أعد تفعيل التذكير من البداية.';
            break;
        case 'INVALID_TIME':
        case 'INVALID_TIMEZONE':
        case 'INVALID_SURAH':
            message = 'بيانات التذكير غير صالحة. أعد اختيار الوقت والسورة ثم حاول مرة أخرى.';
            break;
        case 'SUBSCRIPTION_EXPIRED':
            message = 'انتهى اشتراك الإشعارات. أعد تفعيل التذكير.';
            break;
        case 'PUSH_SEND_FAILED':
            message = 'فشل إرسال الإشعار من الخادم. راجع سجلات الدالة على Netlify.';
            break;
        case 'HTTP_404':
        case 'HTTP_405':
            message = 'نقطة API غير موجودة. تأكد من نشر دوال Netlify وأن إعادة التوجيه /api/* مفعّلة.';
            break;
        case 'HTTP_500':
        case 'HTTP_502':
        case 'HTTP_503':
            message = 'خطأ داخلي في الخادم. راجع سجلات الدالة push-subscribe على Netlify.';
            break;
        case 'NON_JSON_RESPONSE':
            message = 'الخادم أعاد صفحة بدلاً من استجابة API. راجع إعدادات إعادة التوجيه على Netlify.';
            break;
        case 'VAPID_SERVER_ERROR':
            message = 'خطأ في مفاتيح VAPID على الخادم. راجع متغيرات البيئة في Netlify.';
            break;
        default:
            message = `استجابة غير متوقعة من الخادم (${code}). راجع سجلات الدالة على Netlify.`;
            break;
    }
    return message + suffix;
}

export function isPushSupported(): boolean {
    return (
        'window' in globalThis &&
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window
    );
}

/** Varies only if the build was made without VITE_VAPID_PUBLIC_KEY. */
export function isPushConfigured(): boolean {
    return Boolean(import.meta.env.VITE_VAPID_PUBLIC_KEY);
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
    for (let i = 0; i < rawData.length; i++) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

async function postToServer(body: unknown): Promise<void> {
    let res: Response;
    try {
        res = await fetch(SUBSCRIBE_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (err) {
        throw codedError('NETWORK_ERROR', err instanceof Error ? err.message : err);
    }

    const text = await res.text().catch(() => '');
    let data: { ok?: boolean; error?: string } | null = null;
    try {
        data = JSON.parse(text) as { ok?: boolean; error?: string };
    } catch {
        // Non-JSON (usually an HTML error page or a SPA rewrite).
    }

    if (!res.ok || !data?.ok) {
        const code =
            data?.error ??
            (data || res.status >= 500 ? `HTTP_${res.status}` : 'NON_JSON_RESPONSE');
        throw codedError(code, `status=${res.status} body=${text.slice(0, 300)}`);
    }
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
    try {
        return await navigator.serviceWorker.ready;
    } catch (err) {
        throw codedError('SW_UNAVAILABLE', err instanceof Error ? err.message : err);
    }
}

async function getOrCreateSubscription(): Promise<PushSubscription> {
    const registration = await getRegistration();

    let existing: PushSubscription | null;
    try {
        existing = await registration.pushManager.getSubscription();
    } catch (err) {
        throw codedError('SW_UNAVAILABLE', err instanceof Error ? err.message : err);
    }
    if (existing) return existing;

    const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
    if (!publicKey) throw codedError('PUSH_NOT_CONFIGURED');

    try {
        return await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
    } catch (err) {
        throw codedError('PUSH_SUBSCRIBE_FAILED', err instanceof Error ? err.message : err);
    }
}

/**
 * Ask for notification permission (must be called from a user click),
 * subscribe to push, and register/update the daily reminder server-side.
 */
export async function enableReminder(prefs: Pick<ReminderPrefs, 'time' | 'surah'>): Promise<ReminderPrefs> {
    if (!isPushSupported()) throw new Error('PUSH_UNSUPPORTED');
    if (!isPushConfigured()) throw new Error('PUSH_NOT_CONFIGURED');

    const permission = await Notification.requestPermission();
    if (permission === 'denied') throw new Error('PERMISSION_DENIED');
    if (permission !== 'granted') throw new Error('PERMISSION_DISMISSED');

    const subscription = await getOrCreateSubscription();
    const next: ReminderPrefs = {
        enabled: true,
        time: prefs.time,
        timeZone: deviceTimeZone(),
        surah: prefs.surah,
    };
    await postToServer({
        subscription: subscription.toJSON(),
        time: next.time,
        timeZone: next.timeZone,
        surah: next.surah,
    });
    saveReminderPrefs(next);
    return next;
}

/** Re-send the current subscription + prefs (time, surah) to the server. */
export async function updateReminder(prefs: ReminderPrefs): Promise<void> {
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('NOT_SUBSCRIBED');
    await postToServer({
        subscription: subscription.toJSON(),
        time: prefs.time,
        timeZone: prefs.timeZone,
        surah: prefs.surah,
    });
    saveReminderPrefs(prefs);
}

export async function isSubscribed(): Promise<boolean> {
    if (!isPushSupported()) return false;
    try {
        const registration = await navigator.serviceWorker.ready;
        return Boolean(await registration.pushManager.getSubscription());
    } catch {
        return false;
    }
}

export async function disableReminder(): Promise<ReminderPrefs> {
    const prefs = getReminderPrefs();
    const disabled: ReminderPrefs = { ...prefs, enabled: false };

    if (isPushSupported()) {
        try {
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.getSubscription();
            if (subscription) {
                await fetch(SUBSCRIBE_ENDPOINT, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ endpoint: subscription.endpoint }),
                }).catch(() => undefined);
                await subscription.unsubscribe();
            }
        } catch {
            // Still mark disabled locally even if cleanup fails.
        }
    }
    saveReminderPrefs(disabled);
    return disabled;
}

/** Send a real push through the server, to verify the full pipeline on-device. */
export async function sendTestNotification(surah: ReminderSurah | null = null): Promise<void> {
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('NOT_SUBSCRIBED');
    await postToServer({ action: 'test', subscription: subscription.toJSON(), surah });
}
