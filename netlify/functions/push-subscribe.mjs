import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import * as webpush from "web-push";
import { buildReminderPayload, parseSurahInput } from "../lib/reminder-payload.mjs";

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

function isValidTime(time) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time || "");
}

function isValidTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Returns false when the VAPID env vars are not set on Netlify yet. */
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

async function sendPush(subscription, payload) {
  await webpush.sendNotification(subscription, JSON.stringify(payload), {
    TTL: 60 * 60,
    urgency: "high",
  });
}

export const config = {
  path: "/api/push-subscribe",
};

export default async (req) => {
  const store = getStore(STORE_NAME);

  // Health check: open this URL in a browser to confirm the function is deployed.
  if (req.method === "GET") {
    return json({ ok: true, service: "push-subscribe" });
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

  const surahParsed = parseSurahInput(body?.surah);

  if (body?.action === "test") {
    if (!isValidSubscription(body.subscription)) {
      return json({ error: "INVALID_SUBSCRIPTION" }, 400);
    }
    if (!surahParsed.ok) {
      return json({ error: "INVALID_SURAH" }, 400);
    }
    if (!configureVapid()) {
      return json({ error: "VAPID_NOT_CONFIGURED" }, 500);
    }
    try {
      await sendPush(body.subscription, buildReminderPayload(surahParsed.surah, { test: true }));
      return json({ ok: true });
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await store.delete(endpointKey(body.subscription.endpoint)).catch(() => {});
        return json({ error: "SUBSCRIPTION_EXPIRED" }, 410);
      }
      console.error("Test push failed:", err);
      return json({ error: "PUSH_SEND_FAILED" }, 502);
    }
  }

  // Subscribe / update reminder time + surah for an endpoint.
  if (!isValidSubscription(body?.subscription)) {
    return json({ error: "INVALID_SUBSCRIPTION" }, 400);
  }
  if (!isValidTime(body.time)) {
    return json({ error: "INVALID_TIME" }, 400);
  }
  if (!isValidTimeZone(body.timeZone)) {
    return json({ error: "INVALID_TIMEZONE" }, 400);
  }
  if (!surahParsed.ok) {
    return json({ error: "INVALID_SURAH" }, 400);
  }

  const key = endpointKey(body.subscription.endpoint);
  const existing = await store.get(key, { type: "json" }).catch(() => null);
  await store.setJSON(key, {
    subscription: body.subscription,
    time: body.time,
    timeZone: body.timeZone,
    surah: surahParsed.surah,
    lastSentDate: existing?.lastSentDate ?? null,
    updatedAt: new Date().toISOString(),
  });
  return json({ ok: true });
};
