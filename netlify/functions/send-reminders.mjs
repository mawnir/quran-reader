import { getStore } from "@netlify/blobs";
import * as webpush from "web-push";
import { buildReminderPayload } from "../lib/reminder-payload.mjs";

const STORE_NAME = "push-subscriptions";
// Send when the reminder time has passed within this window (in the user's
// timezone). Tolerates delayed/missed cron runs; dedupe by lastSentDate
// ensures at most one reminder per local day.
const WINDOW_MINUTES = 65;

function configureVapid() {
  const publicKey =
    process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:quran-reader@example.com",
    publicKey,
    privateKey,
  );
  return true;
}

/** Current local date/time parts in the given IANA timezone. */
function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    today: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

function dueInfo(record, now = new Date()) {
  if (!record?.time || !record?.timeZone) return null;
  const [hours, minutes] = record.time.split(":").map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;

  let local;
  try {
    local = localParts(now, record.timeZone);
  } catch {
    return null; // invalid stored timezone
  }
  if (record.lastSentDate === local.today) return null;

  const diff = local.minutes - (hours * 60 + minutes);
  if (diff < 0 || diff >= WINDOW_MINUTES) return null;
  return local;
}

export default async () => {
  if (!configureVapid()) {
    console.error(
      "VAPID env vars missing (VAPID_PUBLIC_KEY/VITE_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY). Skipping reminders.",
    );
    return new Response("VAPID not configured", { status: 200 });
  }

  const store = getStore(STORE_NAME);
  const { blobs } = await store.list();
  let sent = 0;
  let pruned = 0;
  let failed = 0;

  for (const blob of blobs) {
    const record = await store.get(blob.key, { type: "json" }).catch(() => null);
    if (!record?.subscription) continue;

    const due = dueInfo(record);
    if (!due) continue;

    try {
      await webpush.sendNotification(
        record.subscription,
        JSON.stringify(buildReminderPayload(record.surah)),
        {
          TTL: 60 * 60,
          urgency: "high",
        },
      );
      record.lastSentDate = due.today;
      await store.setJSON(blob.key, record);
      sent += 1;
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await store.delete(blob.key).catch(() => {});
        pruned += 1;
      } else {
        failed += 1;
        console.error(`Reminder send failed for ${blob.key}:`, err?.statusCode, err?.message);
      }
    }
  }

  console.log(`send-reminders: checked=${blobs.length} sent=${sent} pruned=${pruned} failed=${failed}`);
  return new Response("ok", { status: 200 });
};

// Runs every minute (UTC); per-user timezone is applied above.
export const config = {
  schedule: "* * * * *",
};
