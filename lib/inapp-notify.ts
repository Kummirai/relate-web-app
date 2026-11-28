import { getDb } from "./mongodb";

export type InAppNotificationInput = {
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

/** Inserts a notification for a single user. */
export async function createNotification(
  db: any,
  userId: string | null | undefined,
  input: InAppNotificationInput,
) {
  if (!userId) return;
  try {
    await db.collection("notifications").insertOne({
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      data: input.data || {},
      read: false,
      createdAt: new Date(),
    });
  } catch {}
}

export type InAppNotificationEntry = InAppNotificationInput & {
  userId: string | null | undefined;
};

export async function createNotifications(
  db: any,
  entries: InAppNotificationEntry[],
) {
  const docs = entries
    .filter((entry) => Boolean(entry.userId))
    .map((entry) => ({
      userId: entry.userId,
      type: entry.type,
      title: entry.title,
      body: entry.body,
      data: entry.data || {},
      read: false,
      createdAt: new Date(),
    }));
  if (!docs.length) return;
  try {
    await db.collection("notifications").insertMany(docs, { ordered: false });
  } catch {}
}

/** Inserts a notification for every user (optionally excluding one user). */
export async function notifyAllUsers(
  db: any,
  input: InAppNotificationInput,
  exceptUserId?: string | null,
) {
  try {
    const users = await db
      .collection("user")
      .find({})
      .project({ id: 1, _id: 1 })
      .toArray();
    const ids = users
      .map((u: any) => String(u.id || u._id?.toString() || ""))
      .filter((id: string) => id && id !== exceptUserId);
    if (!ids.length) return;
    const docs = ids.map((userId: string) => ({
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      data: input.data || {},
      read: false,
      createdAt: new Date(),
    }));
    await db.collection("notifications").insertMany(docs);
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
    const admins = await db
      .collection("user")
      .find({ role: "admin" })
      .project({ id: 1, _id: 1 })
      .toArray();
    const ids = admins
      .map((a: any) => String(a.id || a._id?.toString() || ""))
      .filter((id: string) => id && id !== exceptUserId);
    if (!ids.length) {
      console.warn("[notifyAdmins] No admin users found");
      return;
    }
    const docs = ids.map((userId: string) => ({
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      data: input.data || {},
      read: false,
      createdAt: new Date(),
    }));
    await db.collection("notifications").insertMany(docs);
  } catch (e) {
    console.error("[notifyAdmins] Failed:", e);
  }
}
