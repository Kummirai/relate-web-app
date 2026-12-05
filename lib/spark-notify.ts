/**
 * Spark Club notification helper.
 *
 * Couple documents store spouse ids as the user `_id`, while push tokens and
 * in-app notifications are keyed by the better-auth `id`. This helper resolves
 * the target user doc and uses the correct id for both channels.
 */

import type { Db } from "mongodb";
import { resolveUserDoc } from "./couple";
import { createNotification } from "./inapp-notify";
import { getUserPushTokens, sendPushNotifications } from "./push";

type SparkNotification = {
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

export async function notifyUser(db: Db, userIdOrObjectId: string, input: SparkNotification) {
  if (!userIdOrObjectId) return;
  try {
    const user = await resolveUserDoc(db, userIdOrObjectId);
    const userId = String(user?.id || user?._id?.toString?.() || userIdOrObjectId);
    const data = { section: "spark", ...(input.data || {}) };
    await Promise.all([
      createNotification(db, userId, { ...input, data }),
      sendPushNotifications(
        await getUserPushTokens(db, userId),
        input.title,
        input.body,
        data,
      ).catch(() => undefined),
    ]);
  } catch {
    // Notifications must never fail the user action.
  }
}
