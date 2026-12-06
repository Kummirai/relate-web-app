/**
 * Spark Club: Communication skill — editable content and the reusable lesson
 * engine (Lessons 1–2 built, Lessons 3–9 placeholders).
 *
 * Everything a screen renders comes from these defaults, which are written to
 * MongoDB once (setOnInsert) so an admin can edit them without an app release.
 */

import type { Db } from "mongodb";
import {
  LESSON_PROGRESS_COLLECTION,
  LESSON_STATUS,
  markLessonCompleted,
  now,
} from "./couple";

export const COMMUNICATION_CONFIG_COLLECTION = "spark_communication_config";
export const LESSON_STATE_COLLECTION = "spark_lesson_state";
export const SKILL_ARTIFACTS_COLLECTION = "spark_skill_artifacts";
export const COMMUNICATION_SKILL = "communication";
export const COMMUNICATION_CARD = "communication_card";
const CONFIG_ID = "communication_skill_config";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

export type CommOption = { id: string; label: string };

export type CommBlock = {
  kind: "p" | "h" | "bullets" | "numbered" | "quote";
  text?: string;
  items?: string[];
};

export type CommSource = { reference: string; text: string; translation: string };

export type CommQuestion = {
  id: string;
  text: string;
  kind: "choice" | "rating";
  listId?: string;
  max?: number;
  minRating?: number;
  maxRating?: number;
};

export type CommStep =
  | { id: string; kind: "reading" }
  | { id: string; kind: "privateChoice"; title: string; questions: CommQuestion[] }
  | {
      id: string;
      kind: "agreement";
      title: string;
      fields: { id: string; label: string; listId: string }[];
    }
  | { id: string; kind: "exercise"; title: string; rounds: number; timerMinutes: number }
  | { id: string; kind: "card" }
  | { id: string; kind: "task" }
  | { id: string; kind: "monthlyCheck" };

export type CommTask = {
  title: string;
  instruction: string;
  countOptions?: CommOption[];
};

export type CommLesson = {
  id: string;
  order: number;
  month: number;
  title: string;
  status: "published" | "coming_soon";
  reading?: { title: string; blocks: CommBlock[] };
  sources?: CommSource[];
  steps?: CommStep[];
  task?: CommTask;
  monthlyCheck?: { questions: CommQuestion[] };
  completion?: {
    choiceSteps?: string[];
    card?: boolean;
    task?: boolean;
    exercise?: boolean;
    ratings?: boolean;
  };
  outputs?: string[];
};

export type CommLists = Record<string, CommOption[]>;

export type CommConfig = {
  skill: string;
  planYear: number;
  timerMinutes: number;
  lists: CommLists;
  help: { message: string; contacts: { label: string; detail: string }[] };
  lessons: CommLesson[];
};

/* ------------------------------------------------------------------ */
/* Default content                                                    */
/* ------------------------------------------------------------------ */

const LISTS: CommLists = {
  upsetStyles: [
    { id: "talk_now", label: "Talk it out now" },
    { id: "go_quiet", label: "Go quiet and think" },
    { id: "get_loud", label: "Get loud" },
    { id: "smooth_over", label: "Smooth it over" },
    { id: "mix", label: "A mix, depending on the day" },
  ],
  needs: [
    { id: "time_alone", label: "Time alone first" },
    { id: "talk_right_away", label: "To talk right away" },
    { id: "reassurance", label: "Reassurance" },
    { id: "be_heard", label: "To be heard without advice" },
    { id: "calm_voice", label: "A calm voice" },
  ],
  helpsMost: [
    { id: "calm_tone", label: "A calm tone" },
    { id: "time_to_think", label: "Time to think" },
    { id: "eye_contact", label: "Eye contact" },
    { id: "one_at_a_time", label: "Speaking one at a time" },
    { id: "pause_signal", label: "A pause signal" },
    { id: "prayer", label: "Prayer" },
    { id: "hug", label: "A hug" },
    { id: "written_note", label: "A written note" },
  ],
  makesWorse: [
    { id: "raised_voice", label: "A raised voice" },
    { id: "silence", label: "Silence" },
    { id: "interrupting", label: "Interrupting" },
    { id: "bringing_up_past", label: "Bringing up the past" },
    { id: "sarcasm", label: "Sarcasm" },
    { id: "phone_use", label: "Phone use" },
    { id: "leaving_room", label: "Leaving the room" },
  ],
  hardTalkTimes: [
    { id: "mornings", label: "Mornings" },
    { id: "evenings", label: "Evenings" },
    { id: "weekends", label: "Weekends" },
    { id: "after_meals", label: "After meals" },
  ],
  pleaseStatements: [
    { id: "few_minutes", label: "Give me a few minutes before we talk" },
    { id: "talk_gently", label: "Talk to me gently" },
    { id: "hold_me", label: "Hold me or reassure me" },
    { id: "listen_first", label: "Listen without giving advice" },
    { id: "still_care", label: "Tell me you still care" },
    { id: "come_back_later", label: "Come back to it later today" },
  ],
  lowStakeTopics: [
    { id: "my_week", label: "My week" },
    { id: "stressed_me", label: "Something that stressed me this month" },
    { id: "looking_forward", label: "Something I am looking forward to" },
    { id: "small_bother", label: "A small thing that bothers me" },
    { id: "a_dream", label: "A dream I have" },
  ],
  speakerFirst: [
    { id: "A", label: "Spouse A first" },
    { id: "B", label: "Spouse B first" },
  ],
  listeningStrengths: [
    { id: "eye_contact", label: "Kept eye contact" },
    { id: "no_interrupting", label: "Didn't interrupt" },
    { id: "repeated_accurately", label: "Repeated it accurately" },
    { id: "stayed_calm", label: "Stayed calm" },
    { id: "asked_more", label: "Asked \u201cis there more?\u201d" },
  ],
  improvements: [
    { id: "eye_contact", label: "Keep eye contact" },
    { id: "no_interrupting", label: "Don't interrupt" },
    { id: "repeated_accurately", label: "Repeat it more accurately" },
    { id: "stayed_calm", label: "Stay calm" },
    { id: "asked_more", label: "Ask \u201cis there more?\u201d" },
    { id: "phone_away", label: "Put the phone away" },
  ],
  bestTimes: [
    { id: "after_dinner", label: "After dinner" },
    { id: "after_kids_asleep", label: "After the children are asleep" },
    { id: "sunday_afternoon", label: "Sunday afternoon" },
    { id: "morning_walk", label: "On a morning walk" },
    { id: "saturday_morning", label: "Saturday morning" },
    { id: "when_both_calm", label: "When we are both calm" },
  ],
  heardWhen: [
    { id: "you_look", label: "You look at me" },
    { id: "you_dont_interrupt", label: "You don't interrupt" },
    { id: "you_repeat", label: "You repeat what I said" },
    { id: "you_ask", label: "You ask questions" },
    { id: "you_stay_calm", label: "You stay calm" },
  ],
  checkUsed: [
    { id: "not_yet", label: "Not yet" },
    { id: "once", label: "Once" },
    { id: "several", label: "Several times" },
  ],
  checkConversations: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2" },
    { id: "three_plus", label: "3 or more" },
  ],
};

const LESSON_1: CommLesson = {
  id: "comm-1",
  order: 1,
  month: 3,
  title: "Our Communication Styles",
  status: "published",
  reading: {
    title: "Our Communication Styles",
    blocks: [
      {
        kind: "p",
        text: "You and your spouse grew up in different homes, and every home has its own way of talking. In one, a calm silence means peace. In another, a loud debate is a normal Tuesday. Neither is wrong, but when two people with different habits marry, they often misread each other.",
      },
      {
        kind: "p",
        text: "Most early arguments are not really about money, chores or plans. They are about how something was said, or not said. One spouse feels ignored, the other feels attacked, and the original problem gets lost.",
      },
      { kind: "h", text: "Three things shape your style" },
      {
        kind: "bullets",
        items: [
          "How you were raised: what you saw your parents do when they disagreed.",
          "Your personality: some people think out loud, others think quietly first.",
          "How you react to stress: the way you speak when you are upset is often different from your calm self.",
        ],
      },
      { kind: "h", text: "Four common ways people react when upset" },
      {
        kind: "bullets",
        items: [
          "Talk it out now: needs to discuss it immediately.",
          "Go quiet: needs time to think before speaking.",
          "Get loud: strong feelings come out in a raised voice.",
          "Smooth it over: avoids the issue to keep the peace.",
        ],
      },
      {
        kind: "p",
        text: "Each has a strength and a risk. Talking it out clears the air, but can feel like pressure. Going quiet avoids saying hurtful things, but can look like not caring. These are tendencies, not labels, and you can change them.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Naledi wants to talk the moment she is upset. Thabo goes quiet and leaves the room. She thinks, \u201cHe doesn\u2019t care.\u201d He thinks, \u201cShe won\u2019t give me a minute to think.\u201d Neither is wrong. They just never told each other what they need.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Notice how you react when you are upset.",
          "Tell your spouse what you need, without blaming (\u201cI need a few minutes to think first,\u201d not \u201cYou always push me\u201d).",
          "Agree how you will handle it together.",
        ],
      },
      {
        kind: "p",
        text: "The most common mistake is assuming your spouse communicates the way you do, or taking their style as proof that they don\u2019t care.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what does my spouse need from me when they are upset, and do I actually know?",
      },
    ],
  },
  sources: [
    {
      reference: "James 1:19",
      text: "",
      translation: "",
    },
    {
      reference: "Proverbs 20:5",
      text: "",
      translation: "",
    },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        { id: "style", text: "When I\u2019m upset, I usually...", kind: "choice", listId: "upsetStyles", max: 1 },
        { id: "need", text: "When I\u2019m upset, I need...", kind: "choice", listId: "needs", max: 1 },
        { id: "helps", text: "What helps most when we disagree", kind: "choice", listId: "helpsMost", max: 2 },
        { id: "worse", text: "What makes things worse", kind: "choice", listId: "makesWorse", max: 2 },
        {
          id: "time",
          text: "Good times for a hard conversation",
          kind: "choice",
          listId: "hardTalkTimes",
          max: 2,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Schedule one 10-minute conversation",
    instruction:
      "This month, sit down for 10 minutes. Share what is on your card, and each tell one time you misread the other.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "used_card",
        text: "Did we use our card this month?",
        kind: "choice",
        listId: "checkUsed",
        max: 1,
      },
      {
        id: "understood",
        text: "How understood did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], card: true, task: true },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_2: CommLesson = {
  id: "comm-2",
  order: 2,
  month: 4,
  title: "Listening to Understand",
  status: "published",
  reading: {
    title: "Listening to Understand",
    blocks: [
      {
        kind: "p",
        text: "Most of us think we are good listeners. Often we are just waiting for our turn to speak.",
      },
      {
        kind: "p",
        text: "When your spouse feels truly heard, half the problem is already solved. Being heard does not mean being agreed with. It means your spouse knows that you understood.",
      },
      { kind: "h", text: "Three listening mistakes" },
      {
        kind: "bullets",
        items: [
          "Interrupting: jumping in to correct or defend yourself before they finish.",
          "Fixing: rushing to solve the problem when they only need to be heard first.",
          "Half listening: looking at your phone or the TV, or planning your reply while they talk.",
        ],
      },
      { kind: "h", text: "The skill for this month: Listen, Reflect, Check" },
      {
        kind: "numbered",
        items: [
          "Listen fully. Look at your spouse, put the phone down, and don\u2019t interrupt.",
          "Reflect. Say back what you heard in your own words: \u201cWhat I hear you saying is...\u201d",
          "Check. Ask: \u201cDid I get that right? Is there more?\u201d",
        ],
      },
      {
        kind: "p",
        text: "If you are the one speaking, keep it short, a few sentences at a time, and talk about your own experience instead of blaming. Pause so your spouse can reflect.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lindiwe tells Sipho she is exhausted, because she carries most of the work at home. Sipho replies, \u201cThen you should rest, or we hire help.\u201d He is trying to be kind, but he fixed it before he listened. She feels unheard.",
      },
      {
        kind: "p",
        text: "Try again. Sipho says, \u201cIt sounds like you are carrying a lot, and it feels like no one notices. Did I get that right? Is there more?\u201d Lindiwe says, \u201cYes. I just want you to notice.\u201d Now they can talk about solutions, because she feels understood first.",
      },
      {
        kind: "p",
        text: "Two common mistakes: thinking that reflecting means agreeing (it doesn\u2019t, it only shows you understood), and repeating the words like a parrot instead of saying it in your own words.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: when did my spouse last feel completely heard by me?",
      },
    ],
  },
  sources: [
    { reference: "Proverbs 18:13", text: "", translation: "" },
    { reference: "Proverbs 12:15", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "topics",
      kind: "privateChoice",
      title: "Pick 2 low-stakes topics",
      questions: [
        {
          id: "topics",
          text: "Choose two everyday topics for your listening practice",
          kind: "choice",
          listId: "lowStakeTopics",
          max: 2,
        },
      ],
    },
    {
      id: "topicsAgree",
      kind: "agreement",
      title: "Agree your topics and who starts",
      fields: [
        { id: "topic1", label: "Round 1 topic", listId: "lowStakeTopics" },
        { id: "topic2", label: "Round 2 topic", listId: "lowStakeTopics" },
        { id: "speakerFirst", label: "Who speaks first in Round 1?", listId: "speakerFirst" },
      ],
    },
    {
      id: "exercise",
      kind: "exercise",
      title: "Listen, Reflect, Check",
      rounds: 2,
      timerMinutes: 3,
    },
    {
      id: "ratings",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        { id: "heard", text: "How heard did I feel?", kind: "rating", minRating: 1, maxRating: 5 },
        {
          id: "did_well",
          text: "What my spouse did well",
          kind: "choice",
          listId: "listeningStrengths",
          max: 1,
        },
        {
          id: "improve",
          text: "One thing to improve",
          kind: "choice",
          listId: "improvements",
          max: 1,
        },
        {
          id: "heard_when",
          text: "I feel heard when...",
          kind: "choice",
          listId: "heardWhen",
          max: 2,
        },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Three five-minute listening conversations",
    instruction:
      "This month, have three five-minute listening conversations on any everyday topic, using Listen, Reflect, Check.",
    countOptions: LISTS.checkConversations,
  },
  monthlyCheck: {
    questions: [
      {
        id: "conversations",
        text: "How many listening conversations did we have?",
        kind: "choice",
        listId: "checkConversations",
        max: 1,
      },
      {
        id: "heard",
        text: "How heard did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  completion: { exercise: true, ratings: true },
  outputs: [COMMUNICATION_CARD],
};

const PLACEHOLDERS: CommLesson[] = [
  { id: "comm-3", order: 3, month: 5, title: "Saying It Well", status: "coming_soon" },
  { id: "comm-4", order: 4, month: 6, title: "Handling Disagreements", status: "coming_soon" },
  { id: "comm-5", order: 5, month: 7, title: "Mid-Season Check", status: "coming_soon" },
  { id: "comm-6", order: 6, month: 8, title: "Repair and Forgiveness", status: "coming_soon" },
  { id: "comm-7", order: 7, month: 9, title: "Appreciation and Encouragement", status: "coming_soon" },
  {
    id: "comm-8",
    order: 8,
    month: 10,
    title: "Outside Voices",
    status: "coming_soon",
  },
  { id: "comm-9", order: 9, month: 11, title: "End-of-Season Check", status: "coming_soon" },
];

export const COMMUNICATION_CONFIG: CommConfig = {
  skill: COMMUNICATION_SKILL,
  planYear: 1,
  timerMinutes: 3,
  lists: LISTS,
  help: {
    message:
      "If you ever feel unsafe or afraid in your relationship, this is not a communication skills problem. Please talk to a trusted leader, a counsellor or a helpline.",
    contacts: [],
  },
  lessons: [LESSON_1, LESSON_2, ...PLACEHOLDERS],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensureCommunicationDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    await db.collection(COMMUNICATION_CONFIG_COLLECTION).updateOne(
      { _id: CONFIG_ID as any },
      { $setOnInsert: { ...COMMUNICATION_CONFIG, createdAt: now() } },
      { upsert: true },
    );
    ensured = true;
  } catch {
    // Never block a read because seeding failed.
  }
}

export async function getCommunicationConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(COMMUNICATION_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, ...rest } = doc as any;
      return {
        ...COMMUNICATION_CONFIG,
        ...rest,
        lists: { ...COMMUNICATION_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...COMMUNICATION_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return COMMUNICATION_CONFIG;
}

export function getLesson(config: CommConfig, lessonId: string): CommLesson | null {
  return config.lessons.find((lesson) => lesson.id === lessonId) || null;
}

export function optionLabel(list: CommOption[] | undefined, id: string | null | undefined): string | null {
  if (!id) return null;
  return list?.find((entry) => entry.id === id)?.label ?? id;
}

/* ------------------------------------------------------------------ */
/* Lesson state helpers                                               */
/* ------------------------------------------------------------------ */

export type LessonStateDoc = {
  coupleId: string;
  skill: string;
  season: string;
  lessonId: string;
  stepId: string;
  dataA?: any;
  dataB?: any;
  doneA?: boolean;
  doneB?: boolean;
  doneAtA?: Date | null;
  doneAtB?: Date | null;
  shared?: { values: Record<string, string>; proposedBy: "A" | "B" } | null;
  agreedByA?: boolean;
  agreedByB?: boolean;
  revealedAt?: Date | null;
  updatedAt?: Date;
};

export function findState(states: LessonStateDoc[], stepId: string): LessonStateDoc | null {
  return states.find((state) => state.stepId === stepId) || null;
}

/** What a spouse may see of a step: their own always, the other's once revealed. */
export function stepView(state: LessonStateDoc | null, iAmA: boolean) {
  if (!state) {
    return { myDone: false, theirDone: false, revealed: false, myData: null, theirData: null };
  }
  const revealed = Boolean(state.revealedAt) || Boolean(state.doneA && state.doneB);
  return {
    myDone: Boolean(iAmA ? state.doneA : state.doneB),
    theirDone: Boolean(iAmA ? state.doneB : state.doneA),
    revealed,
    myData: (iAmA ? state.dataA : state.dataB) ?? null,
    theirData: revealed ? ((iAmA ? state.dataB : state.dataA) ?? null) : null,
  };
}

/** Confirmed by both, or by one spouse and 7 days have passed since. */
export function taskDone(state: LessonStateDoc | null): boolean {
  if (!state) return false;
  if (state.doneA && state.doneB) return true;
  const first = state.doneAtA || state.doneAtB;
  if (!first) return false;
  return Date.now() - new Date(first).getTime() >= SEVEN_DAYS_MS;
}

export function agreementView(state: LessonStateDoc | null, iAmA: boolean) {
  if (!state?.shared) {
    return { values: null, agreedByMe: false, agreedBySpouse: false, agreed: false };
  }
  return {
    values: state.shared.values,
    agreedByMe: Boolean(iAmA ? state.agreedByA : state.agreedByB),
    agreedBySpouse: Boolean(iAmA ? state.agreedByB : state.agreedByA),
    agreed: Boolean(state.agreedByA && state.agreedByB),
  };
}

/** Validate a private-choice submission against its question definitions. */
export function cleanChoices(
  questions: CommQuestion[],
  lists: CommLists,
  input: unknown,
): Record<string, string[]> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const answers: Record<string, string[]> = {};
  for (const question of questions) {
    if (question.kind === "rating") {
      const rawValue = Array.isArray(raw[question.id])
        ? (raw[question.id] as unknown[])[0]
        : raw[question.id];
      const value = Number(rawValue);
      const min = question.minRating ?? 1;
      const max = question.maxRating ?? 5;
      if (!Number.isFinite(value) || value < min || value > max) return null;
      answers[question.id] = [String(Math.round(value))];
      continue;
    }
    const options = lists[question.listId || ""] || [];
    const valid = new Set(options.map((entry) => entry.id));
    const picked = Array.isArray(raw[question.id])
      ? (raw[question.id] as unknown[]).map((value) => String(value)).filter((value) => valid.has(value))
      : [];
    const unique = Array.from(new Set(picked));
    const limit = question.max ?? 1;
    if (unique.length < 1 || unique.length > limit) return null;
    if (limit === 1 && unique.length !== 1) return null;
    answers[question.id] = unique;
  }
  return answers;
}

/** Validate agreement field values against their lists. */
export function cleanAgreement(
  fields: { id: string; listId: string }[],
  lists: CommLists,
  input: unknown,
): Record<string, string> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = typeof raw[field.id] === "string" ? String(raw[field.id]) : "";
    const valid = new Set((lists[field.listId] || []).map((entry) => entry.id));
    if (!valid.has(value)) return null;
    values[field.id] = value;
  }
  if (values.topic1 && values.topic1 === values.topic2) return null;
  return values;
}

/* ------------------------------------------------------------------ */
/* Our Communication Card                                             */
/* ------------------------------------------------------------------ */

export type CommCardDoc = {
  coupleId: string;
  skill: string;
  season: string;
  artifactId: string;
  version: number;
  pleaseA?: string | null;
  pleaseB?: string | null;
  ackByA?: boolean;
  ackByB?: boolean;
  bestTimeId?: string | null;
  bestTimeAgreedByA?: boolean;
  bestTimeAgreedByB?: boolean;
  heardWhenA?: string[];
  heardWhenB?: string[];
  profileA?: Record<string, string[]>;
  profileB?: Record<string, string[]>;
  agreed?: boolean;
  history?: any[];
  createdAt?: Date;
  updatedAt?: Date;
};

export function cardAgreed(card: CommCardDoc | null): boolean {
  if (!card) return false;
  return Boolean(
    card.pleaseA &&
      card.pleaseB &&
      card.bestTimeId &&
      card.ackByA &&
      card.ackByB &&
      card.bestTimeAgreedByA &&
      card.bestTimeAgreedByB,
  );
}

/** Fill the card's profile + heard-when fields from revealed lesson answers. */
export async function syncCardFromAnswers(
  db: Db,
  coupleId: string,
  season: string,
): Promise<CommCardDoc | null> {
  const [choices, ratings] = await Promise.all([
    db.collection(LESSON_STATE_COLLECTION).findOne({
      coupleId,
      skill: COMMUNICATION_SKILL,
      season,
      lessonId: "comm-1",
      stepId: "choices",
    }),
    db.collection(LESSON_STATE_COLLECTION).findOne({
      coupleId,
      skill: COMMUNICATION_SKILL,
      season,
      lessonId: "comm-2",
      stepId: "ratings",
    }),
  ]);

  const update: any = {};
  if (choices?.doneA && choices?.doneB) {
    if (choices.dataA) update.profileA = choices.dataA;
    if (choices.dataB) update.profileB = choices.dataB;
  }
  if (ratings?.doneA && ratings?.doneB) {
    const heardA = ratings.dataA?.heard_when;
    const heardB = ratings.dataB?.heard_when;
    if (Array.isArray(heardA) && heardA.length) update.heardWhenA = heardA;
    if (Array.isArray(heardB) && heardB.length) update.heardWhenB = heardB;
  }

  const existing = await db.collection<CommCardDoc>(SKILL_ARTIFACTS_COLLECTION).findOne({
    coupleId,
    artifactId: COMMUNICATION_CARD,
  });
  if (!Object.keys(update).length) return existing;
  await db.collection<CommCardDoc>(SKILL_ARTIFACTS_COLLECTION).updateOne(
    { coupleId, artifactId: COMMUNICATION_CARD },
    {
      $set: { ...update, updatedAt: now() },
      $setOnInsert: {
        coupleId,
        skill: COMMUNICATION_SKILL,
        season,
        artifactId: COMMUNICATION_CARD,
        version: 1,
        history: [],
        createdAt: now(),
      },
    },
    { upsert: true },
  );
  return db.collection<CommCardDoc>(SKILL_ARTIFACTS_COLLECTION).findOne({
    coupleId,
    artifactId: COMMUNICATION_CARD,
  });
}

/* ------------------------------------------------------------------ */
/* Completion                                                         */
/* ------------------------------------------------------------------ */

export async function evaluateCompletion(
  db: Db,
  coupleId: string,
  season: string,
  lesson: CommLesson,
): Promise<boolean> {
  const rules = lesson.completion;
  if (!rules) return false;
  const [states, card, progress] = await Promise.all([
    db
      .collection<LessonStateDoc>(LESSON_STATE_COLLECTION)
      .find({ coupleId, skill: COMMUNICATION_SKILL, season, lessonId: lesson.id })
      .toArray(),
    db.collection<CommCardDoc>(SKILL_ARTIFACTS_COLLECTION).findOne({ coupleId, artifactId: COMMUNICATION_CARD }),
    db.collection(LESSON_PROGRESS_COLLECTION).findOne({ coupleId, lessonId: lesson.id, season }),
  ]);
  if (progress?.status === LESSON_STATUS.COMPLETED) return true;

  const byStep = new Map(states.map((state) => [state.stepId, state]));
  const bothSubmitted = (steps: string[]) =>
    steps.every((stepId) => {
      const step = byStep.get(stepId);
      return Boolean(step?.doneA && step?.doneB);
    });

  let complete = true;
  if (rules.choiceSteps?.length && !bothSubmitted(rules.choiceSteps)) complete = false;
  if (rules.card && !cardAgreed(card)) complete = false;
  if (rules.task && !taskDone(byStep.get("task") || null)) complete = false;
  if (rules.exercise) {
    const exercise = byStep.get("exercise");
    if (!exercise?.doneA || !exercise?.doneB) complete = false;
  }
  if (rules.ratings) {
    const ratings = byStep.get("ratings");
    if (!ratings?.doneA || !ratings?.doneB) complete = false;
  }
  if (!complete) return false;

  await markLessonCompleted(db, coupleId, lesson.id, season);
  return true;
}
