const STORAGE_KEY = 'quran-reader-reminder';
const SUBSCRIBE_ENDPOINT = '/.netlify/functions/push-subscribe';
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

export function reminderErrorMessage(error: unknown): string {
    const code = error instanceof Error ? error.message : '';
    switch (code) {
        case 'PERMISSION_DENIED':
            return 'تم رفض إذن الإشعارات. فعّل الإشعارات لهذا الموقع من إعدادات المتصفح ثم حاول مرة أخرى.';
        case 'PERMISSION_DISMISSED':
            return 'لم يتم منح إذن الإشعارات.';
        case 'PUSH_UNSUPPORTED':
            return 'الإشعارات غير مدعومة في هذا المتصفح. جرّب Chrome على Android.';
        case 'PUSH_NOT_CONFIGURED':
        case 'VAPID_NOT_CONFIGURED':
            return 'الإشعارات غير مُعدّة على الخادم بعد. أضف مفاتيح VAPID في إعدادات Netlify ثم أعد النشر.';
        case 'NOT_SUBSCRIBED':
            return 'لا يوجد اشتراك إشعارات حالي. فعّل التذكير أولاً.';
        default:
            return 'حدث خطأ أثناء الاتصال بالخادم. تحقق من الاتصال ثم حاول مرة أخرى.';
    }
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
    const res = await fetch(SUBSCRIBE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        const data = await res.json().catch(() => null);
        const serverError = (data as { error?: string } | null)?.error;
        throw new Error(serverError ?? `Request failed (${res.status})`);
    }
}

async function getOrCreateSubscription(): Promise<PushSubscription> {
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    if (existing) return existing;

    const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
    if (!publicKey) throw new Error('PUSH_NOT_CONFIGURED');

    return registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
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
    const registration = await navigator.serviceWorker.ready;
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
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('NOT_SUBSCRIBED');
    await postToServer({ action: 'test', subscription: subscription.toJSON(), surah });
}
