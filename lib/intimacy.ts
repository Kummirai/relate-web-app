/**
 * Spark Club: Intimacy and Connection skill.
 *
 * Runs on the shared Communication lesson engine. This module holds the
 * editable content, the sensitivity flag, and Our Connection Card.
 */

import type { Db } from "mongodb";
import {
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  type CommConfig,
  type CommLesson,
  type LessonStateDoc,
  type SkillRuntime,
} from "./communication";
import { now } from "./couple";

export const INTIMACY_CONFIG_COLLECTION = "spark_intimacy_config";
export const INTIMACY_SKILL = "intimacy";
export const INTIMACY_CARD = "intimacy_card";
const CONFIG_ID = "intimacy_skill_config";
const CONTENT_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Content defaults                                                   */
/* ------------------------------------------------------------------ */

const LESSON_1: CommLesson = {
  id: "int-1",
  order: 1,
  month: 3,
  title: "What Connection Means",
  status: "published",
  reading: {
    title: "What Connection Means",
    blocks: [
      {
        kind: "p",
        text: "Connection is the feeling that \u201cmy spouse is with me.\u201d Most couples begin marriage feeling very close. Then work, family, tiredness and busy schedules slowly pull them apart. It rarely happens because love has gone. It happens because attention has gone elsewhere.",
      },
      { kind: "h", text: "Intimacy is more than one thing" },
      { kind: "p", text: "There are five kinds of closeness:" },
      {
        kind: "bullets",
        items: [
          "Emotional: sharing feelings and being understood.",
          "Time together: giving each other attention, and doing things together.",
          "Affection: hugs, holding hands, a kind touch.",
          "Spiritual: praying, serving and sharing what matters most.",
          "Physical intimacy: the private, physical side of marriage, which grows best on the trust built through the other four.",
        ],
      },
      {
        kind: "p",
        text: "They often grow together. When you feel understood and have time for each other, closeness in the other areas usually follows.",
      },
      { kind: "h", text: "People feel connected in different ways" },
      {
        kind: "p",
        text: "One spouse feels close through conversation, another through time together, another through affection. Different is not wrong, but when we assume our spouse feels loved the way we do, we can miss each other.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Palesa feels close to Farai when they talk about their day. Farai feels close when they sit together and watch something, without needing to say much. Both work long hours. Each evening Palesa feels ignored, and Farai feels pressured to talk. Once they told each other what connects them, they started a 15-minute evening walk. They talk for the first half, and just walk together for the second.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Notice when you feel close to your spouse.",
          "Tell your spouse what makes you feel connected.",
          "Choose one small way to give your spouse that.",
        ],
      },
      { kind: "h", text: "A foundation for everything in this skill" },
      {
        kind: "p",
        text: "Closeness is invited, never demanded. Respect your spouse\u2019s comfort and pace in every area. You can always skip a question in the app.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Assuming your spouse wants what you want.",
          "Measuring connection by only one thing, such as physical intimacy or gifts.",
          "Waiting until things feel bad before working on it.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: do I really know what makes my spouse feel close to me?",
      },
    ],
  },
  sources: [
    { reference: "Genesis 2:18", text: "", translation: "" },
    { reference: "Song of Solomon 2:16", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "closest",
          text: "I feel closest to my spouse when...",
          kind: "choice",
          listId: "closestWhen",
          max: 3,
          skippable: true,
        },
        {
          id: "area_emotional",
          text: "Emotional closeness \u2014 how connected I feel right now",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "area_time",
          text: "Time together \u2014 how connected I feel right now",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "area_affection",
          text: "Affection \u2014 how connected I feel right now",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "area_spiritual",
          text: "Spiritual closeness \u2014 how connected I feel right now",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "area_physical",
          text: "Physical intimacy \u2014 how connected I feel right now",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "more",
          text: "What I would like more of",
          kind: "choice",
          listId: "connectionAreas",
          max: 2,
          skippable: true,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Try your connection habit",
    instruction:
      "Do your chosen habit at least 5 times this month. Confirm here when you have done it.",
    countOptions: [
      { id: "none", label: "Not yet" },
      { id: "one_to_four", label: "1 to 4 times" },
      { id: "five_plus", label: "5 or more times" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "habit_count",
        text: "How many times did we do our habit?",
        kind: "choice",
        listId: "habitCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "connected",
        text: "How connected did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], card: true },
  outputs: [INTIMACY_CARD],
};

/** Lessons 2 to 9 are calendar placeholders until their content is supplied. */
function placeholder(id: string, order: number, month: number, title: string): CommLesson {
  return { id, order, month, title, status: "coming_soon" };
}

const LESSON_2 = placeholder("int-2", 2, 4, "Time Together");
const LESSON_3 = placeholder("int-3", 3, 5, "Emotional Closeness");
const LESSON_4 = placeholder("int-4", 4, 6, "Affection and Touch");
const LESSON_5 = placeholder("int-5", 5, 7, "Mid-Season Check");
const LESSON_6 = placeholder("int-6", 6, 8, "Talking About Intimacy");
const LESSON_7 = placeholder("int-7", 7, 9, "Connection in Busy Seasons");
const LESSON_8 = placeholder("int-8", 8, 10, "Faith and Shared Meaning");
const LESSON_9 = placeholder("int-9", 9, 11, "End-of-Season Check");

export const INTIMACY_CONFIG: CommConfig = {
  skill: INTIMACY_SKILL,
  planYear: 1,
  timerMinutes: 3,
  displayName: "Connection",
  sensitive: true,
  lists: {
    closestWhen: [
      { id: "talk_feelings", label: "We talk about our day and feelings" },
      { id: "uninterrupted_time", label: "We spend uninterrupted time together" },
      { id: "hug_hold_hands", label: "We hug or hold hands" },
      { id: "pray_together", label: "We pray together" },
      { id: "laugh_together", label: "We laugh together" },
      { id: "do_something", label: "We do something together" },
      { id: "physical_closeness", label: "We share physical closeness" },
    ],
    connectionAreas: [
      { id: "emotional", label: "Emotional closeness" },
      { id: "time", label: "Time together" },
      { id: "affection", label: "Affection" },
      { id: "spiritual", label: "Spiritual closeness" },
      { id: "physical", label: "Physical intimacy" },
    ],
    connectionHabits: [
      { id: "daily_talk", label: "A 10-minute daily talk" },
      { id: "evening_walk", label: "An evening walk together" },
      { id: "phone_free_dinner", label: "A phone-free dinner" },
      { id: "weekly_date", label: "A weekly date" },
      { id: "pray_before_bed", label: "Praying together before bed" },
      { id: "weekly_checkin", label: "A weekly check-in about how we are doing" },
    ],
    habitCounts: [
      { id: "none", label: "None" },
      { id: "one_to_four", label: "1 to 4" },
      { id: "five_plus", label: "5 or more" },
    ],
  },
  help: {
    message:
      "If you ever feel pressured, afraid or unsafe in your relationship, this is not a lesson problem. Please talk to a trusted leader, a counsellor or a helpline.\n\nThe lessons never replace professional help. If physical intimacy brings persistent difficulty or pain, please speak with a doctor or counsellor.",
    contacts: [],
  },
  lessons: [LESSON_1, LESSON_2, LESSON_3, LESSON_4, LESSON_5, LESSON_6, LESSON_7, LESSON_8, LESSON_9],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensureIntimacyDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    const collection = db.collection(INTIMACY_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...INTIMACY_CONFIG,
        sensitive: true,
        contentVersion: CONTENT_VERSION,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = INTIMACY_CONFIG.lessons.map((defaults) => {
        const stored = storedById.get(defaults.id);
        if (!stored) return defaults;
        if (stored.steps?.length || stored.status !== "coming_soon") return { ...defaults, ...stored };
        return defaults;
      });
      await collection.updateOne(
        { _id: CONFIG_ID as any },
        {
          $set: {
            contentVersion: CONTENT_VERSION,
            sensitive: true,
            lessons,
            lists: { ...INTIMACY_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...INTIMACY_CONFIG.help, ...(doc.help || {}) },
            updatedAt: now(),
          },
        },
      );
    }
    ensured = true;
  } catch {
    // Never block a read because seeding failed.
  }
}

export async function getIntimacyConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(INTIMACY_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
      return {
        ...INTIMACY_CONFIG,
        ...rest,
        // The flag can never be turned off for this skill.
        sensitive: true,
        lists: { ...INTIMACY_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...INTIMACY_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return INTIMACY_CONFIG;
}

/* ------------------------------------------------------------------ */
/* Our Connection Card                                                */
/* ------------------------------------------------------------------ */

export type IntimacyCardDoc = {
  coupleId: string;
  skill: string;
  season: string;
  artifactId: string;
  version: number;
  closestA?: string[] | null;
  closestB?: string[] | null;
  areaId?: string | null;
  areaProposedBy?: "A" | "B" | null;
  areaAgreedByA?: boolean;
  areaAgreedByB?: boolean;
  habitId?: string | null;
  habitProposedBy?: "A" | "B" | null;
  habitAgreedByA?: boolean;
  habitAgreedByB?: boolean;
  agreed?: boolean;
  history?: any[];
  createdAt?: Date;
  updatedAt?: Date;
};

export function intimacyCardAgreed(card: IntimacyCardDoc | null): boolean {
  if (!card) return false;
  return Boolean(
    card.areaId &&
      card.habitId &&
      card.areaAgreedByA &&
      card.areaAgreedByB &&
      card.habitAgreedByA &&
      card.habitAgreedByB,
  );
}

export const INTIMACY_RUNTIME: SkillRuntime = {
  skill: INTIMACY_SKILL,
  cardId: INTIMACY_CARD,
  cardAgreed: (card: any) => intimacyCardAgreed(card as IntimacyCardDoc | null),
};

/** Seed each spouse's "I feel closest when..." from their revealed answers. */
export async function syncIntimacyCardFromAnswers(
  db: Db,
  coupleId: string,
  season: string,
): Promise<IntimacyCardDoc | null> {
  const existing = (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId, artifactId: INTIMACY_CARD })) as unknown as IntimacyCardDoc | null;

  const choices = (await db.collection(LESSON_STATE_COLLECTION).findOne({
    coupleId,
    skill: INTIMACY_SKILL,
    season,
    lessonId: "int-1",
    stepId: "choices",
  })) as unknown as LessonStateDoc | null;

  const update: Record<string, unknown> = {};
  if (choices?.doneA && choices?.doneB) {
    const a = (choices.dataA as any)?.closest;
    const b = (choices.dataB as any)?.closest;
    // A skipped answer stays private, so only seed when both shared one.
    const hasA = Array.isArray(a) && a.length > 0;
    const hasB = Array.isArray(b) && b.length > 0;
    if (hasA && hasB) {
      if (!existing?.closestA) update.closestA = a.map(String);
      if (!existing?.closestB) update.closestB = b.map(String);
    }
  }

  if (!existing) {
    const doc = {
      coupleId,
      skill: INTIMACY_SKILL,
      season,
      artifactId: INTIMACY_CARD,
      version: 1,
      ...update,
      agreed: false,
      history: [],
      createdAt: now(),
      updatedAt: now(),
    };
    await db.collection(SKILL_ARTIFACTS_COLLECTION).insertOne(doc as any);
    return doc as unknown as IntimacyCardDoc;
  }
  if (!Object.keys(update).length) return existing;

  await db.collection(SKILL_ARTIFACTS_COLLECTION).updateOne(
    { coupleId, artifactId: INTIMACY_CARD },
    { $set: { ...update, updatedAt: now() } },
  );
  return (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId, artifactId: INTIMACY_CARD })) as unknown as IntimacyCardDoc | null;
}
