/**
 * Spark Club: Couple Vision and 5-Year Goals — editable default content.
 *
 * These defaults are inserted once (setOnInsert) so an admin can edit them
 * later without an app release. Screens never hardcode lesson text; they always
 * read it from the API. The same seeding covers the goal menu, milestone
 * configuration, guiding words and the season calendar.
 */

import type { Db } from "mongodb";
import {
  GOAL_MENU_COLLECTION,
  GOAL_MENU_ITEMS,
  LESSON_CONTENT_COLLECTION,
  MILESTONE_CONFIG,
  MILESTONE_CONFIG_COLLECTION,
  SEASON_CALENDAR_COLLECTION,
} from "./couple";

export const GUIDING_WORDS_COLLECTION = "guiding_words";

export const GUIDING_WORDS = [
  "faithful",
  "generous",
  "united",
  "debt-free",
  "healthy",
  "prayerful",
  "growing",
  "joyful",
  "peaceful",
  "honest",
  "hardworking",
  "family-first",
  "servant-hearted",
  "secure",
  "adventurous",
] as const;

export type LessonPrompt = { id: string; text: string };

export type LessonContent = {
  id: string;
  title: string;
  text: string;
  sources: string[];
  scripture: { reference: string; text: string; translation: string } | null;
  prompts: LessonPrompt[];
  month: number | null;
  planYear: number | null;
};

export const DEFAULT_LESSON_CONTENT: Record<string, LessonContent> = {
  "lesson-1": {
    id: "lesson-1",
    title: "Our Vision",
    text: [
      "Every marriage is heading somewhere, whether the couple chose the direction or not. A vision is a picture of where you want your marriage to be in five years. Write it down so you can both see it.",
      "Without a vision, busy days and small things take over, and a couple can drift apart while doing everything \"right.\" With a vision, you make decisions, big and small, as a team facing the same way.",
      "A good vision is:",
      "- Shared: you both helped write it",
      "- Simple: you can say it in a sentence",
      "- Honest: it fits your real life, not someone else's",
      "Before you write it, picture your marriage five years from now. How do you want to feel at home? What do you want to have built? What do you want to be known for as a couple?",
    ].join("\n\n"),
    sources: [
      "WinShape Marriage, Creating a Vision for Your Marriage (roadmap and guiding words idea)",
      "Regent University, Core Vision Worksheet (writing a core vision statement)",
      "Scripture: Habakkuk 2:2 (write the vision down and make it plain)",
    ],
    scripture: { reference: "Habakkuk 2:2", text: "", translation: "" },
    prompts: [
      { id: "home", text: "In 5 years, our home feels like..." },
      { id: "built", text: "Together, we will have built..." },
      { id: "known", text: "I want us to be known for..." },
    ],
    month: 3,
    planYear: 1,
  },
  "lesson-2": {
    id: "lesson-2",
    title: "Our 5-Year Goal",
    text: [
      "A vision without a plan stays a dream. Counting the cost means putting a real number on what you want.",
      "Now choose ONE goal that your marriage will work toward for the next five years. Not a wish: a goal with a real amount. Everything you do together, season after season, will help you reach it.",
      "Your five years are split into four phases, and each phase ends with a milestone: Years 1 and 2 (Foundation) 40%, Year 3 (Build) 60%, Year 4 (Grow) 80%, Year 5 (Review and renew) 100%. At every season check you will see how close you are.",
      "A real goal answers three questions: What exactly? How much? By when? The \"by when\" is already set: five years. You choose what, and you enter how much. The app shows what you need to put aside each month.",
      "Smart Saver teaches you how to save. This lesson decides what you are saving for.",
    ].join("\n\n"),
    sources: [
      "Scripture: Luke 14:28 (count the cost before you build) and Proverbs 21:5 (diligent plans lead to abundance)",
      "John Brown University, Center for Healthy Relationships, Making Big Decisions Values Worksheet (reviewing 5-year goals every year)",
    ],
    scripture: { reference: "Luke 14:28; Proverbs 21:5", text: "", translation: "" },
    prompts: [],
    month: 4,
    planYear: 1,
  },
};

export const DEFAULT_SEASON_ACTIVITIES = [
  { month: 3, activity: "Lesson 1: Our Vision" },
  { month: 4, activity: "Lesson 2: Our 5-Year Goal" },
  { month: 5, activity: "Lesson 3: Season Plan" },
  { month: 6, activity: "Monthly progress update" },
  { month: 7, activity: "Mid-Season Check" },
  { month: 8, activity: "Monthly progress update" },
  { month: 9, activity: "Monthly progress update" },
  { month: 10, activity: "Monthly progress update" },
  { month: 11, activity: "End-of-Season Check" },
];

let ensured = false;

/**
 * Insert default Spark content/config once per process. Uses setOnInsert so any
 * edits an admin has already made are preserved.
 */
export async function ensureSparkDefaults(db: Db): Promise<void> {
  if (ensured) return;
  const createdAt = new Date();
  try {
    for (const content of Object.values(DEFAULT_LESSON_CONTENT)) {
      await db.collection(LESSON_CONTENT_COLLECTION).updateOne(
        { id: content.id },
        {
          $setOnInsert: {
            ...content,
            createdAt,
          },
        },
        { upsert: true },
      );
    }

    await db.collection(GOAL_MENU_COLLECTION).updateOne(
      { _id: "goal_menu" as any },
      { $setOnInsert: { items: GOAL_MENU_ITEMS, createdAt } },
      { upsert: true },
    );

    await db.collection(MILESTONE_CONFIG_COLLECTION).updateOne(
      { _id: "milestone_config" as any },
      { $setOnInsert: { phases: MILESTONE_CONFIG, createdAt } },
      { upsert: true },
    );

    await db.collection(GUIDING_WORDS_COLLECTION).updateOne(
      { _id: "guiding_words" as any },
      { $setOnInsert: { words: [...GUIDING_WORDS], createdAt } },
      { upsert: true },
    );

    await db.collection(SEASON_CALENDAR_COLLECTION).updateOne(
      { _id: "season_calendar" as any },
      { $setOnInsert: { activities: DEFAULT_SEASON_ACTIVITIES, createdAt } },
      { upsert: true },
    );

    ensured = true;
  } catch {
    // Never block a read because seeding failed (e.g. read-only DB user).
  }
}

export async function getGuidingWords(db: Db): Promise<string[]> {
  try {
    const doc = await db.collection(GUIDING_WORDS_COLLECTION).findOne({ _id: "guiding_words" as any });
    if (Array.isArray(doc?.words) && doc.words.length) {
      return doc.words.map((word: unknown) => String(word)).filter(Boolean);
    }
  } catch {
    // fall through
  }
  return [...GUIDING_WORDS];
}
