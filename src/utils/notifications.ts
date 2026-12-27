const STORAGE_KEY = 'quran-reader-reminder';
const SUBSCRIBE_ENDPOINT = '/api/push-subscribe';
export const REMINDER_CHANGED_EVENT = 'quran-reminder-changed';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ReminderRepeat = 'daily' | 'weekly' | 'once';

export interface ReminderSurah {
    /** Route slug used in the app, e.g. "al-kahf". */
    slug: string;
    /** Arabic surah name without the "سورة" prefix, e.g. "الكهف". */
    arabicName: string;
}

export interface Reminder {
    id: string;
    /** Reminder time, local to `ReminderPrefs.timeZone`, as "HH:mm". */
    time: string;
    /** Surah the reminder should point to, or null for a generic reminder. */
    surah: ReminderSurah | null;
    /** Daily, weekly on selected weekdays, or once on a specific date. */
    repeat: ReminderRepeat;
    /** Weekdays (0 = Sunday … 6 = Saturday); used when repeat is "weekly". */
    days: number[];
    /** Local date "YYYY-MM-DD"; used when repeat is "once". */
    date: string | null;
}

export interface ReminderPrefs {
    /** IANA timezone name, e.g. "Africa/Casablanca". */
    timeZone: string;
    reminders: Reminder[];
}

const DEFAULT_TIME = '20:00';

function deviceTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

export function createReminderId(): string {
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
    } catch {
        // Fall back to a timestamp-based id below.
    }
    return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isValidDateString(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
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

function parseStoredReminder(value: unknown): Reminder | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
    if (typeof raw.time !== 'string' || !TIME_RE.test(raw.time)) return null;

    const repeat: ReminderRepeat =
        raw.repeat === 'weekly' || raw.repeat === 'once' ? raw.repeat : 'daily';

    let days: number[] = [];
    if (repeat === 'weekly') {
        if (!Array.isArray(raw.days)) return null;
        days = Array.from(
            new Set(
                raw.days.filter(
                    (day): day is number =>
                        typeof day === 'number' &&
                        Number.isInteger(day) &&
                        day >= 0 &&
                        day <= 6,
                ),
            ),
        ).sort((a, b) => a - b);
        if (days.length === 0) return null;
    }

    let date: string | null = null;
    if (repeat === 'once') {
        if (!isValidDateString(raw.date)) return null;
        date = raw.date;
    }

    return {
        id: raw.id,
        time: raw.time,
        surah: parseSurah(raw.surah),
        repeat,
        days,
        date,
    };
}

export function getReminderPrefs(): ReminderPrefs {
    const fallbackTimeZone = deviceTimeZone();
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { timeZone: fallbackTimeZone, reminders: [] };

        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const timeZone =
            typeof parsed.timeZone === 'string' && parsed.timeZone
                ? parsed.timeZone
                : fallbackTimeZone;

        if (Array.isArray(parsed.reminders)) {
            const seen = new Set<string>();
            const reminders: Reminder[] = [];
            for (const item of parsed.reminders) {
                const reminder = parseStoredReminder(item);
                if (!reminder || seen.has(reminder.id)) continue;
                seen.add(reminder.id);
                reminders.push(reminder);
            }
            return { timeZone, reminders };
        }

        // Migrate the old single daily reminder shape:
        // { enabled, time, timeZone, surah }
        if (parsed.enabled === true) {
            const legacy = parseStoredReminder({
                id: 'legacy-reminder',
                time: typeof parsed.time === 'string' ? parsed.time : DEFAULT_TIME,
                surah: parsed.surah,
                repeat: 'daily',
                days: [],
                date: null,
            });
            if (legacy) return { timeZone, reminders: [legacy] };
        }

        return { timeZone, reminders: [] };
    } catch {
        return { timeZone: fallbackTimeZone, reminders: [] };
    }
}

export function saveReminderPrefs(prefs: ReminderPrefs): void {
    localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
            version: 2,
            timeZone: prefs.timeZone,
            reminders: prefs.reminders,
        }),
    );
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
        case 'NETWORK_TIMEOUT':
            message = 'انتهت مهلة الاتصال بالخادم. تحقق من الشبكة ثم حاول مرة أخرى.';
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
        case 'INVALID_REMINDERS':
        case 'TOO_MANY_REMINDERS':
            message = 'بيانات التذكير غير صالحة. أعد اختيار الوقت والتاريخ والسورة ثم حاول مرة أخرى.';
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
        // Service workers and push require a secure context (HTTPS or localhost).
        window.isSecureContext &&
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

function withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    onTimeout: () => Error,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(onTimeout()), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
    });
}

const API_TIMEOUT_MS = 15000;
const SW_TIMEOUT_MS = 8000;

async function postToServer(body: unknown): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
        res = await fetch(SUBSCRIBE_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        text = await res.text();
    } catch (err) {
        if (controller.signal.aborted) {
            throw codedError('NETWORK_TIMEOUT', `timed out after ${API_TIMEOUT_MS}ms`);
        }
        throw codedError('NETWORK_ERROR', err instanceof Error ? err.message : err);
    } finally {
        clearTimeout(timer);
    }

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

const SW_ACTIVATION_TIMEOUT_MS = 60000;

function registrationState(reg: ServiceWorkerRegistration): string {
    const state = (worker: ServiceWorker | null) => worker?.state ?? 'none';
    return (
        `scope=${reg.scope} active=${state(reg.active)} ` +
        `installing=${state(reg.installing)} waiting=${state(reg.waiting)}`
    );
}

/** Resolve once the registration has an active worker (first install precaches assets, which can take a while). */
function waitForActiveWorker(reg: ServiceWorkerRegistration): Promise<void> {
    if (reg.active) return Promise.resolve();
    // Nudge a waiting worker to take over (handled in src/sw.ts).
    reg.waiting?.postMessage({ type: 'SKIP_WAITING' });

    return new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let poll: ReturnType<typeof setInterval> | undefined;
        const cleanup = () => {
            if (timer !== undefined) clearTimeout(timer);
            if (poll !== undefined) clearInterval(poll);
        };
        const finish = () => {
            cleanup();
            resolve();
        };
        const fail = () => {
            cleanup();
            reject(
                codedError(
                    'SW_UNAVAILABLE',
                    `service worker did not activate within ${SW_ACTIVATION_TIMEOUT_MS}ms (${registrationState(reg)})`,
                ),
            );
        };

        const watchWorker = (worker: ServiceWorker | null) => {
            if (!worker) return;
            if (worker.state === 'activated') {
                finish();
                return;
            }
            worker.addEventListener('statechange', () => {
                if (reg.active || worker.state === 'activated') finish();
                else if (worker.state === 'redundant') fail();
            });
        };

        watchWorker(reg.installing);
        watchWorker(reg.waiting);
        reg.addEventListener('updatefound', () => watchWorker(reg.installing));

        // No worker in flight (e.g. a previous install failed): fetch a fresh one.
        if (!reg.active && !reg.installing && !reg.waiting) {
            void reg.update().catch(() => undefined);
        }

        // Poll as a fallback in case a statechange event is missed.
        poll = setInterval(() => {
            if (reg.active) finish();
        }, 500);
        timer = setTimeout(fail, SW_ACTIVATION_TIMEOUT_MS);
    });
}

let registrationPromise: Promise<ServiceWorkerRegistration> | null = null;

/**
 * Get the service worker registration, registering /sw.js ourselves if the
 * auto-registration script has not run yet, and waiting for it to activate.
 * `navigator.serviceWorker.ready` alone can pend indefinitely on this path.
 */
async function getRegistration(): Promise<ServiceWorkerRegistration> {
    registrationPromise ??= (async () => {
        let reg: ServiceWorkerRegistration | undefined;
        try {
            reg = await navigator.serviceWorker.getRegistration('/');
        } catch {
            reg = undefined;
        }
        if (!reg) {
            reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        }
        await waitForActiveWorker(reg);
        return reg;
    })().catch((err: unknown) => {
        registrationPromise = null;
        if (err instanceof Error && err.message === 'SW_UNAVAILABLE') throw err;
        const detail =
            err instanceof DOMException && err.name === 'SecurityError'
                ? `${err.message} (service workers require HTTPS or localhost)`
                : err instanceof Error
                  ? err.message
                  : String(err);
        throw codedError('SW_UNAVAILABLE', detail);
    });
    return registrationPromise;
}

/** Existing registration without registering or waiting (safe for status checks). */
async function getExistingRegistration(): Promise<ServiceWorkerRegistration | null> {
    try {
        return (await navigator.serviceWorker.getRegistration('/')) ?? null;
    } catch {
        return null;
    }
}

/** Start (or join) service worker registration/activation in the background. */
export function warmUpServiceWorker(): void {
    if (!isPushSupported()) return;
    void getRegistration().catch(() => undefined);
}

function subscriptionKeyMatches(subscription: PushSubscription, publicKey: string): boolean {
    const key = subscription.options?.applicationServerKey;
    if (!key) return true; // Unknown key: keep the existing subscription.
    const expected = urlBase64ToUint8Array(publicKey);
    const actual = new Uint8Array(key);
    return actual.length === expected.length && expected.every((byte, i) => byte === actual[i]);
}

async function getOrCreateSubscription(): Promise<PushSubscription> {
    const registration = await getRegistration();

    let existing: PushSubscription | null;
    try {
        existing = await withTimeout(
            registration.pushManager.getSubscription(),
            SW_TIMEOUT_MS,
            () => codedError('SW_UNAVAILABLE', 'timed out reading push subscription'),
        );
    } catch (err) {
        if (err instanceof Error && err.message === 'SW_UNAVAILABLE') throw err;
        throw codedError('SW_UNAVAILABLE', err instanceof Error ? err.message : err);
    }

    const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
    if (existing) {
        // A subscription created under a previous VAPID public key can never
        // receive sends signed with the current private key (the push service
        // rejects them), so drop it and re-subscribe with the current key.
        if (!publicKey || subscriptionKeyMatches(existing, publicKey)) return existing;
        await existing.unsubscribe().catch(() => undefined);
    }

    if (!publicKey) throw codedError('PUSH_NOT_CONFIGURED');

    try {
        return await withTimeout(
            registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey),
            }),
            20000,
            () => codedError('PUSH_SUBSCRIBE_FAILED', 'timed out subscribing to push'),
        );
    } catch (err) {
        if (err instanceof Error && err.message === 'PUSH_SUBSCRIBE_FAILED') throw err;
        throw codedError('PUSH_SUBSCRIBE_FAILED', err instanceof Error ? err.message : err);
    }
}

function withDeviceTimeZone(prefs: ReminderPrefs): ReminderPrefs {
    return {
        timeZone: deviceTimeZone(),
        reminders: prefs.reminders,
    };
}

function serializeReminders(prefs: ReminderPrefs) {
    return prefs.reminders.map((reminder) => ({
        id: reminder.id,
        time: reminder.time,
        timeZone: prefs.timeZone,
        surah: reminder.surah,
        repeat: reminder.repeat,
        days: reminder.repeat === 'weekly' ? reminder.days : [],
        date: reminder.repeat === 'once' ? reminder.date : null,
    }));
}

/**
 * Ask for notification permission (must be called from a user click),
 * subscribe to push, and register/update all reminders server-side.
 */
export async function enableReminder(prefs: ReminderPrefs): Promise<ReminderPrefs> {
    if (!isPushSupported()) throw new Error('PUSH_UNSUPPORTED');
    if (!isPushConfigured()) throw new Error('PUSH_NOT_CONFIGURED');

    const permission = await withTimeout(
        Notification.requestPermission(),
        60000,
        () => codedError('PERMISSION_DISMISSED', 'timed out waiting for notification permission'),
    );
    if (permission === 'denied') throw new Error('PERMISSION_DENIED');
    if (permission !== 'granted') throw new Error('PERMISSION_DISMISSED');

    const subscription = await getOrCreateSubscription();
    const next = withDeviceTimeZone(prefs);
    await postToServer({
        subscription: subscription.toJSON(),
        reminders: serializeReminders(next),
    });
    saveReminderPrefs(next);
    return next;
}

async function getExistingSubscription(
    registration: ServiceWorkerRegistration,
): Promise<PushSubscription | null> {
    try {
        return await withTimeout(
            registration.pushManager.getSubscription(),
            SW_TIMEOUT_MS,
            () => codedError('SW_UNAVAILABLE', 'timed out reading push subscription'),
        );
    } catch (err) {
        if (err instanceof Error && err.message === 'SW_UNAVAILABLE') throw err;
        throw codedError('SW_UNAVAILABLE', err instanceof Error ? err.message : err);
    }
}

/** Re-send the current subscription + full reminder list to the server. */
export async function updateReminder(prefs: ReminderPrefs): Promise<ReminderPrefs> {
    const registration = await getRegistration();
    const hadSubscription = await getExistingSubscription(registration);
    if (!hadSubscription) throw new Error('NOT_SUBSCRIBED');
    // Re-subscribes if the existing subscription uses a stale VAPID key.
    const subscription = await getOrCreateSubscription();
    const next = withDeviceTimeZone(prefs);
    await postToServer({
        subscription: subscription.toJSON(),
        reminders: serializeReminders(next),
    });
    saveReminderPrefs(next);
    return next;
}

/**
 * Re-register the current subscription with the reminders already in storage.
 * Used for self-healing without overwriting newer local edits.
 */
export async function resyncReminders(): Promise<void> {
    const registration = await getRegistration();
    const existing = await getExistingSubscription(registration);
    if (!existing) return;
    // Re-subscribes if the existing subscription uses a stale VAPID key, so
    // simply opening Settings heals a subscription the server cannot send to.
    const subscription = await getOrCreateSubscription();
    const current = getReminderPrefs();
    if (current.reminders.length === 0) return;
    const next = withDeviceTimeZone(current);
    await postToServer({
        subscription: subscription.toJSON(),
        reminders: serializeReminders(next),
    });
}

export async function isSubscribed(): Promise<boolean> {
    if (!isPushSupported()) return false;
    try {
        const registration = await getExistingRegistration();
        if (!registration) return false;
        return Boolean(await getExistingSubscription(registration));
    } catch {
        return false;
    }
}

/** Remove every reminder and unsubscribe from Web Push. */
export async function disableReminder(): Promise<ReminderPrefs> {
    const current = getReminderPrefs();
    const disabled: ReminderPrefs = {
        timeZone: current.timeZone,
        reminders: [],
    };

    if (isPushSupported()) {
        try {
            const registration = await getExistingRegistration();
            const subscription = registration
                ? await getExistingSubscription(registration)
                : null;
            if (subscription) {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
                try {
                    await fetch(SUBSCRIBE_ENDPOINT, {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ endpoint: subscription.endpoint }),
                        signal: controller.signal,
                    });
                } catch {
                    // Ignore server cleanup failures.
                } finally {
                    clearTimeout(timer);
                }
                await withTimeout(
                    subscription.unsubscribe(),
                    10000,
                    () => codedError('SW_UNAVAILABLE', 'timed out unsubscribing'),
                ).catch(() => undefined);
            }
        } catch {
            // Still clear reminders locally even if cleanup fails.
        }
    }
    saveReminderPrefs(disabled);
    return disabled;
}
