import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { recordActivity, supabaseRpc } from "@/lib/supabase-rpc";

function uidOf(doc: any): string {
  return doc?.id || doc?._id?.toString() || "";
}

async function findUserDoc(db: any, id: string) {
  const byId = await db.collection("user").findOne({ id });
  if (byId) return byId;
  if (ObjectId.isValid(id)) {
    return db.collection("user").findOne({ _id: new ObjectId(id) });
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const db = await getDb();
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim() || "";

    const filter: any = {};
    if (search.length >= 2) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const users = await db
      .collection("user")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .project({ id: 1, name: 1, email: 1, role: 1, createdAt: 1 })
      .toArray();

    const data = users.map((u: any) => ({
      id: uidOf(u),
      name: u.name || "Unknown",
      email: u.email || "",
      role: u.role || "user",
      createdAt: u.createdAt || null,
    }));

    return NextResponse.json({ data });
  } catch {
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    if (userId === admin.id) {
      return NextResponse.json(
        { error: "You cannot delete your own account from the admin panel." },
        { status: 400 },
      );
    }

    const db = await getDb();
    const user = await findUserDoc(db, userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const uid = uidOf(user);
    const ownedFields = ["userId", "ownerId", "createdBy", "memberId"];
    const collections = await db.listCollections({}, { nameOnly: true }).toArray();

    for (const entry of collections) {
      if (entry.name === "user_activity") continue;
      await db.collection(entry.name).deleteMany({
        $or: ownedFields.map((field) => ({ [field]: uid })),
      });
    }

    await db.collection("session").deleteMany({ userId: uid });
    await db.collection("account").deleteMany({ userId: uid });
    await db.collection("user").deleteOne({ _id: user._id });

    // Same cascade on the Supabase side: streaks, course progress and orders,
    // with the activity log left behind as the audit trail.
    try {
      await supabaseRpc("admin_purge_member", { p_user_id: uid }, admin.id);
    } catch (err) {
      console.error(`[admin] ${uid} still has rows in Supabase`, err);
    }

    await recordActivity(admin.id, {
      subject: uid,
      type: "user_delete",
      section: "admin",
      itemId: uid,
      itemTitle: `${user.name || "User"} account deleted`,
      details: { email: user.email || "", role: user.role || "user" },
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to delete user" }, { status: 500 });
  }
}
