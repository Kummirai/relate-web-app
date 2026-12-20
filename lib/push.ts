import { supabaseRpc } from "./supabase-rpc";

export const DEFAULT_PUSH_ICON = "/app/icons/icon-192.png";

export type WebPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userId?: string;
};

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function isWebEndpoint(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function toWebPushSubscription(doc: any): WebPushSubscription | null {
  if (!doc) return null;
  const endpoint = text(doc.endpoint);
  const p256dh = text(doc.keys?.p256dh ?? doc.p256dh);
  const auth = text(doc.keys?.auth ?? doc.auth);
  if (!isWebEndpoint(endpoint) || !p256dh || !auth) return null;
  const userId = text(doc.userId);
  return { endpoint, keys: { p256dh, auth }, ...(userId ? { userId } : {}) };
}

/**
 * The registry lives in Supabase `push_tokens` — the same table the app writes
 * when it registers. Native rows carry an Expo token, web rows carry the
 * subscription endpoint as their token plus the keys in `subscription`, and the
 * senders below split them by shape exactly as they did across two Mongo
 * collections. `db` stays in each exported signature because the routes still
 * pass it for their own reads.
 */
type PushRow = {
  userId?: string;
  token?: string;
  platform?: string;
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | null;
};

function rowSubscription(row: PushRow): WebPushSubscription | null {
  return toWebPushSubscription({
    endpoint: row.subscription?.endpoint || row.token,
    keys: row.subscription?.keys,
    userId: row.userId,
  });
}

async function fetchRecipients(params: Record<string, unknown>): Promise<PushRow[]> {
  try {
    const rows = await supabaseRpc<PushRow[]>("push_recipients", params);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    console.error("[push] failed to load the token registry", error);
    return [];
  }
}

function collectTokens(rows: PushRow[]): string[] {
  const tokens: string[] = [];
  for (const row of rows) {
    const token = text(row.token);
    // A browser row without its keys is undeliverable; Expo would reject an
    // endpoint sent to it as a push token.
    if (!token || (isWebEndpoint(token) && !rowSubscription(row))) continue;
    tokens.push(token);
  }
  return [...new Set(tokens)];
}

export async function getUserWebPushSubscriptions(
  db: any,
  userId: string,
): Promise<WebPushSubscription[]> {
  if (!userId) return [];
  const byUser = await getWebPushSubscriptionsByUserIds(db, [userId]);
  return byUser.get(userId) || [];
}

export async function getPushTokensByUserIds(
  db: any,
  userIds: string[],
  excludeDeviceId?: string,
): Promise<Map<string, string[]>> {
  const ids = [...new Set(userIds.map((id) => String(id)).filter(Boolean))];
  const tokensByUser = new Map<string, string[]>();
  if (!ids.length) return tokensByUser;

  const rows = await fetchRecipients({
    p_scope: "ids",
    p_user_ids: ids,
    p_exclude_device: text(excludeDeviceId) || null,
  });
  for (const row of rows) {
    const userId = String(row.userId ?? "");
    const token = text(row.token);
    // A browser row without its keys cannot be encrypted for, and an Expo
    // endpoint would only be rejected by Expo. Same skip the Mongo version had
    // when a subscription document was missing its p256dh/auth pair.
    if (!userId || !token || (isWebEndpoint(token) && !rowSubscription(row))) continue;
    const tokens = tokensByUser.get(userId) || [];
    if (!tokens.includes(token)) tokens.push(token);
    tokensByUser.set(userId, tokens);
  }
  return tokensByUser;
}

/** The same roster keyed by member, for a send that varies the message per user. */
export async function getWebPushSubscriptionsByUserIds(
  db: any,
  userIds: string[],
): Promise<Map<string, WebPushSubscription[]>> {
  const ids = [...new Set(userIds.map((id) => String(id)).filter(Boolean))];
  const byUser = new Map<string, WebPushSubscription[]>();
  if (!ids.length) return byUser;

  const rows = await fetchRecipients({ p_scope: "ids", p_user_ids: ids });
  for (const row of rows) {
    if (!isWebEndpoint(String(row.token ?? ""))) continue;
    const subscription = rowSubscription(row);
    const userId = String(row.userId ?? "");
    if (!subscription || !userId) continue;
    const list = byUser.get(userId) || [];
    list.push(subscription);
    byUser.set(userId, list);
  }
  return byUser;
}

/** Push tokens registered by a specific user (e.g. the owner of a request). */
export async function getUserPushTokens(db: any, userId: string): Promise<string[]> {
  if (!userId) return [];
  return collectTokens(
    await fetchRecipients({ p_scope: "ids", p_user_ids: [userId] }),
  );
}

/** Push tokens of every admin user (optionally excluding one user). */
export async function getAdminPushTokens(
  db: any,
  exceptUserId?: string | null,
): Promise<string[]> {
  return collectTokens(
    await fetchRecipients({
      p_scope: "admins",
      p_except_user_id: text(exceptUserId) || null,
    }),
  );
}

/** Push tokens of every user (optionally excluding one user, e.g. the author). */
export async function getAllPushTokens(
  db: any,
  exceptUserId?: string | null,
): Promise<string[]> {
  return collectTokens(
    await fetchRecipients({
      p_scope: "all",
      p_except_user_id: text(exceptUserId) || null,
    }),
  );
}

/**
 * Android: every remote notification must land on a channel that exists on
 * the device. The app creates a HIGH-importance "requests" channel at
 * startup (banners + sound); sending channelId here routes these pushes to it
 * instead of the silent fallback channel. Ignored by iOS (APNs uses `sound`).
 */
export const DEFAULT_PUSH_CHANNEL_ID = "requests";

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channelId?: string;
  icon?: string;
};

type SendPushResult = {
  sent: number;
  native: number;
  web: number;
  failed: number;
};

function edgePushConfig(): { url: string; key: string } | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.EXPO_PUBLIC_SUPABASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ""
  ).trim();
  return url && key ? { url, key } : null;
}

async function invokeSendPush(messages: PushMessage[]): Promise<SendPushResult> {
  const empty: SendPushResult = { sent: 0, native: 0, web: 0, failed: 0 };
  if (!messages.length) return empty;
  const config = edgePushConfig();
  if (!config) {
    console.error("[push] send-push edge function is not configured");
    return empty;
  }
  try {
    const res = await fetch(`${config.url}/functions/v1/send-push`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ messages }),
      cache: "no-store",
    });
    const raw = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = { message: raw.slice(0, 300) };
    }
    if (!res.ok) {
      console.error(
        `[push] send-push ${res.status}: ${String(body.message || body.error || raw).slice(0, 500)}`,
      );
      return empty;
    }
    const num = (value: unknown) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    };
    return {
      sent: num(body.sent),
      native: num(body.native),
      web: num(body.web),
      failed: num(body.failed),
    };
  } catch (error) {
    console.error("[push] send-push invoke failed", error);
    return empty;
  }
}

/**
 * Sends pre-built messages (different title/body per recipient) through the
 * Supabase `send-push` edge function, which splits Expo tokens from browser
 * endpoints, resolves web subscriptions and prunes stale credentials. Must be
 * awaited by the caller — on serverless runtimes (Vercel) un-awaited promises
 * are frozen once the response is flushed.
 */
export async function sendPushMessages(messages: PushMessage[]) {
  const valid = messages.filter((message) => text(message.to));
  if (!valid.length) return;
  await invokeSendPush(
    valid.map((message) => ({
      to: text(message.to),
      title: message.title,
      body: message.body,
      data: message.data || {},
      channelId: message.channelId || DEFAULT_PUSH_CHANNEL_ID,
      ...(message.icon ? { icon: message.icon } : {}),
    })),
  );
}

/** Sends browser-endpoint messages through the same edge function. */
export async function sendWebPushMessages(messages: PushMessage[]) {
  const targets = messages
    .filter((message) => text(message.to) && isWebEndpoint(text(message.to)))
    .map((message) => ({
      to: text(message.to),
      title: message.title,
      body: message.body,
      data: message.data || {},
      channelId: message.channelId || DEFAULT_PUSH_CHANNEL_ID,
      ...(message.icon ? { icon: message.icon } : {}),
    }));
  if (!targets.length) return;
  await invokeSendPush(targets);
}

export async function sendWebPushToSubscriptions(
  subscriptions: WebPushSubscription[],
  title: string,
  body: string,
  data: Record<string, unknown> = {},
  icon?: string,
): Promise<number> {
  const unique = new Map<string, WebPushSubscription>();
  for (const subscription of subscriptions) {
    const normalized = toWebPushSubscription(subscription);
    if (normalized) unique.set(normalized.endpoint, normalized);
  }
  if (!unique.size) return 0;
  const result = await invokeSendPush(
    [...unique.values()].map((subscription) => ({
      to: subscription.endpoint,
      title,
      body,
      data,
      channelId: DEFAULT_PUSH_CHANNEL_ID,
      ...(icon ? { icon } : {}),
    })),
  );
  return result.web;
}

/**
 * Delivery via the Supabase `send-push` edge function. The app keeps its Expo
 * channel id on the payload so Android notifications keep their banner/sound.
 * Must be awaited by the caller — on serverless runtimes (Vercel) un-awaited
 * promises are frozen once the response is flushed.
 */
export async function sendPushNotifications(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown> = {},
  channelId: string = DEFAULT_PUSH_CHANNEL_ID,
) {
  const unique = [...new Set(tokens.filter(Boolean))];
  if (!unique.length) return;
  await sendPushMessages(
    unique.map((to) => ({ to, title, body, data, channelId })),
  );
}
