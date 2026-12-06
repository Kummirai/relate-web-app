import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  PAPERWORK_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/paperwork   Lesson 7: checklist builder and progress
 *  POST /api/couple/paperwork   agreeItems / toggle
 */

const OWNERS = new Set(["husband", "wife", "both"]);

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const [doc, goal] = await Promise.all([
      db.collection(PAPERWORK_COLLECTION).findOne({ coupleId, season }),
      db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
    ]);
    const items: any[] = Array.isArray(doc?.items) ? doc.items : [];
    const doneCount = items.filter((item) => item.done).length;
    const suggestions = config.paperwork.goalSuggestions[goal?.menuOptionId] || [];

    return json({
      data: {
        season,
        categories: config.paperwork.categories,
        suggestions,
        items: items.map((item) => ({
          itemId: item.itemId,
          categoryId: item.categoryId,
          label: item.label,
          owner: item.owner,
          targetDate: item.targetDate,
          done: Boolean(item.done),
          doneAt: item.doneAt || null,
        })),
        doneCount,
        total: items.length,
        agreedByMe: iAmA ? Boolean(doc?.agreedByA) : Boolean(doc?.agreedByB),
        agreedBySpouse: iAmA ? Boolean(doc?.agreedByB) : Boolean(doc?.agreedByA),
        agreed: Boolean(doc?.agreedByA && doc?.agreedByB),
      },
    });
  } catch (error) {
    console.error("GET /api/couple/paperwork error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const reference = now();
    const body = (await request.json().catch(() => ({}))) as {
      action?: "agreeItems" | "toggle";
      items?: { itemId: string; owner: string; targetDate: string }[];
      itemId?: string;
      done?: boolean;
    };

    const master = new Map<string, { categoryId: string; label: string }>();
    for (const category of config.paperwork.categories) {
      for (const item of category.items) {
        master.set(item.id, { categoryId: category.id, label: item.label });
      }
    }

    await db.collection(PAPERWORK_COLLECTION).updateOne(
      { coupleId, season },
      { $setOnInsert: { coupleId, season, items: [], createdAt: reference } },
      { upsert: true },
    );
    const doc = await db.collection(PAPERWORK_COLLECTION).findOne({ coupleId, season });

    if (body.action === "agreeItems") {
      const input = Array.isArray(body.items) ? body.items : [];
      const unique = new Set<string>();
      const items: any[] = [];
      for (const entry of input) {
        const info = master.get(entry.itemId);
        if (!info || unique.has(entry.itemId)) continue;
        const owner = OWNERS.has(entry.owner) ? entry.owner : "";
        const target = entry.targetDate ? new Date(entry.targetDate) : null;
        if (!owner || !target || Number.isNaN(target.getTime())) continue;
        unique.add(entry.itemId);
        const existing = (doc?.items || []).find((item: any) => item.itemId === entry.itemId);
        items.push({
          itemId: entry.itemId,
          categoryId: info.categoryId,
          label: info.label,
          owner,
          targetDate: target.toISOString(),
          done: Boolean(existing?.done),
          doneAt: existing?.doneAt || null,
        });
      }
      if (items.length < 3) return errorJson("Agree at least 3 items with an owner and target date", 400);

      const previous = (doc?.items || [])
        .map((item: any) => [item.itemId, item.owner, item.targetDate])
        .sort((a: any, b: any) => String(a[0]).localeCompare(String(b[0])));
      const snapshot = JSON.stringify(
        items
          .map((item) => [item.itemId, item.owner, item.targetDate])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
      const changed = JSON.stringify(previous) !== snapshot;
      const update: any = { items, updatedAt: reference };
      update[iAmA ? "agreedByA" : "agreedByB"] = true;
      if (changed) update[iAmA ? "agreedByB" : "agreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.agreedByB : doc?.agreedByA) : false;
      if (otherAgreed) update.agreedAt = reference;
      await db.collection(PAPERWORK_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      if (otherAgreed) await markLessonCompleted(db, coupleId, "lesson-7", season);
      await notifyUser(db, spouseId, {
        type: otherAgreed ? "spark_agreed" : "spark_pending",
        title: otherAgreed ? "Your paperwork checklist is agreed" : "Agree your paperwork checklist",
        body: `${items.length} items with an owner and a target date.`,
        data: { sparkLesson: "lesson-7" },
      });
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "toggle") {
      const itemId = typeof body.itemId === "string" ? body.itemId : "";
      const existing = (doc?.items || []).find((item: any) => item.itemId === itemId);
      if (!existing) return errorJson("Item not found", 404);
      const done = typeof body.done === "boolean" ? body.done : !existing.done;
      const wasFirstDone = done && !(doc?.items || []).some((item: any) => item.done);
      await db.collection(PAPERWORK_COLLECTION).updateOne(
        { coupleId, season, "items.itemId": itemId },
        {
          $set: {
            "items.$.done": done,
            "items.$.doneAt": done ? reference : null,
            "items.$.doneBy": done ? (iAmA ? "A" : "B") : null,
            updatedAt: reference,
          },
        },
      );
      const celebrate = wasFirstDone
        ? "First paperwork item done. One less thing between you and your goal."
        : null;
      if (done) {
        await notifyUser(db, spouseId, {
          type: "spark_progress",
          title: "Paperwork item done",
          body: `${existing.label} is ticked off your checklist.`,
          data: { sparkLesson: "lesson-7" },
        });
      }
      return json({ data: { ok: true, done, celebration: celebrate } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/paperwork error:", error);
    return errorJson("Internal server error", 500);
  }
}
