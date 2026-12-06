import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import {
  CONTRIBUTIONS_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  currentSeasonKey,
  monthOf,
  now,
} from "@/lib/couple";
import { errorJson, json, requireSparkCouple } from "@/lib/spark-routine";

/** GET  /api/couple/contributions   this season's monthly contributions
 *  POST /api/couple/contributions   enter or correct a monthly contribution
 */

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, me } = resolved;
    const season = currentSeasonKey();
    const month = monthOf(now());

    const docs = await db
      .collection(CONTRIBUTIONS_COLLECTION)
      .find({ coupleId, season })
      .sort({ month: -1, updatedAt: -1 })
      .toArray();

    const entries = docs.map((doc: any) => ({
      id: doc._id.toString(),
      month: doc.month,
      label: MONTH_LABELS[doc.month - 1] ?? String(doc.month),
      amount: Number(doc.amount) || 0,
      enteredBy: doc.enteredBy,
      enteredByName: doc.enteredByName,
      mine: doc.enteredBy === me,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    }));

    const totals = new Map<number, number>();
    for (const entry of entries) {
      totals.set(entry.month, (totals.get(entry.month) ?? 0) + entry.amount);
    }
    const months = Array.from(totals.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([m, total]) => ({ month: m, label: MONTH_LABELS[m - 1] ?? String(m), total }));

    return json({ data: { season, month, entries, months } });
  } catch (error) {
    console.error("GET /api/couple/contributions error:", error);
    return errorJson("Internal server error", 500);
  }
}

async function adjustGoal(db: any, coupleId: string, delta: number): Promise<number> {
  const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId });
  const current = Number(goal?.amountSetAside) || 0;
  const total = Math.max(0, current + delta);
  if (goal) {
    await db
      .collection(COUPLE_GOAL_COLLECTION)
      .updateOne({ coupleId }, { $set: { amountSetAside: total, updatedAt: now() } });
  }
  return total;
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, me, user } = resolved;
    const season = currentSeasonKey();
    const reference = now();

    const body = (await request.json().catch(() => ({}))) as {
      amount?: number;
      month?: number;
      entryId?: string;
    };
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return errorJson("amount must be a number >= 0", 400);
    }

    let existing: any = null;
    if (body.entryId) {
      if (!ObjectId.isValid(body.entryId)) return errorJson("Invalid entry", 400);
      existing = await db.collection(CONTRIBUTIONS_COLLECTION).findOne({
        _id: new ObjectId(body.entryId),
        coupleId,
      });
      if (!existing) return errorJson("Entry not found", 404);
      if (existing.enteredBy !== me) return errorJson("You can only edit your own entry", 403);
    } else {
      const month = Number.isInteger(body.month) && Number(body.month) >= 1 && Number(body.month) <= 12
        ? Number(body.month)
        : monthOf(reference);
      existing = await db.collection(CONTRIBUTIONS_COLLECTION).findOne({
        coupleId,
        season,
        month,
        enteredBy: me,
      });
      if (!existing) {
        await db.collection(CONTRIBUTIONS_COLLECTION).insertOne({
          _id: new ObjectId(),
          coupleId,
          season,
          month,
          amount,
          enteredBy: me,
          enteredByName: user?.name ?? user?.email ?? "Spouse",
          createdAt: reference,
          updatedAt: reference,
          editHistory: [],
        });
        const total = await adjustGoal(db, coupleId, amount);
        return json({ data: { ok: true, total } });
      }
    }

    const delta = amount - (Number(existing.amount) || 0);
    const history = Array.isArray(existing.editHistory) ? existing.editHistory : [];
    history.push({ amount: existing.amount, at: existing.updatedAt || existing.createdAt });
    await db.collection(CONTRIBUTIONS_COLLECTION).updateOne(
      { _id: existing._id },
      {
        $set: { amount, updatedAt: reference },
        $push: { editHistory: { $each: history.slice(-10) } },
      },
    );
    const total = await adjustGoal(db, coupleId, delta);
    return json({ data: { ok: true, total } });
  } catch (error) {
    console.error("POST /api/couple/contributions error:", error);
    return errorJson("Internal server error", 500);
  }
}
