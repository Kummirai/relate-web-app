import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  EXTRA_WAYS_COLLECTION,
  GOAL_MENU_COLLECTION,
  GOAL_MENU_ITEMS,
  LESSON_CONTENT_COLLECTION,
  LESSON_PROGRESS_COLLECTION,
  MONEY_DATE_COLLECTION,
  MONTHLY_CHECKS_COLLECTION,
  OUR_RULES_COLLECTION,
  PAPERWORK_COLLECTION,
  PROGRESS_UPDATES_COLLECTION,
  MENTOR_COLLECTION,
  monthOf,
  now,
  resolveUserDoc,
  seasonStartOf,
  userDisplayName,
} from "@/lib/couple";
import {
  errorJson,
  getSparkConfig,
  goalSnapshot,
  json,
  lessonAvailability,
  monthlyNeeded,
  requireSparkCouple,
  routineNumbers,
} from "@/lib/spark-routine";

/** GET /api/couple/overview
 *  One read for the Spark home: numbers, status, lessons, rules, habits,
 *  in-app reminders and the Bounce Back card.
 */
export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, couple, coupleId, me } = resolved;

    const config = await getSparkConfig(db);
    const reference = now();
    const season = String(seasonStartOf(reference).getUTCFullYear());
    const currentMonth = monthOf(reference);

    const [
      goal,
      menuDoc,
      contents,
      progressRows,
      checks,
      rulesDoc,
      moneyDateDoc,
      paperworkDoc,
      mentorDoc,
      extrasDoc,
      contributionEntries,
      spouseDoc,
    ] = await Promise.all([
      db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
      db.collection(GOAL_MENU_COLLECTION).findOne({ _id: "goal_menu" as any }),
      db.collection(LESSON_CONTENT_COLLECTION).find({}).sort({ month: 1 }).toArray(),
      db.collection(LESSON_PROGRESS_COLLECTION).find({ coupleId, season }).toArray(),
      db.collection(MONTHLY_CHECKS_COLLECTION).find({ coupleId, season }).sort({ month: -1 }).toArray(),
      db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season }),
      db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season }),
      db.collection(PAPERWORK_COLLECTION).findOne({ coupleId, season }),
      db.collection(MENTOR_COLLECTION).findOne({ coupleId, season }),
      db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season }),
      db
        .collection(PROGRESS_UPDATES_COLLECTION)
        .find({ coupleId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      resolveUserDoc(db, resolved.spouseId),
    ]);

    const menu = Array.isArray(menuDoc?.items) && menuDoc.items.length ? menuDoc.items : GOAL_MENU_ITEMS;
    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
    const progressByLesson = new Map<string, any>(progressRows.map((row: any) => [row.lessonId, row]));

    const lessons = contents.map((content: any) => {
      const { available, unlocksAt } = lessonAvailability(Number(content.month), reference);
      const progress = progressByLesson.get(content.id);
      return {
        id: content.id,
        title: content.title,
        month: content.month,
        available,
        unlocksAt,
        status: progress?.status ?? (available ? "available" : "locked"),
      };
    });

    // --- in-app reminders -------------------------------------------------
    const reminders: { id: string; kind: string; title: string; body: string }[] = [];
    const goalAgreed = goal?.status === "agreed";
    const contributionThisMonth = contributionEntries.some((entry: any) => {
      const created = new Date(entry.createdAt);
      return created.getUTCFullYear() === reference.getUTCFullYear() && created.getUTCMonth() === reference.getUTCMonth();
    });
    if (goalAgreed && !numbers.inBreak && !contributionThisMonth) {
      reminders.push({
        id: "contribution",
        kind: "monthly",
        title: "Log this month's contribution",
        body: "Add what you set aside, then do the 30-second monthly check.",
      });
    }

    const heldThisMonth = (moneyDateDoc?.held || []).some(
      (entry: any) => Number(entry.month) === currentMonth && heldRecordIsHeld(entry),
    );
    if (moneyDateDoc?.schedule?.agreedByA && moneyDateDoc.schedule?.agreedByB && !heldThisMonth && !numbers.inBreak) {
      reminders.push({
        id: "money_date",
        kind: "money_date",
        title: "Money date this month",
        body: `You picked day ${moneyDateDoc.schedule.day}. Look at the numbers, celebrate a win, and agree one action.`,
      });
    }

    const paperworkItems: any[] = Array.isArray(paperworkDoc?.items) ? paperworkDoc.items : [];
    const dueSoon = paperworkItems.filter((item) => {
      if (item.done || !item.targetDate) return false;
      const target = new Date(item.targetDate).getTime();
      const days = (target - reference.getTime()) / (1000 * 60 * 60 * 24);
      return days >= 0 && days <= 14;
    }).length;
    if (dueSoon > 0) {
      reminders.push({
        id: "paperwork_due",
        kind: "paperwork",
        title: `${dueSoon} paperwork ${dueSoon === 1 ? "item is" : "items are"} due soon`,
        body: "Open your checklist and tick off what is ready.",
      });
    }

    const currentLesson = contents.find((content: any) => Number(content.month) === currentMonth);
    if (currentLesson) {
      const progress = progressByLesson.get(currentLesson.id);
      if (progress?.status !== "completed" && !numbers.inBreak) {
        reminders.push({
          id: "lesson_unlocked",
          kind: "lesson",
          title: `This month's lesson: ${currentLesson.title}`,
          body: "Read it, then do the action together.",
        });
      }
    }

    // --- bounce back ------------------------------------------------------
    // Dismissals can leave a status-less check behind; only real checks count
    // towards "two months in a row".
    const statusChecks = checks.filter((check: any) => check.status);
    const recentChecks = statusChecks.slice(0, 2);
    const consecutiveBehind =
      recentChecks.length === 2 && recentChecks.every((check: any) => check.status === "behind");
    const dismissedThisMonth = checks.some(
      (check: any) => Number(check.bounceBackDismissedMonth) === currentMonth,
    );
    const shortfall = Math.max(0, numbers.expectedByNow - numbers.amountSetAside);
    const mentorReady = progressByLesson.get("lesson-8")?.status === "completed";
    const bounceBack =
      consecutiveBehind &&
      goal?.planEnd &&
      !dismissedThisMonth &&
      !numbers.inBreak
        ? {
            shortfall,
            options: [
              {
                id: "catch_up",
                label: "Catch up next month",
                monthlyAmount: numbers.monthlyAmount + shortfall,
              },
              {
                id: "extra_income",
                label: "Add extra income",
                monthlyAmount: numbers.monthlyAmount,
              },
              {
                id: "spread",
                label: "Spread it over the remaining months",
                monthlyAmount: monthlyNeeded(numbers.targetAmount, numbers.amountSetAside, new Date(goal.planEnd), reference),
              },
              ...(mentorReady
                ? [
                    {
                      id: "talk_mentor",
                      label: "Talk to a mentor couple",
                      monthlyAmount: numbers.monthlyAmount,
                    },
                  ]
                : []),
            ],
          }
        : null;

    // --- habits -----------------------------------------------------------
    const completed = (id: string) => progressByLesson.get(id)?.status === "completed";
    const thisCheck = checks.find((check: any) => Number(check.month) === currentMonth) || null;
    const habits: { id: string; label: string; done?: boolean; value?: string | null }[] = [];
    if (completed("lesson-4")) {
      habits.push({ id: "money_date", label: "Money date held", done: heldThisMonth });
    }
    if (completed("lesson-6")) {
      const extraEntry = (extrasDoc?.entries || []).find(
        (entry: any) => Number(entry.month) === currentMonth,
      );
      const extraFromCheck = thisCheck?.checks?.extraAmount;
      habits.push({
        id: "extra",
        label: "Extra earned or saved",
        value:
          extraEntry?.amount != null
            ? String(extraEntry.amount)
            : extraFromCheck != null
              ? String(extraFromCheck)
              : null,
      });
    }
    if (completed("lesson-7")) {
      const doneCount = paperworkItems.filter((item) => item.done).length;
      habits.push({
        id: "paperwork",
        label: "Paperwork items done",
        value: `${doneCount} of ${paperworkItems.length}`,
      });
    }
    if (completed("lesson-8")) {
      habits.push({
        id: "mentor",
        label: "Mentor conversation held",
        done: Boolean(mentorDoc?.heldAtA && mentorDoc?.heldAtB),
      });
    }
    if (completed("lesson-3")) {
      habits.push({
        id: "rules",
        label: "Followed Our Rules",
        value: thisCheck?.rulesFollowed ?? null,
      });
    }

    const menuItem = menu.find((item: any) => item.id === goal?.menuOptionId);

    return json({
      data: {
        coupleId,
        myId: me,
        iAmA: resolved.iAmA,
        spouseId: resolved.spouseId,
        spouseName: spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
        spouseImage: spouseDoc?.image || null,
        season: { key: season, month: currentMonth, inBreak: numbers.inBreak },
        numbers,
        goal: goalSnapshot(goal),
        goalMenuItem: menuItem ? { id: menuItem.id, title: menuItem.title } : null,
        lessons,
        currentLessonId: currentLesson?.id ?? null,
        checkThisMonth: thisCheck
          ? {
              month: thisCheck.month,
              status: thisCheck.status ?? null,
              setbacks: thisCheck.setbacks || [],
              responseId: thisCheck.responseId || null,
              rulesFollowed: thisCheck.rulesFollowed || null,
              checks: thisCheck.checks || {},
            }
          : null,
        rules: rulesDoc?.agreed
          ? {
              threats: (rulesDoc.threats || []).map((entry: any) => ({
                threatId: entry.threatId,
                ruleId: entry.ruleId,
                amount: entry.amount ?? null,
                threatLabel: config.threats.find((item) => item.id === entry.threatId)?.label ?? entry.threatId,
                ruleLabel: config.rules.find((item) => item.id === entry.ruleId)?.label ?? entry.ruleId,
              })),
            }
          : null,
        moneyDate: moneyDateDoc?.schedule
          ? {
              schedule: {
                day: moneyDateDoc.schedule.day,
                time: moneyDateDoc.schedule.time,
                lengthMinutes: moneyDateDoc.schedule.lengthMinutes,
                agreed: Boolean(moneyDateDoc.schedule.agreedByA && moneyDateDoc.schedule.agreedByB),
              },
              heldThisMonth,
            }
          : null,
        bounceBack,
        reminders,
        habits,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/overview error:", error);
    return errorJson("Internal server error", 500);
  }
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function heldRecordIsHeld(entry: any): boolean {
  if (entry?.heldAt) return true;
  const first = entry?.heldAtA || entry?.heldAtB;
  if (!first) return false;
  return Date.now() - new Date(first).getTime() >= SEVEN_DAYS_MS;
}
