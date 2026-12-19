import {
  getWebPushSubscriptionsByUserIds,
  sendWebPushToSubscriptions,
  type WebPushSubscription,
} from "./push";
import { supabaseRpc } from "./supabase-rpc";

type SunMinutes = { sunrise: number; noon: number; sunset: number };

type ReminderPrefs = {
  userId: string;
  tzOffset: number | null;
  lat: number | null;
  lng: number | null;
  advanceMinutes: number | null;
  disabled: unknown;
  votdEnabled: boolean | null;
};

type ScheduledEvent = {
  type: string;
  eventKey: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  dueAt: number;
  votd?: boolean;
};

export type ScheduledReminderResult = {
  day: string;
  users: number;
  processed: number;
  skippedUsers: number;
  due: number;
  sent: number;
  skipped: number;
  next: string | null;
};

export type ScheduledReminderRunOptions = {
  userIds?: string[];
  lookbackMs?: number;
  catchUp?: boolean;
};

type DueScheduledEvent = ScheduledEvent & { dayKey: string };

const PRAYER_KEYS = ["dawn", "sunrise", "noon", "afternoon", "sunset", "evening"] as const;
const PRAYER_LABELS: Record<string, string> = {
  dawn: "Dawn",
  sunrise: "Sunrise",
  noon: "Noon",
  afternoon: "Afternoon",
  sunset: "Sunset",
  evening: "Evening",
};
const PRAYER_PROMPTS: Record<string, string> = {
  dawn: "It is prayer time. A new day to seek His face",
  sunrise: "It is prayer time. His mercies are new this morning",
  noon: "It is prayer time. Pause and be still with Him",
  afternoon: "It is prayer time. He walks with you through this day",
  sunset: "It is prayer time. Give thanks for the day He gave",
  evening: "It is prayer time. Rest in His peace tonight",
};
const ADVANCE_PROMPTS: Record<string, string> = {
  dawn: "The world is quiet — meet with Him before the day begins.",
  sunrise: "Light is breaking — greet the One who made the sun.",
  noon: "The day is busy — pause now and be still with God.",
  afternoon: "Take a breath and carry His presence into the afternoon.",
  sunset: "The day is closing — give thanks for what it held.",
  evening: "The night is near — rest in His peace.",
};
const FALLBACK_SUN: SunMinutes = { sunrise: 6 * 60 + 15, noon: 12 * 60, sunset: 18 * 60 + 30 };
const DUE_WINDOW_MS = 70 * 60_000;
const MAX_REMINDER_LOOKBACK_MS = 24 * 60 * 60_000;
const REMINDER_DAY_START_HOUR = 3;
const REMINDER_DAY_END_HOUR = 21;
const VOTD_VERSION_ID = 3034;
const GENERIC_VERSE = "“Your word is a lamp to my feet and a light to my path.” — Psalm 119:105";

const votdCache = new Map<string, string>();

/** Sun minutes cache keyed by lat:lng:date:tzOffset — persists across warm invocations. */
const sunCache = new Map<string, SunMinutes>();

/** Built prayer events cache keyed by userId:dayKey — avoids rebuilding per cron run. */
const eventsCache = new Map<string, DueScheduledEvent[]>();

const MAX_USERS_PER_RUN = 500;

function dayHourIsAwake(dueAt: number): boolean {
  const hour = new Date(dueAt).getUTCHours();
  return hour >= REMINDER_DAY_START_HOUR && hour < REMINDER_DAY_END_HOUR;
}

function wallClockLabel(dueAt: number): string {
  const date = new Date(dueAt);
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function numberIn(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;
}

function integerIn(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function localWallNow(now: Date, tzOffset: number): Date {
  return new Date(now.getTime() - tzOffset * 60_000);
}

function localDayKey(local: Date): string {
  return local.toISOString().slice(0, 10);
}

function localDateTime(dayKey: string, minutes: number): number {
  return Date.parse(`${dayKey}T00:00:00.000Z`) + minutes * 60_000;
}

async function fetchJson(url: string, headers: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) return null;
    return (await response.json()) as Record<string, any>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSunMinutes(
  lat: number,
  lng: number,
  dayKey: string,
  tzOffset: number,
): Promise<SunMinutes> {
  const key = `${lat.toFixed(3)}:${lng.toFixed(3)}:${dayKey}:${tzOffset}`;
  const cached = sunCache.get(key);
  if (cached) return cached;

  let result = FALLBACK_SUN;
  const url = `https://api.sunrise-sunset.org/json?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}&formatted=0&date=${dayKey}`;
  const data = await fetchJson(url, {});
  const toMinutes = (value: unknown): number | null => {
    const parsed = Date.parse(text(value));
    if (!Number.isFinite(parsed)) return null;
    const localMs = new Date(parsed - tzOffset * 60_000);
    return localMs.getUTCHours() * 60 + localMs.getUTCMinutes();
  };
  if (data?.status === "OK" && data?.results) {
    const sunrise = toMinutes(data.results.sunrise);
    const noon = toMinutes(data.results.solar_noon);
    const sunset = toMinutes(data.results.sunset);
    if (sunrise !== null && noon !== null && sunset !== null) {
      result = { sunrise, noon, sunset };
    }
  }
  sunCache.set(key, result);
  return result;
}

async function getVotdBody(dayKey: string): Promise<string> {
  const cached = votdCache.get(dayKey);
  if (cached) return cached;

  let body = GENERIC_VERSE;
  const appKey = text(process.env.EXPO_PUBLIC_YVP_APP_KEY);
  if (appKey) {
    try {
      const [year, month, day] = dayKey.split("-").map(Number);
      const dayOfYear = Math.floor(
        (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 0)) / 86_400_000,
      );
      const headers = {
        "X-YVP-App-Key": appKey,
        "X-YVP-Installation-Id": "relate-world-backend",
      };
      const votd = await fetchJson(
        `https://api.youversion.com/v1/verse_of_the_days/${dayOfYear}`,
        headers,
      );
      const passageId = text(votd?.passage_id);
      if (passageId) {
        const passage = await fetchJson(
          `https://api.youversion.com/v1/bibles/${VOTD_VERSION_ID}/passages/${encodeURIComponent(passageId)}?format=text`,
          headers,
        );
        const raw = text(passage?.content);
        if (raw) {
          const cleaned = raw
            .replace(/<[^>]*>/g, " ")
            .replace(/\[[^\]]*\]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const reference = text(passage?.reference);
          body = `“${cleaned}”${reference ? ` — ${reference}` : ""}`;
        }
      }
    } catch {
      body = GENERIC_VERSE;
    }
  }
  votdCache.set(dayKey, body);
  return body;
}

function buildEvents(
  prefs: Record<string, any>,
  sun: SunMinutes,
  dayKey: string,
  advanceMinutes: number,
): ScheduledEvent[] {
  const events: ScheduledEvent[] = [];
  const addPrayer = (
    prefix: string,
    key: string,
    label: string,
    minutes: number,
    data: Record<string, unknown>,
  ) => {
    const dueAt = localDateTime(dayKey, minutes);
    events.push({
      type: prefix,
      eventKey: key,
      title: `Prayer time · ${label}`,
      body: PRAYER_PROMPTS[key] || "It is prayer time. Pause and seek Him.",
      data: { route: "/", prayer: key, prayerKey: key, ...data },
      dueAt,
    });
    if (advanceMinutes > 0) {
      events.push({
        type: `${prefix}-advance`,
        eventKey: key,
        title: `Prayer in ${advanceMinutes} min · ${label}`,
        body: ADVANCE_PROMPTS[key] || "Your prayer time is coming up.",
        data: {
          route: "/",
          prayer: key,
          prayerKey: key,
          advance: true,
          advanceMinutes,
          ...data,
        },
        dueAt: dueAt - advanceMinutes * 60_000,
      });
    }
  };

  const disabled = new Set(
    (Array.isArray(prefs.disabled) ? prefs.disabled : []).map((key: unknown) => text(key)),
  );
  const times: Record<string, number> = {
    dawn: sun.sunrise - 90,
    sunrise: sun.sunrise,
    noon: sun.noon,
    afternoon: Math.floor((sun.noon + sun.sunset) / 2),
    sunset: sun.sunset,
    evening: sun.sunset + 90,
  };
  for (const key of PRAYER_KEYS) {
    if (disabled.has(key)) continue;
    addPrayer("prayer", key, PRAYER_LABELS[key], times[key], {});
  }

  if (booleanValue(prefs.votdEnabled, true)) {
    events.push({
      type: "votd",
      eventKey: "votd",
      title: "Verse of the Day",
      body: GENERIC_VERSE,
      data: { route: "/", votdReminder: true },
      dueAt: localDateTime(dayKey, 7 * 60),
      votd: true,
    });
  }

  return events;
}

type ClaimEntry = {
  userId: string;
  dayKey: string;
  event: ScheduledEvent;
};

type PendingScheduledSend = ClaimEntry & {
  subscriptions: WebPushSubscription[];
};

const CLAIM_BATCH_SIZE = 250;

function claimKey(userId: string, dayKey: string, event: ScheduledEvent): string {
  return `${userId}:${dayKey}:${event.type}:${event.eventKey}`;
}

async function claimEvents(entries: ClaimEntry[]): Promise<Set<string>> {
  const claimed = new Set<string>();
  for (let start = 0; start < entries.length; start += CLAIM_BATCH_SIZE) {
    const batch = entries.slice(start, start + CLAIM_BATCH_SIZE);
    const payload = batch.map(({ userId, dayKey, event }) => ({
      key: claimKey(userId, dayKey, event),
      user_id: userId,
      day: dayKey,
      type: event.type,
      event_key: event.eventKey,
    }));
    const keys = await supabaseRpc<unknown>("scheduled_push_claim", { p_entries: payload });
    if (Array.isArray(keys)) {
      for (const key of keys) {
        if (typeof key === "string") claimed.add(key);
      }
    }
  }
  return claimed;
}

export async function runScheduledReminders(
  now: Date = new Date(),
  options: ScheduledReminderRunOptions = {},
): Promise<ScheduledReminderResult> {
  const userIdsFilter = options.userIds?.length ? options.userIds : null;
  const useCursor = !options.userIds?.length;
  const progressKey = "scheduled-reminders:cursor";
  let cursor = "";
  if (useCursor) {
    const progress = await supabaseRpc<{ cursor?: string | null } | null>(
      "cron_progress_get",
      { p_key: progressKey },
    );
    if (progress?.cursor) cursor = String(progress.cursor);
  }

  const fetchPage = async (after: string) => {
    const out = await supabaseRpc<{ rows?: ReminderPrefs[]; total?: number } | null>(
      "scheduled_reminder_users",
      {
        p_after: after,
        p_limit: MAX_USERS_PER_RUN,
        p_user_ids: userIdsFilter,
      },
    );
    return {
      rows: Array.isArray(out?.rows) ? out!.rows : [],
      total: Number(out?.total) || 0,
    };
  };

  let page = await fetchPage(cursor);
  let userDocs = page.rows;
  const totalEligible = page.total;
  if (useCursor && !userDocs.length && cursor) {
    page = await fetchPage("");
    userDocs = page.rows;
  }

  const skippedUsers = Math.max(0, totalEligible - userDocs.length);
  if (useCursor && userDocs.length) {
    await supabaseRpc("cron_progress_set", {
      p_key: progressKey,
      p_patch: { cursor: userDocs[userDocs.length - 1].userId },
    });
  }

  const userIds = [...new Set<string>(userDocs.map((doc) => text(doc?.userId)).filter(Boolean))];
  const subscriptionsByUser = userIds.length
    ? await getWebPushSubscriptionsByUserIds(null, userIds)
    : new Map<string, WebPushSubscription[]>();

  const lookbackMs = Math.min(
    MAX_REMINDER_LOOKBACK_MS,
    Math.max(DUE_WINDOW_MS, options.lookbackMs ?? DUE_WINDOW_MS),
  );
  let due = 0;
  let sent = 0;
  let skipped = 0;
  let users = 0;
  let processed = 0;
  let nextDueAt = Number.POSITIVE_INFINITY;
  let nextLabel: string | null = null;
  let resultDayKey = localDayKey(localWallNow(now, -120));
  const claimEntries: ClaimEntry[] = [];
  const pendingSends: PendingScheduledSend[] = [];

  for (const doc of userDocs) {
    const userId = text(doc.userId);
    const subscriptions = subscriptionsByUser.get(userId) || [];
    if (!userId || !subscriptions.length) continue;

    const prefs = doc;
    const tzOffset = integerIn(prefs.tzOffset, -120, -840, 840);
    const lat = numberIn(prefs.lat, -25.7, -90, 90);
    const lng = numberIn(prefs.lng, 28.2, -180, 180);
    const advanceMinutes = integerIn(prefs.advanceMinutes, 10, 0, 60);
    const localNow = localWallNow(now, tzOffset);
    const localHour = localNow.getUTCHours();
    if (localHour < REMINDER_DAY_START_HOUR || localHour > REMINDER_DAY_END_HOUR) continue;
    users++;
    processed++;
    resultDayKey = localDayKey(localNow);
    const dayKeys = [resultDayKey];
    if (lookbackMs > DUE_WINDOW_MS) {
      const previousDayKey = localDayKey(
        new Date(localNow.getTime() - MAX_REMINDER_LOOKBACK_MS),
      );
      if (previousDayKey !== resultDayKey) dayKeys.push(previousDayKey);
    }

    // Reuse cached built events per user/day to avoid recomputing sun times
    // and prayer events on every cron run.
    const cacheKey = `${userId}:${resultDayKey}`;
    let dueEvents: DueScheduledEvent[] = eventsCache.get(cacheKey);
    if (!dueEvents) {
      dueEvents = [];
      for (const eventDayKey of dayKeys) {
        const sun = await fetchSunMinutes(lat, lng, eventDayKey, tzOffset);
        const events = buildEvents(prefs, sun, eventDayKey, advanceMinutes);
        for (const event of events) {
          dueEvents.push({ ...event, dayKey: eventDayKey });
        }
      }
      eventsCache.set(cacheKey, dueEvents);
    }

    const nowMs = localNow.getTime();
    const windowedEvents = dueEvents.filter((event) => {
      if (event.dueAt > nowMs || event.dueAt < nowMs - lookbackMs) return false;
      return dayHourIsAwake(event.dueAt);
    });

    // Catch-up backfills a missed cron run. An advance warning whose prayer
    // already began is stale, so drop it; otherwise restate the real minutes
    // left so it never claims "10 min" when only a few remain.
    const readyEvents = options.catchUp
      ? windowedEvents.flatMap((event) => {
          if (!event.type.endsWith("-advance")) return [event];
          const advance = Number((event.data as Record<string, unknown>).advanceMinutes);
          if (!Number.isFinite(advance) || advance <= 0) return [];
          const minutesLeft = Math.round((event.dueAt + advance * 60_000 - nowMs) / 60_000);
          if (minutesLeft <= 0) return [];
          const label = PRAYER_LABELS[event.eventKey] ?? event.eventKey;
          return [{ ...event, title: `Prayer in ${minutesLeft} min · ${label}` }];
        })
      : windowedEvents;

    let upcoming: ScheduledEvent[] = dueEvents.filter(
      (event) => event.dueAt > nowMs && dayHourIsAwake(event.dueAt),
    );
    if (!upcoming.length) {
      const tomorrowKey = localDayKey(new Date(localNow.getTime() + 86_400_000));
      const sunTomorrow = await fetchSunMinutes(lat, lng, tomorrowKey, tzOffset);
      upcoming = buildEvents(prefs, sunTomorrow, tomorrowKey, advanceMinutes).filter(
        (event) => dayHourIsAwake(event.dueAt),
      );
    }
    for (const event of upcoming) {
      if (event.dueAt < nextDueAt) {
        nextDueAt = event.dueAt;
        nextLabel = `${event.title} @ ${wallClockLabel(event.dueAt)}`;
      }
    }

    for (const event of readyEvents) {
      due++;
      claimEntries.push({ userId, dayKey: event.dayKey, event });
      pendingSends.push({ userId, dayKey: event.dayKey, event, subscriptions });
    }
  }

  const claimedKeys = await claimEvents(claimEntries);
  for (const pending of pendingSends) {
    if (!claimedKeys.has(claimKey(pending.userId, pending.dayKey, pending.event))) {
      skipped++;
      continue;
    }
    const body = pending.event.votd
      ? await getVotdBody(pending.dayKey)
      : pending.event.body;
    sent += await sendWebPushToSubscriptions(
      pending.subscriptions,
      pending.event.title,
      body,
      { ...pending.event.data, scheduled: true },
    );
  }

  // Expose how many users were skipped due to the per-run cap so callers can
  // schedule more frequent runs if needed.
  return {
    day: resultDayKey,
    users,
    processed,
    skippedUsers,
    due,
    sent,
    skipped,
    next: nextLabel,
  };
}
