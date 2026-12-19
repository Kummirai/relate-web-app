import { supabaseRpc } from "./supabase-rpc";

export type InAppNotificationInput = {
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

/**
 * In-app notifications live in Postgres `app_notifications`, because that is the
 * table the phone reads for its bell. Anything written to the Mongo
 * `notifications` collection is invisible to a member, so every helper here goes
 * through an RPC instead.
 *
 * `db` stays in each signature — the routes that call these still use it for
 * their own reads — but it plays no part in the write. Failures are logged and
 * dropped: a notification is a courtesy, not a reason to fail the action that
 * earned it.
 */

/** Inserts a notification for a single user. */
export async function createNotification(
  db: any,
  userId: string | null | undefined,
  input: InAppNotificationInput,
) {
  if (!userId) return;
  try {
    await supabaseRpc("notify_user", {
      p_user_id: String(userId),
      p_type: input.type,
      p_title: input.title,
      p_body: input.body,
      p_data: input.data || {},
    });
  } catch (e) {
    console.error("[createNotification] Failed:", e);
  }
}

export type InAppNotificationEntry = InAppNotificationInput & {
  userId: string | null | undefined;
};

export async function createNotifications(
  db: any,
  entries: InAppNotificationEntry[],
) {
  const rows = entries
    .filter((entry) => Boolean(entry.userId))
    .map((entry) => ({
      userId: String(entry.userId),
      type: entry.type,
      title: entry.title,
      body: entry.body,
      data: entry.data || {},
    }));
  if (!rows.length) return;
  try {
    await supabaseRpc("notify_users", { p_entries: rows });
  } catch (e) {
    console.error("[createNotifications] Failed:", e);
  }
}

/** Inserts a notification for every user (optionally excluding one user). */
export async function notifyAllUsers(
  db: any,
  input: InAppNotificationInput,
  exceptUserId?: string | null,
) {
  try {
    await supabaseRpc("notify_all_users", {
      p_type: input.type,
      p_title: input.title,
      p_body: input.body,
      p_data: input.data || {},
      p_except_user_id: exceptUserId ?? null,
    });
  } catch (e) {
    console.error("[notifyAllUsers] Failed:", e);
  }
}

/** Inserts a notification for every admin user (optionally excluding one user). */
export async function notifyAdmins(
  db: any,
  input: InAppNotificationInput,
  exceptUserId?: string | null,
) {
  try {
    const written = await supabaseRpc<number>("notify_admins", {
      p_type: input.type,
      p_title: input.title,
      p_body: input.body,
      p_data: input.data || {},
      p_except_user_id: exceptUserId ?? null,
    });
    if (!written) console.warn("[notifyAdmins] No admin users found");
  } catch (e) {
    console.error("[notifyAdmins] Failed:", e);
  }
}
