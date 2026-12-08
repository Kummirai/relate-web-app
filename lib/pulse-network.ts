/**
 * Pulse Club: Networking.
 *
 * Reuses the shared two-sided lesson engine, source library, reveal rules,
 * confirmation rule and monthly-check pattern, and the club-wide Pulse
 * accountability pair from lib/pulse-partners — the partner a member links for
 * Stress & Wellbeing is the same partner here.
 *
 * Lesson 1 is published. Lessons 2 to 9 are calendar stubs so the season, the
 * monthly unlock ladder and the home list all behave from the first deploy;
 * their content arrives as each month opens.
 */

import type { Db } from "mongodb";
import {
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  buildCardSections,
  type CardSection,
  type CommConfig,
  type CommLesson,
  type LessonStateDoc,
} from "./communication";
import { now } from "./couple";
import { ensureSourceDefaults } from "./sources";
import {
  acceptPulseInvite,
  cancelPulseInvite,
  createPulseInvite,
  getPulsePairState,
  requirePulseMember,
  removePulsePartner,
  resolvePulsePair,
} from "./pulse-partners";

export const PULSE_NETWORK_SKILL = "pulse_network";
export const PULSE_NETWORK_CARD = "pulse_network_card";
export const PULSE_NETWORK_CONFIG_COLLECTION = "pulse_network_config";
export const PULSE_NETWORK_MID_SEASON_SUMMARY = "pulse_network_mid_season_summary";
export const PULSE_NETWORK_SEASON_SUMMARY = "pulse_network_season_summary";

const CONFIG_ID = "pulse_network_config";
const CONTENT_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Editable option lists                                              */
/* ------------------------------------------------------------------ */

const LISTS: CommConfig["lists"] = {
  networkBlocks: [
    { id: "awkward", label: "Feeling awkward or shy" },
    { id: "no_words", label: "Not knowing what to say" },
    { id: "only_when_needed", label: "Only reaching out when I need something" },
    { id: "no_list", label: "Not having an organised professional contact list" },
    { id: "busy", label: "Being too busy" },
    { id: "little_offer", label: "Worrying I have little to offer yet" },
  ],
  networkCircles: [
    { id: "coworkers", label: "Current or past coworkers and classmates" },
    { id: "industry", label: "Industry or trade peers" },
    { id: "mentors", label: "Mentors or senior professionals" },
    { id: "clients", label: "Clients, collaborators and friends" },
    { id: "community", label: "Community, club or faith groups" },
  ],
  networkPriorities: [
    { id: "stay_connected", label: "Staying connected with people I already know" },
    { id: "organise", label: "Organising my professional contacts clearly" },
    { id: "confidence", label: "Building confidence in reaching out" },
    { id: "give_value", label: "Giving helpful value to others" },
    { id: "open_doors", label: "Opening doors for my career or business" },
  ],
  checkInRhythm: [
    { id: "weekly", label: "Quick check-in once a week" },
    { id: "biweekly", label: "Bi-weekly 10-minute catch-up" },
    { id: "monthly", label: "Monthly progress check-in" },
    { id: "milestone", label: "Check in whenever we hit a milestone" },
  ],
  reconnectCounts: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2" },
    { id: "three_plus", label: "3 or more" },
  ],
};

/* ------------------------------------------------------------------ */
/* Content                                                            */
/* ------------------------------------------------------------------ */

const LESSON_1: CommLesson = {
  id: "pulse-net-1",
  order: 1,
  month: 3,
  title: "Why Networks Matter",
  status: "published",
  reading: {
    title: "Why Networks Matter",
    blocks: [
      {
        kind: "p",
        text: "Many people think of networking as collecting business cards, pushing for favors, or acting fake just to get ahead. It is no surprise that many capable people dislike the word. Yet real networking is much simpler and more human: it is building genuine, two-way relationships with people you respect and can learn from — and over time, help in return.",
      },
      { kind: "h", text: "Why your network shapes your opportunities" },
      {
        kind: "p",
        text: "Opportunities rarely appear in a vacuum. Sending out a CV or application alone is rarely enough. While people pursue opportunities through many channels, having a genuine connection or referral — especially from people outside your tightest circle — often helps your name reach a real decision-maker and strengthens trust. Research on networks also shows that casual acquaintances and connections outside your closest circle, called weak ties, often open doors to fresh ideas and opportunities that your closest circle already shares.",
      },
      { kind: "h", text: "Why a professional contact list matters" },
      {
        kind: "p",
        text: "Having random phone numbers in your call log or scattered chats is not the same as keeping a professional contact list. A professional contact list is a clear, intentional record of people in your work, trade, study, business or community life — who they are, what they do, how you know them, and how you can stay in touch respectfully. Without one, valuable connections fade out of sight when life gets busy, and you lose track of people you could learn from or help later.",
      },
      { kind: "h", text: "Why doing this with an accountability partner helps" },
      {
        kind: "p",
        text: "Working toward goals on your own makes it easy to put relationship-building and contact upkeep off until later. Pairing up with an accountability partner gives you a steady rhythm to reflect, share lessons and keep promises to yourself — while each of you builds your own professional network and your own goals.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Thabo has strong technical and practical skills, but his phone contacts are a mix of old numbers and unorganised chats, and he rarely checks in with former colleagues, clients or classmates. When a great opportunity comes up, he realises he has let good professional relationships go quiet. With his accountability partner, Naledi, he starts by listing the professionals and peers he already knows and reaching out with a simple, warm check-in.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Shift your mindset from asking for favors to building mutual, respectful professional relationships.",
          "Notice who is already in your professional and wider orbit: former classmates, colleagues, mentors, peers, clients, community members.",
          "Reconnect warmly with a few people you already know, without an awkward pitch.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Relying only on cold applications or CVs while neglecting real relationships.",
          "Treating a contact list like a pile of names for favors rather than a record of real people and mutual value.",
          "Waiting until you urgently need a job, client or favor before reaching out to anyone.",
          "Assuming you do not know anyone useful, instead of looking closely at the professional connections you already have.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: who are a few professional contacts or peers I already know who I would genuinely enjoy reconnecting with — and what kind of professional contact habit do I want to build this year?",
      },
    ],
  },
  sourceIds: ["N1", "N2", "N6", "NC1", "NC4"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "comfort",
          text: "How comfortable do I currently feel building and keeping professional contacts?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "blocks",
          text: "When I think about networking and keeping a professional contact list, what holds me back most right now?",
          kind: "choice",
          listId: "networkBlocks",
          max: 2,
          skippable: true,
        },
        {
          id: "circles",
          text: "Which circles do I already have a few professional or useful contacts in?",
          kind: "choice",
          listId: "networkCircles",
          max: 3,
          skippable: true,
        },
        {
          id: "priority",
          text: "What matters most to me in building a strong professional contact list this season?",
          kind: "choice",
          listId: "networkPriorities",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "checkin",
      kind: "agreement",
      title: "Our check-in rhythm",
      fields: [
        {
          id: "checkin",
          label: "How often we will check in with each other",
          listId: "checkInRhythm",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Reconnect warmly",
    instruction:
      "List at least 5 professional contacts or peers you already know in your own notes, and send a warm, low-pressure check-in message or call to at least 2 of them this month.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one_two", label: "1 to 2 of them" },
      { id: "three_plus", label: "3 or more of them" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "reconnected",
        text: "How many existing professional contacts did I reconnect with this month?",
        kind: "choice",
        listId: "reconnectCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "natural_rating",
        text: "How natural or comfortable did reaching out feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["checkin"] },
  cardSections: [
    {
      stepId: "choices",
      title: "My starting comfort and focus",
      questions: ["circles", "priority"],
    },
    { stepId: "checkin", title: "Our accountability check-in rhythm" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

/**
 * Lessons 2 to 9 are calendar stubs: the season, the monthly unlock ladder and
 * the home list all read them, and each one is filled in the month before it
 * opens. Titles and months come from the skill specification.
 */
const COMING_SOON: { id: string; order: number; month: number; title: string; summary?: string }[] = [
  { id: "pulse-net-2", order: 2, month: 4, title: "Building & Organizing Your Contact List" },
  { id: "pulse-net-3", order: 3, month: 5, title: "Your Clear Introduction & Value" },
  { id: "pulse-net-4", order: 4, month: 6, title: "Expanding Your Circle Intentionally" },
  {
    id: "pulse-net-5",
    order: 5,
    month: 7,
    title: "Mid-Season Check",
    /** In this engine a lesson summary is an artifact id, not a blurb. */
    summary: PULSE_NETWORK_MID_SEASON_SUMMARY,
  },
  { id: "pulse-net-6", order: 6, month: 8, title: "Giving First & Adding Value" },
  { id: "pulse-net-7", order: 7, month: 9, title: "The Art of the Follow-Up & Staying Top of Mind" },
  { id: "pulse-net-8", order: 8, month: 10, title: "Asking Well & Opening Doors" },
  {
    id: "pulse-net-9",
    order: 9,
    month: 11,
    title: "End-of-Season Check",
    summary: PULSE_NETWORK_SEASON_SUMMARY,
  },
];

export const PULSE_NETWORK_CONFIG: CommConfig = {
  skill: PULSE_NETWORK_SKILL,
  planYear: 1,
  timerMinutes: 5,
  displayName: "Networking",
  sensitive: true,
  lists: LISTS,
  help: {
    message:
      "This skill builds everyday relationship and contact habits. It does not promise a job, and it is not legal or financial advice. If a lesson feels like too much, do the smaller version of it — one honest conversation and one short check-in still count.",
    contacts: [],
  },
  lessons: [
    LESSON_1,
    ...COMING_SOON.map(({ summary, ...lesson }) => ({
      ...lesson,
      status: "coming_soon" as const,
      ...(summary ? { summary } : null),
    })),
  ],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensurePulseNetworkDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    await ensureSourceDefaults(db);
    const collection = db.collection(PULSE_NETWORK_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...PULSE_NETWORK_CONFIG,
        contentVersion: CONTENT_VERSION,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = PULSE_NETWORK_CONFIG.lessons.map((defaults) => {
        const stored = storedById.get(defaults.id);
        if (!stored) return defaults;
        // A stub the owner never filled in is replaced once real content ships.
        if (stored.steps?.length || stored.status !== "coming_soon") return { ...defaults, ...stored };
        return defaults;
      });
      await collection.updateOne(
        { _id: CONFIG_ID as any },
        {
          $set: {
            contentVersion: CONTENT_VERSION,
            lessons,
            lists: { ...PULSE_NETWORK_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...PULSE_NETWORK_CONFIG.help, ...(doc.help || {}) },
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

export async function getPulseNetworkConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(PULSE_NETWORK_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
      return {
        ...PULSE_NETWORK_CONFIG,
        ...rest,
        lists: { ...PULSE_NETWORK_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...PULSE_NETWORK_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return PULSE_NETWORK_CONFIG;
}

/* ------------------------------------------------------------------ */
/* Accountability pair — shared across Pulse Club skills              */
/* ------------------------------------------------------------------ */

export type PulseNetworkUser = { db: Db; user: any };

export async function requirePulseNetworkUser(
  request: Parameters<typeof requirePulseMember>[0],
): Promise<PulseNetworkUser | { response: Response }> {
  const base = await requirePulseMember(request);
  if ("response" in base) return base;
  await ensurePulseNetworkDefaults(base.db);
  return base;
}

export const getPulseNetworkPairState = getPulsePairState;
export const resolvePulseNetworkPair = resolvePulsePair;
export const createPulseNetworkInvite = createPulseInvite;
export const acceptPulseNetworkInvite = acceptPulseInvite;
export const cancelPulseNetworkInvite = cancelPulseInvite;
export const removePulseNetworkPartner = removePulsePartner;

/* ------------------------------------------------------------------ */
/* Our Network Card                                                   */
/* ------------------------------------------------------------------ */

export type PulseNetworkCardDoc = {
  coupleId: string;
  skill: string;
  season: string;
  artifactId: string;
  version: number;
  individual?: Record<string, { A?: string[]; B?: string[] }>;
  shared?: Record<string, { values: string[]; lessonId: string; agreedAt: Date }>;
  history?: any[];
  createdAt?: Date;
  updatedAt?: Date;
};

/** The card counts as started once the pair has agreed any shared field. */
export function pulseNetworkCardAgreed(card: PulseNetworkCardDoc | null): boolean {
  return Object.keys(card?.shared || {}).length > 0;
}

export async function syncPulseNetworkCard(
  db: Db,
  coupleId: string,
  season: string,
): Promise<PulseNetworkCardDoc | null> {
  const existing = (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId, artifactId: PULSE_NETWORK_CARD })) as unknown as PulseNetworkCardDoc | null;

  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId, skill: PULSE_NETWORK_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const individual: Record<string, { A?: string[]; B?: string[] }> = {};
  const shared: Record<string, { values: string[]; lessonId: string; agreedAt: Date }> = {
    ...(existing?.shared || {}),
  };

  const config = await getPulseNetworkConfig(db);
  for (const lesson of config.lessons) {
    for (const section of lesson.cardSections || []) {
      const step = (lesson.steps || []).find((candidate) => candidate.id === section.stepId);
      const state = states.find((row) => row.lessonId === lesson.id && row.stepId === section.stepId);
      if (!step || !state) continue;
      if (step.kind === "privateChoice") {
        if (!state.doneA || !state.doneB) continue;
        const questions = section.questions?.length
          ? step.questions.filter((question) => section.questions!.includes(question.id))
          : step.questions;
        for (const question of questions) {
          const a = (state.dataA as any)?.[question.id];
          const b = (state.dataB as any)?.[question.id];
          if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) continue;
          individual[question.id] = { A: a.map(String), B: b.map(String) };
        }
      } else if (step.kind === "agreement") {
        if (!state.agreedByA || !state.agreedByB || !state.shared) continue;
        for (const field of step.fields) {
          const values = (state.shared.values as Record<string, unknown>)?.[field.id];
          if (!Array.isArray(values) || !values.length) continue;
          shared[field.id] = {
            values: values.map(String),
            lessonId: lesson.id,
            agreedAt: shared[field.id]?.agreedAt || now(),
          };
        }
      }
    }
  }

  const previousShared = new Set(Object.keys(existing?.shared || {}));
  const newlyShared = Object.keys(shared).filter((key) => !previousShared.has(key));
  const version = (existing?.version || 0) + (newlyShared.length ? 1 : 0) || 1;

  const doc: PulseNetworkCardDoc = {
    coupleId,
    skill: PULSE_NETWORK_SKILL,
    season,
    artifactId: PULSE_NETWORK_CARD,
    version,
    individual,
    shared,
    history: [
      ...(existing?.history || []).slice(-19),
      ...(newlyShared.length ? [{ version, at: now(), added: newlyShared }] : []),
    ],
    createdAt: existing?.createdAt || now(),
    updatedAt: now(),
  };

  await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .replaceOne({ coupleId, artifactId: PULSE_NETWORK_CARD }, doc as any, { upsert: true });
  return doc;
}

export async function buildPulseNetworkCardSections(
  db: Db,
  coupleId: string,
  season: string,
  iAmA: boolean,
): Promise<CardSection[]> {
  const config = await getPulseNetworkConfig(db);
  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId, skill: PULSE_NETWORK_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];
  return buildCardSections(config, states, iAmA);
}
