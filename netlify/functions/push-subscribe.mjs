import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import {
  MAX_REMINDERS,
  normalizeStoredReminders,
  parseReminderInput,
} from "../lib/reminder-payload.mjs";

const STORE_NAME = "push-subscriptions";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function endpointKey(endpoint) {
  return crypto.createHash("sha256").update(endpoint).digest("hex");
}

function isValidSubscription(sub) {
  return Boolean(
    sub &&
      typeof sub.endpoint === "string" &&
      sub.endpoint.startsWith("https://") &&
      sub.keys &&
      typeof sub.keys.p256dh === "string" &&
      sub.keys.p256dh.length > 0 &&
      typeof sub.keys.auth === "string" &&
      sub.keys.auth.length > 0,
  );
}

export const config = {
  path: "/api/push-subscribe",
};

export default async (req) => {
  const store = getStore(STORE_NAME);

  // Health check: open this URL in a browser to confirm the function is deployed.
  // `vapidConfigured` mirrors send-reminders.mjs: without both keys set in the
  // Netlify function environment, reminders are stored but never sent.
  if (req.method === "GET") {
    const vapidConfigured = Boolean(
      (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY) &&
        process.env.VAPID_PRIVATE_KEY,
    );
    return json({ ok: true, service: "push-subscribe", vapidConfigured });
  }

  if (req.method === "DELETE") {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ error: "INVALID_JSON" }, 400);
    }
    if (!body?.endpoint || typeof body.endpoint !== "string") {
      return json({ error: "INVALID_ENDPOINT" }, 400);
    }
    await store.delete(endpointKey(body.endpoint));
    return json({ ok: true });
  }

  if (req.method !== "POST") {
    return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "INVALID_JSON" }, 400);
  }

  if (!isValidSubscription(body?.subscription)) {
    return json({ error: "INVALID_SUBSCRIPTION" }, 400);
  }

  // Accept the current { reminders: [...] } shape and the legacy single
  // daily reminder shape { time, timeZone, surah } for older clients.
  let rawReminders;
  if (Array.isArray(body?.reminders)) {
    rawReminders = body.reminders;
  } else if (typeof body?.time === "string") {
    rawReminders = [
      {
        id: "legacy-reminder",
        time: body.time,
        timeZone: body.timeZone,
        surah: body.surah ?? null,
        repeat: "daily",
        days: [],
        date: null,
      },
    ];
  } else {
    return json({ error: "INVALID_REMINDERS" }, 400);
  }

  if (rawReminders.length > MAX_REMINDERS) {
    return json({ error: "TOO_MANY_REMINDERS" }, 400);
  }

  const parsedReminders = [];
  const seenIds = new Set();
  for (const raw of rawReminders) {
    const parsed = parseReminderInput(raw);
    if (!parsed.ok) {
      return json({ error: parsed.error }, 400);
    }
    if (seenIds.has(parsed.reminder.id)) {
      return json({ error: "INVALID_REMINDERS" }, 400);
    }
    seenIds.add(parsed.reminder.id);
    parsedReminders.push(parsed.reminder);
  }

  const key = endpointKey(body.subscription.endpoint);
  const existing = await store.get(key, { type: "json" }).catch(() => null);
  const previousById = new Map(
    normalizeStoredReminders(existing).map((reminder) => [
      reminder.id,
      reminder.lastSentDate ?? null,
    ]),
  );

  const reminders = parsedReminders.map((reminder) => ({
    ...reminder,
    lastSentDate: previousById.get(reminder.id) ?? null,
  }));

  await store.setJSON(key, {
    subscription: body.subscription,
    reminders,
    updatedAt: new Date().toISOString(),
  });
  return json({ ok: true });
};
