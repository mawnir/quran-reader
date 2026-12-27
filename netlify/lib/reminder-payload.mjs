export const DEFAULT_PAYLOAD = {
  title: "القرآن الكريم",
  body: "حان وقت قراءة القرآن. افتح المصحف وتابع تلاوتك.",
  tag: "daily-reminder",
  url: "/",
};

export const MAX_REMINDERS = 50;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidTime(time) {
  return typeof time === "string" && TIME_RE.test(time);
}

export function isValidTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function isValidReminderDate(date) {
  if (typeof date !== "string" || !DATE_RE.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** Validate surah input from the client: null/undefined means a generic reminder. */
export function parseSurahInput(value) {
  if (value === null || value === undefined) return { ok: true, surah: null };
  if (typeof value !== "object") return { ok: false };
  const slug = typeof value.slug === "string" ? value.slug.trim() : "";
  const arabicName = typeof value.arabicName === "string" ? value.arabicName.trim() : "";
  if (!/^[a-z0-9-]{1,60}$/.test(slug) || !arabicName || arabicName.length > 80) {
    return { ok: false };
  }
  return { ok: true, surah: { slug, arabicName } };
}

/**
 * Validate one reminder from the client.
 * Shape: { id, time, timeZone, surah, repeat, days, date }
 */
export function parseReminderInput(value) {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "INVALID_REMINDERS" };
  }

  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!ID_RE.test(id)) {
    return { ok: false, error: "INVALID_REMINDERS" };
  }
  if (!isValidTime(value.time)) {
    return { ok: false, error: "INVALID_TIME" };
  }
  if (!isValidTimeZone(value.timeZone)) {
    return { ok: false, error: "INVALID_TIMEZONE" };
  }

  const surahParsed = parseSurahInput(value.surah);
  if (!surahParsed.ok) {
    return { ok: false, error: "INVALID_SURAH" };
  }

  const repeat = value.repeat === undefined ? "daily" : value.repeat;
  if (repeat !== "daily" && repeat !== "weekly" && repeat !== "once") {
    return { ok: false, error: "INVALID_REMINDERS" };
  }

  let days = [];
  let date = null;

  if (repeat === "weekly") {
    if (!Array.isArray(value.days) || value.days.length === 0 || value.days.length > 7) {
      return { ok: false, error: "INVALID_REMINDERS" };
    }
    const unique = new Set();
    for (const day of value.days) {
      if (!Number.isInteger(day) || day < 0 || day > 6) {
        return { ok: false, error: "INVALID_REMINDERS" };
      }
      unique.add(day);
    }
    if (unique.size === 0) {
      return { ok: false, error: "INVALID_REMINDERS" };
    }
    days = [...unique].sort((a, b) => a - b);
  }

  if (repeat === "once") {
    if (!isValidReminderDate(value.date)) {
      return { ok: false, error: "INVALID_REMINDERS" };
    }
    date = value.date;
  }

  return {
    ok: true,
    reminder: {
      id,
      time: value.time,
      timeZone: value.timeZone,
      surah: surahParsed.surah,
      repeat,
      days,
      date,
    },
  };
}

/**
 * Return the reminders stored in a blob record. Supports the legacy single
 * daily reminder shape: { time, timeZone, surah, lastSentDate }.
 */
export function normalizeStoredReminders(record) {
  if (!record || typeof record !== "object") return [];

  if (Array.isArray(record.reminders)) {
    return record.reminders
      .filter((reminder) => reminder && typeof reminder === "object")
      .map((reminder, index) => ({
        ...reminder,
        id:
          typeof reminder.id === "string" && reminder.id
            ? reminder.id
            : `reminder-${index + 1}`,
        timeZone:
          typeof reminder.timeZone === "string" && reminder.timeZone
            ? reminder.timeZone
            : record.timeZone,
        repeat:
          reminder.repeat === "weekly" || reminder.repeat === "once"
            ? reminder.repeat
            : "daily",
        days: Array.isArray(reminder.days) ? reminder.days : [],
        date: typeof reminder.date === "string" ? reminder.date : null,
        lastSentDate:
          typeof reminder.lastSentDate === "string" ? reminder.lastSentDate : null,
      }));
  }

  if (typeof record.time === "string" && typeof record.timeZone === "string") {
    return [
      {
        id: "legacy-reminder",
        time: record.time,
        timeZone: record.timeZone,
        surah: record.surah ?? null,
        repeat: "daily",
        days: [],
        date: null,
        lastSentDate: typeof record.lastSentDate === "string" ? record.lastSentDate : null,
      },
    ];
  }

  return [];
}

export function buildReminderPayload(surah, reminderId) {
  const tag =
    typeof reminderId === "string" && reminderId
      ? `reminder-${reminderId}`
      : DEFAULT_PAYLOAD.tag;
  const valid =
    surah &&
    typeof surah === "object" &&
    typeof surah.slug === "string" &&
    /^[a-z0-9-]{1,60}$/.test(surah.slug) &&
    typeof surah.arabicName === "string" &&
    surah.arabicName.trim().length > 0;

  if (!valid) return { ...DEFAULT_PAYLOAD, tag };

  return {
    title: "القرآن الكريم",
    body: `حان وقت قراءة سورة ${surah.arabicName}`,
    tag,
    url: `/${surah.slug}/1`,
  };
}
