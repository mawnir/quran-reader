export const DEFAULT_PAYLOAD = {
  title: "القرآن الكريم",
  body: "حان وقت قراءة القرآن. افتح المصحف وتابع تلاوتك.",
  tag: "daily-reminder",
  url: "/",
};

export const TEST_PAYLOAD = {
  title: "القرآن الكريم",
  body: "هذا إشعار تجريبي. التذكير اليومي يعمل بنجاح.",
  tag: "test-reminder",
  url: "/",
};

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

export function buildReminderPayload(surah, { test = false } = {}) {
  const valid =
    surah &&
    typeof surah === "object" &&
    typeof surah.slug === "string" &&
    /^[a-z0-9-]{1,60}$/.test(surah.slug) &&
    typeof surah.arabicName === "string" &&
    surah.arabicName.trim().length > 0;

  if (!valid) return test ? TEST_PAYLOAD : DEFAULT_PAYLOAD;

  return {
    title: "القرآن الكريم",
    body: test
      ? `هذا إشعار تجريبي لتذكير قراءة سورة ${surah.arabicName}.`
      : `حان وقت قراءة سورة ${surah.arabicName}`,
    tag: test ? "test-reminder" : "daily-reminder",
    url: `/${surah.slug}/1`,
  };
}
