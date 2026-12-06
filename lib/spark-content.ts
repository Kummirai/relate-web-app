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
  SPARK_CONFIG_COLLECTION,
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
  "lesson-3": {
    id: "lesson-3",
    title: "Protect Our Goal",
    text: [
      "Every goal meets resistance. An unexpected bill. A drop in income. A request from family. A tempting purchase. These are not signs that you have failed. They are things every couple faces.",
      "The difference between couples who reach their goal and couples who don't is rarely luck. It is that they decided in advance what they would do. When trouble arrives, you don't have to argue about it. You already agreed.",
      "Today you will choose the three things most likely to get in your way, and agree one simple rule for each.",
    ].join("\n\n"),
    sources: [
      "Scripture: Proverbs 22:3 (a prudent person sees danger and prepares) and Ecclesiastes 4:9–10 (two are better than one)",
    ],
    scripture: { reference: "Proverbs 22:3; Ecclesiastes 4:9–10", text: "", translation: "" },
    prompts: [],
    month: 5,
    planYear: 1,
  },
  "lesson-4": {
    id: "lesson-4",
    title: "Our Monthly Money Date",
    text: [
      "Couples rarely fail at money because of one big mistake. They drift because they stop talking about it. A monthly money date fixes that. It is 20 minutes, once a month, at a time you both choose.",
      "It is not an argument and it is not a lecture. It is four simple steps: look at the numbers, celebrate one win, talk about anything that got in the way, and agree one action for next month.",
      "Pick a time that works, protect it, and keep it small.",
    ].join("\n\n"),
    sources: [
      "Scripture: Amos 3:3 (two cannot walk together unless they agree) and Proverbs 27:23 (know the state of your affairs)",
    ],
    scripture: { reference: "Amos 3:3; Proverbs 27:23", text: "", translation: "" },
    prompts: [],
    month: 6,
    planYear: 1,
  },
  "lesson-5": {
    id: "lesson-5",
    title: "Mid-Season Check",
    text: [
      "You are about halfway through this season. Now is the time to look at real numbers, not feelings.",
      "Being behind is not failure. Ignoring it is. A small change made now is far easier than a big change made in November.",
      "Look honestly, celebrate what is going well, and fix what is not.",
    ].join("\n\n"),
    sources: ["Scripture: Proverbs 14:15 (the prudent give thought to their steps)"],
    scripture: { reference: "Proverbs 14:15", text: "", translation: "" },
    prompts: [],
    month: 7,
    planYear: 1,
  },
  "lesson-6": {
    id: "lesson-6",
    title: "Find the Extra",
    text: [
      "There are only two ways to reach your goal faster: bring in a little more, or spend a little less. You don't need big changes. Small amounts, repeated every month, add up.",
      "This month you will pick two ways and start one. Start small and keep going.",
    ].join("\n\n"),
    sources: [
      "Scripture: Proverbs 13:11 (gathering little by little adds up) and Proverbs 14:23 (all hard work brings a profit)",
    ],
    scripture: { reference: "Proverbs 13:11; Proverbs 14:23", text: "", translation: "" },
    prompts: [],
    month: 8,
    planYear: 1,
  },
  "lesson-7": {
    id: "lesson-7",
    title: "Get Ready on Paper",
    text: [
      "Almost every big goal has paperwork behind it. A house or stand needs ownership papers and approvals. A business needs registration. Studies need applications and certificates. A car needs proof of income and identity.",
      "Couples who gather these early move faster and avoid last-minute stress. Start now, while you are still saving.",
    ].join("\n\n"),
    sources: [
      "Scripture: Proverbs 24:27 (prepare your work outside and get your field ready, then build your house)",
    ],
    scripture: { reference: "Proverbs 24:27", text: "", translation: "" },
    prompts: [],
    month: 9,
    planYear: 1,
  },
  "lesson-8": {
    id: "lesson-8",
    title: "Learn from Those Ahead",
    text: [
      "You don't have to learn everything the hard way. Couples a few steps ahead of you have already made the mistakes and found what works.",
      "This month you will have one conversation with a couple who has reached a goal like yours. Come with good questions, and listen.",
    ].join("\n\n"),
    sources: [
      "Scripture: Proverbs 11:14 (there is safety in many advisers) and Proverbs 15:22 (plans fail without counsel)",
    ],
    scripture: { reference: "Proverbs 11:14; Proverbs 15:22", text: "", translation: "" },
    prompts: [],
    month: 10,
    planYear: 1,
  },
  "lesson-9": {
    id: "lesson-9",
    title: "End-of-Season Check",
    text: [
      "You have come to the end of the season. Look back and see what you did. Celebrate how far you have come, learn from what was hard, and carry the lessons into next season.",
      "The program pauses over summer, but your goal does not. Keep saving so you start March ahead.",
    ].join("\n\n"),
    sources: [
      "Scripture: Philippians 3:13–14 (press on toward the goal) and Galatians 6:9 (do not grow weary, for in due time you will reap)",
    ],
    scripture: { reference: "Philippians 3:13–14; Galatians 6:9", text: "", translation: "" },
    prompts: [],
    month: 11,
    planYear: 1,
  },
};

export const DEFAULT_SEASON_ACTIVITIES = [
  { month: 3, activity: "Lesson 1: Our Vision" },
  { month: 4, activity: "Lesson 2: Our 5-Year Goal" },
  { month: 5, activity: "Lesson 3: Protect Our Goal" },
  { month: 6, activity: "Lesson 4: Our Monthly Money Date" },
  { month: 7, activity: "Lesson 5: Mid-Season Check" },
  { month: 8, activity: "Lesson 6: Find the Extra" },
  { month: 9, activity: "Lesson 7: Get Ready on Paper" },
  { month: 10, activity: "Lesson 8: Learn from Those Ahead" },
  { month: 11, activity: "Lesson 9: End-of-Season Check" },
];

/**
 * Editable lists and thresholds for the monthly routine and Lessons 3–9.
 * Admins can change these without an app release.
 */
export const SPARK_SKILL_CONFIG = {
  statusTolerancePct: 5,
  partlyThresholdPct: 50,
  threats: [
    { id: "unplanned_expense", label: "Unplanned expense" },
    { id: "lost_income", label: "Reduced or lost income" },
    { id: "lifestyle_spending", label: "Spending on lifestyle or wants" },
    { id: "family_requests", label: "Requests for money from family or friends" },
    { id: "losing_motivation", label: "Losing motivation" },
    { id: "price_increases", label: "Price increases" },
    { id: "forgetting_to_save", label: "Forgetting to save" },
  ],
  rules: [
    { id: "talk_before_spending", label: "Talk before any unplanned spending above an agreed amount" },
    { id: "wait_48_hours", label: "Wait 48 hours before any big unplanned purchase" },
    { id: "use_other_savings", label: "Use other savings, never the goal money" },
    { id: "pause_briefly", label: "Pause saving only briefly, and catch up within 3 months" },
    { id: "decide_together", label: "Decide together before saying yes to any request for money" },
    { id: "reread_vision", label: "Re-read our vision and guiding words when motivation drops" },
  ],
  setbacks: [
    { id: "unexpected_expense", label: "Unexpected expense" },
    { id: "reduced_income", label: "Reduced or lost income" },
    { id: "sickness", label: "Sickness or emergency" },
    { id: "family_needs", label: "Family needs" },
    { id: "overspending", label: "Overspending" },
    { id: "nothing", label: "Nothing got in the way" },
  ],
  responses: [
    { id: "catch_up", label: "Catch up next month" },
    { id: "extra_income", label: "Add extra income" },
    { id: "spread", label: "Spread the shortfall over the remaining months" },
    { id: "talk_mentor", label: "Talk to a mentor couple" },
  ],
  celebrations: [
    { id: "meal_home", label: "A meal at home" },
    { id: "day_out", label: "A day out" },
    { id: "thank_you_note", label: "A thank-you note to each other" },
    { id: "prayer_of_thanks", label: "A prayer of thanks" },
    { id: "other", label: "Something else (we agreed)" },
  ],
  moneyDateWins: [
    { id: "saved_consistently", label: "We saved consistently" },
    { id: "stayed_within_plan", label: "We stayed within our plan" },
    { id: "earned_extra", label: "We earned something extra" },
    { id: "supported_each_other", label: "We supported each other" },
    { id: "other", label: "Something else (we agreed)" },
  ],
  moneyDateActions: [
    { id: "keep_same", label: "Keep the same" },
    { id: "increase_contribution", label: "Increase the contribution" },
    { id: "grow_extra", label: "Start or grow an extra income" },
    { id: "paperwork_item", label: "Work on a paperwork item" },
    { id: "talk_mentor", label: "Talk to a mentor couple" },
  ],
  goingWell: [
    { id: "saving_consistently", label: "Saving consistently" },
    { id: "staying_within_plan", label: "Staying within our plan" },
    { id: "extra_income", label: "Extra income" },
    { id: "supporting_each_other", label: "Supporting each other" },
    { id: "clearer_vision", label: "Clearer vision" },
  ],
  midseasonStatuses: [
    { id: "on_track", label: "On track" },
    { id: "behind", label: "Behind" },
    { id: "needs_changing", label: "Needs changing" },
  ],
  extraWays: [
    { id: "sell_items", label: "Sell items we no longer use" },
    { id: "side_income", label: "A small side income (a trade, service or product)" },
    { id: "cut_subscriptions", label: "Cut subscriptions and unused services" },
    { id: "meal_plan", label: "Plan meals and shop smarter" },
    { id: "transport", label: "Reduce transport costs" },
    { id: "skills_work", label: "Use our skills for paid work" },
    { id: "bonuses_gifts", label: "Put bonuses or gifts toward the goal" },
  ],
  mentorQuestions: [
    { id: "decide_cost", label: "How did you decide what it would cost?" },
    { id: "setbacks", label: "What setbacks did you face, and what did you do?" },
    { id: "consistency", label: "How did you stay consistent every month?" },
    { id: "differently", label: "What would you do differently?" },
    { id: "next_two_years", label: "What advice do you have for the next two years?" },
  ],
  reflections: {
    proud: [
      { id: "saved_consistently", label: "We saved consistently" },
      { id: "stayed_within_plan", label: "We stayed within our plan" },
      { id: "worked_together", label: "We worked together" },
      { id: "grew_extra", label: "We grew an extra income" },
      { id: "other", label: "Something else (we agreed)" },
    ],
    lessons: [
      { id: "plan_ahead", label: "Plan ahead before trouble comes" },
      { id: "talk_often", label: "Talk about money often" },
      { id: "small_steps", label: "Small steps add up" },
      { id: "ask_for_help", label: "Ask others for help" },
      { id: "other", label: "Something else (we agreed)" },
    ],
    nextSeasonSteps: [
      { id: "increase_contribution", label: "Increase the monthly contribution" },
      { id: "grow_extra", label: "Start or grow extra income" },
      { id: "finish_paperwork", label: "Finish a paperwork item" },
      { id: "mentor_conversation", label: "Book another mentor conversation" },
      { id: "keep_same", label: "Keep the same" },
    ],
  },
  paperwork: {
    categories: [
      {
        id: "identity",
        label: "Identity and marriage documents",
        items: [
          { id: "id_copies", label: "ID copies" },
          { id: "marriage_certificate", label: "Marriage certificate" },
          { id: "birth_certificate", label: "Birth certificate" },
        ],
      },
      {
        id: "income",
        label: "Proof of income",
        items: [
          { id: "payslips", label: "Payslips" },
          { id: "business_records", label: "Business records" },
        ],
      },
      {
        id: "bank",
        label: "Bank statements",
        items: [{ id: "bank_statements", label: "Bank statements" }],
      },
      {
        id: "price",
        label: "Price evidence and quotes",
        items: [
          { id: "price_quotes", label: "Price quotes" },
          { id: "builder_quotes", label: "Quotes from builders" },
        ],
      },
      {
        id: "registrations",
        label: "Registrations, permits and approvals",
        items: [
          { id: "business_registration", label: "Business registration" },
          { id: "licences", label: "Licences" },
          { id: "building_plan", label: "Building plan approval" },
        ],
      },
      {
        id: "applications",
        label: "Applications and deadlines",
        items: [
          { id: "school_application", label: "School application dates" },
          { id: "admission_requirements", label: "Admission requirements" },
          { id: "application_deadline", label: "Application deadline" },
        ],
      },
      {
        id: "agreements",
        label: "Agreements and contracts",
        items: [
          { id: "ownership_papers", label: "Ownership papers" },
          { id: "agreement_of_sale", label: "Agreement of sale" },
          { id: "rental_agreement", label: "Rental agreement template" },
        ],
      },
      {
        id: "insurance",
        label: "Insurance",
        items: [{ id: "insurance_quote", label: "Insurance quote" }],
      },
    ],
    goalSuggestions: {
      buy_our_first_car: ["id_copies", "payslips", "bank_statements", "price_quotes", "insurance_quote"],
      build_our_home: ["ownership_papers", "building_plan", "builder_quotes", "bank_statements"],
      buy_a_stand: ["ownership_papers", "agreement_of_sale", "bank_statements"],
      buy_a_rental_property: ["ownership_papers", "insurance_quote", "rental_agreement"],
      start_and_grow_our_business: ["business_registration", "licences", "business_records", "price_quotes"],
      build_our_retirement_fund: ["id_copies", "bank_statements"],
      fund_our_childs_education: ["birth_certificate", "school_application", "payslips"],
      fund_our_further_studies: ["admission_requirements", "application_deadline", "id_copies"],
    } as Record<string, string[]>,
  },
};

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

    // Fill months an older seeded calendar is missing (e.g. new lessons),
    // without overwriting activities an admin has edited.
    const calendar = await db.collection(SEASON_CALENDAR_COLLECTION).findOne({ _id: "season_calendar" as any });
    const existingMonths = new Set(
      (Array.isArray(calendar?.activities) ? calendar.activities : []).map((entry: any) => Number(entry.month)),
    );
    const missing = DEFAULT_SEASON_ACTIVITIES.filter((entry) => !existingMonths.has(entry.month));
    if (missing.length) {
      await db.collection(SEASON_CALENDAR_COLLECTION).updateOne(
        { _id: "season_calendar" as any },
        { $push: { activities: { $each: missing } } } as any,
      );
    }

    await db.collection(SPARK_CONFIG_COLLECTION).updateOne(
      { _id: "spark_skill_config" as any },
      { $setOnInsert: { ...SPARK_SKILL_CONFIG, createdAt } },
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
