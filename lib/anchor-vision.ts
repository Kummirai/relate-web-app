/**
 * Anchor Club: My Family Vision and 2-Year Goal (single parents).
 *
 * Same shared lesson engine, source library and monthly-check pattern as
 * Anchor's Stress & Emotional Wellbeing skill, so the nine lessons, the card and
 * the private nudge all run on the existing screens and routes.
 *
 * Two things differ from the Spark and Pulse vision programmes. The horizon is
 * 24 months with milestones at 50% and 100% rather than 60 or 36, and the member
 * works alone: there is no spouse on the other side of a vision or a goal, so the
 * two-sided engine is driven by the member on both sides (`solo` in the skill
 * context) and their two support partners only ever receive what the member
 * chooses to share. No notification leaves the member.
 */

import type { Db } from "mongodb";
import type { NextRequest } from "next/server";
import {
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  buildCardSections,
  type CardSection,
  type CommConfig,
  type CommLesson,
  type LessonStateDoc,
} from "./communication";
import { now, resolveUserDoc } from "./couple";
import { ensureSourceDefaults } from "./sources";
import { getLatestMembership } from "./club-join";
import { resolveSession } from "./community-auth";
import { getDb } from "./mongodb";
import { scrubSolo } from "./skill-lessons";
import { errorJson } from "./spark-routine";

export const ANCHOR_VISION_SKILL = "anchor_vision";
export const ANCHOR_VISION_CARD = "anchor_vision_card";
export const ANCHOR_VISION_CONFIG_COLLECTION = "anchor_vision_config";
export const ANCHOR_VISION_NUDGE_COLLECTION = "anchor_vision_nudge";
export const ANCHOR_VISION_MID_SEASON_SUMMARY = "anchor_vision_mid_season_summary";
export const ANCHOR_VISION_SEASON_SUMMARY = "anchor_vision_season_summary";

const CONFIG_ID = "anchor_vision_config";
const CONTENT_VERSION = 1;

/** The 24-month plan shape, repeated here so the lessons and the goal store agree. */
export const ANCHOR_VISION_MONTHS = 24;
export const ANCHOR_VISION_MILESTONES = [
  { phase: 1, name: "Foundation", endsYear: 1, share: 50 },
  { phase: 2, name: "Reach", endsYear: 2, share: 100 },
] as const;
/** The 5% band around the expected line is adjustable in the admin config. */
export const ANCHOR_VISION_STATUS_TOLERANCE_PCT = 5;

/* ------------------------------------------------------------------ */
/* Option lists                                                       */
/* ------------------------------------------------------------------ */

const LISTS: CommConfig["lists"] = {
  /* Shared across lessons */
  yesNo: [
    { id: "yes", label: "Yes" },
    { id: "no", label: "No" },
  ],
  yesNoShare: [
    { id: "yes", label: "Yes, share it" },
    { id: "no", label: "Not yet" },
  ],
  startStatus: [
    { id: "started", label: "Started" },
    { id: "planned", label: "Planned, not started" },
    { id: "not_yet", label: "Not yet" },
  ],

  /* Lesson 1 */
  /** The sentences a member keeps, from the three questions in the reading. */
  visionSentences: [
    { id: "home", label: "Two years from now, our home feels like..." },
    { id: "children", label: "My children will..." },
    { id: "built", label: "I will have built..." },
  ],
  guidingWords: [
    { id: "stability", label: "Stability" },
    { id: "faith", label: "Faith" },
    { id: "love", label: "Love" },
    { id: "courage", label: "Courage" },
    { id: "learning", label: "Learning" },
    { id: "health", label: "Health" },
    { id: "generosity", label: "Generosity" },
    { id: "peace", label: "Peace" },
    { id: "independence", label: "Independence" },
    { id: "joy", label: "Joy" },
    { id: "hope", label: "Hope" },
    { id: "discipline", label: "Discipline" },
  ],
  /** What a member may let their support partners see. Amounts stay off by default. */
  shareOptions: [
    { id: "goal_name", label: "My goal's name" },
    { id: "progress_pct", label: "My progress percentage" },
    { id: "status", label: "My status (Ahead, On track, Behind)" },
    { id: "vision", label: "My vision statement" },
    { id: "amounts", label: "My amounts" },
    { id: "setbacks", label: "My setbacks" },
  ],
  partnerCounts: [
    { id: "two", label: "Both two" },
    { id: "one", label: "One so far" },
    { id: "none", label: "Not yet" },
  ],
  partnerReadiness: [
    { id: "both", label: "Both have accepted" },
    { id: "one", label: "One has accepted" },
    { id: "none", label: "Still waiting" },
  ],
  childShare: [
    { id: "told", label: "I told them a simple version" },
    { id: "later", label: "Not yet, I will choose the right time" },
    { id: "private", label: "I am keeping this one to myself for now" },
  ],

  /* Lesson 2 */
  goalMenu: [
    { id: "children_education", label: "Fund my children's education" },
    { id: "own_studies", label: "Fund my own studies or training" },
    { id: "start_income", label: "Start or grow my income" },
    { id: "reliable_vehicle", label: "Buy a reliable vehicle" },
    { id: "safer_home", label: "Save for a safer or better home" },
    { id: "improve_home", label: "Improve our home" },
    { id: "clear_debt", label: "Clear a major debt" },
    { id: "family_investment", label: "Start a family investment fund" },
  ],
  goalFeel: [
    { id: "comfortable", label: "Comfortable" },
    { id: "stretch", label: "A stretch" },
    { id: "too_much", label: "Too much" },
  ],
  moneyHome: [
    { id: "separate_account", label: "A separate savings account" },
    { id: "savings_group", label: "A savings group I trust" },
    { id: "elsewhere", label: "Another place" },
    { id: "decide_later", label: "I will decide later" },
  ],

  /* Lesson 3 */
  obstacles: [
    { id: "unplanned_expense", label: "An unplanned expense" },
    { id: "irregular_income", label: "Irregular income" },
    { id: "late_support", label: "Support that is late" },
    { id: "money_requests", label: "Requests for money from family or friends" },
    { id: "guilt_spending", label: "Spending to make up for guilt" },
    { id: "quick_money", label: "A quick-money offer" },
    { id: "exhaustion", label: "Exhaustion or lost motivation" },
    { id: "forgetting", label: "Forgetting to save" },
  ],
  /** Paired with an obstacle by the "If this happens, then I will..." builder. */
  goalRules: [
    { id: "move_first", label: "move my goal money the same day I am paid" },
    { id: "use_emergency_pot", label: "use my emergency pot, not my goal pot" },
    { id: "keep_smaller", label: "keep saving a smaller amount instead of stopping" },
    { id: "tell_partner", label: "tell a support partner what happened" },
    { id: "wait_48", label: "wait 48 hours before I buy it" },
    { id: "choose_free", label: "choose something free to do together first" },
    { id: "check_fsca", label: "check the provider with the FSCA before I pay anything" },
    { id: "rest_first", label: "protect my rest and pick the goal up the next week" },
    { id: "automate", label: "set a reminder or an automatic transfer" },
  ],

  /* The monthly routine, used by every check from Lesson 2 onwards */
  setbacks: [
    { id: "unexpected_expense", label: "An unexpected expense" },
    { id: "income_dropped", label: "My income dropped" },
    { id: "support_missing", label: "Support I was expecting did not arrive" },
    { id: "child_came_first", label: "My child's needs came first" },
    { id: "overspending", label: "Overspending" },
    { id: "lost_motivation", label: "I lost motivation" },
    { id: "risky_offer", label: "A risky money offer tempted me" },
    { id: "nothing", label: "Nothing got in the way" },
  ],
  responses: [
    { id: "catch_up", label: "Catch up next month" },
    { id: "spread", label: "Spread the shortfall over the remaining months" },
    { id: "extra_income", label: "Add extra income" },
    { id: "talk_partner", label: "Talk to a support partner" },
  ],
  rulesFollowed: [
    { id: "yes", label: "Yes" },
    { id: "partly", label: "Partly" },
    { id: "no", label: "No" },
    { id: "nothing", label: "Nothing came up" },
  ],

  /* Lesson 4 */
  meetModes: [
    { id: "call", label: "A phone call" },
    { id: "chat", label: "A chat message" },
    { id: "in_person", label: "In person" },
  ],
  checkinWins: [
    { id: "consistent", label: "I saved consistently" },
    { id: "followed_rules", label: "I followed My Rules" },
    { id: "earned_extra", label: "I earned extra" },
    { id: "learned", label: "I learned something" },
    { id: "other_win", label: "Something else" },
  ],
  checkinActions: [
    { id: "same", label: "Keep the same" },
    { id: "increase", label: "Increase my contribution" },
    { id: "start_extra", label: "Start extra income" },
    { id: "finish_paperwork", label: "Finish a paperwork item" },
    { id: "mentor_talk", label: "Talk to a mentor" },
  ],

  /* Lesson 5 */
  goingWell: [
    { id: "saving_consistently", label: "Saving consistently" },
    { id: "following_rules", label: "Following My Rules" },
    { id: "extra_income", label: "Extra income" },
    { id: "partner_support", label: "My partners' support" },
    { id: "clearer_vision", label: "A clearer vision" },
  ],
  midStatuses: [
    { id: "on_track", label: "On track" },
    { id: "behind", label: "Behind" },
    { id: "needs_changing", label: "Needs changing" },
  ],
  fixes: [
    { id: "catch_up_fix", label: "Catch up" },
    { id: "spread_fix", label: "Spread the shortfall" },
    { id: "extra_fix", label: "Add extra income" },
    { id: "lower_target", label: "Lower my target" },
    { id: "partner_fix", label: "Talk to a partner" },
  ],
  fixProgress: [
    { id: "done", label: "Done" },
    { id: "partly_fix", label: "Partly" },
    { id: "not_started", label: "Not started" },
  ],
  celebrations: [
    { id: "family_treat", label: "A family treat that costs little" },
    { id: "walk", label: "A walk" },
    { id: "thank_partner", label: "A thank-you message to a partner" },
    { id: "give_thanks", label: "A moment of thanks" },
    { id: "other_celebrate", label: "Something else" },
  ],

  /* Lesson 6 */
  extraWays: [
    { id: "sell_things", label: "Sell things I do not use" },
    { id: "side_income", label: "A side income" },
    { id: "paid_skills", label: "Use my skills for paid work" },
    { id: "flexible_work", label: "Ask about flexible work" },
    { id: "cancel_subs", label: "Cancel unused subscriptions" },
    { id: "less_data", label: "Reduce airtime or data" },
    { id: "less_transport", label: "Reduce transport costs" },
    { id: "bonus_to_goal", label: "Put bonuses or gifts toward my goal" },
    { id: "savings_group", label: "Join or start a savings group I trust" },
  ],

  /* Lesson 7 */
  paperworkItems: [
    { id: "my_id", label: "My identity document" },
    { id: "child_birth_cert", label: "My child's birth certificate" },
    { id: "proof_residence", label: "Proof of residence" },
    { id: "proof_income", label: "Proof of income" },
    { id: "bank_statements", label: "Bank statements" },
    { id: "goal_quote", label: "A quote for what my goal costs" },
    { id: "school_fee_schedule", label: "School fee schedule" },
    { id: "school_exemption", label: "School fee exemption application" },
    { id: "admission_papers", label: "Admission papers" },
    { id: "nsfas_check", label: "Current NSFAS requirements and dates" },
    { id: "business_plan", label: "A business plan" },
    { id: "business_registration", label: "Business name and registration" },
    { id: "business_account", label: "A business bank account" },
    { id: "licence", label: "A valid driver's licence" },
    { id: "vehicle_insurance", label: "Insurance quotes" },
    { id: "lease_papers", label: "My lease or ownership papers" },
    { id: "debt_statement", label: "A statement of what I owe" },
    { id: "repayment_plan", label: "A repayment plan" },
    { id: "grant_check", label: "Check whether I qualify for the Child Support Grant" },
    { id: "maintenance", label: "A maintenance application" },
    { id: "fsca_check", label: "Confirm a provider is FSCA-authorised" },
    { id: "plan_children", label: "My Plan for My Children" },
  ],
  /** The engine has no dated checklist, so target dates are agreed as windows. */
  paperworkWhens: [
    { id: "this_month", label: "This month" },
    { id: "next_month", label: "Next month" },
    { id: "before_terms", label: "Before the next school term" },
    { id: "by_october", label: "By October" },
    { id: "by_november", label: "By the end of November" },
  ],
  paperworkWho: [
    { id: "alone", label: "Me" },
    { id: "with_partner", label: "Me, with a partner's help" },
    { id: "with_child", label: "Me, with my child" },
  ],
  entitlementChecks: [
    { id: "child_grant", label: "Child Support Grant" },
    { id: "school_exemption", label: "School fee exemption" },
    { id: "maintenance", label: "Child maintenance" },
    { id: "nsfas", label: "NSFAS funding" },
    { id: "plan_children", label: "My Plan for My Children" },
  ],
  paperworkProgress: [
    { id: "none_done", label: "None yet" },
    { id: "one_done", label: "One" },
    { id: "two_done", label: "Two" },
    { id: "three_done", label: "Three or more" },
  ],

  /* Lesson 8 */
  mentorQuestions: [
    { id: "cost", label: "How did you decide what it would cost?" },
    { id: "obstacles", label: "What obstacles did you face, and what did you do?" },
    { id: "differently", label: "What would you do differently?" },
    { id: "children_time", label: "How did you protect your time with your children?" },
    { id: "next_year", label: "What advice do you have for my next year?" },
  ],
  mentorSources: [
    { id: "club_member", label: "An Anchor Club member" },
    { id: "volunteer", label: "A volunteer mentor from RelateWorld" },
    { id: "colleague", label: "A colleague" },
    { id: "church", label: "A leader at my church" },
    { id: "already_known", label: "Someone I already know" },
  ],
  mentorSafety: [
    { id: "public", label: "In a public place" },
    { id: "phone", label: "By phone" },
    { id: "video", label: "By video call" },
  ],

  /* Lesson 9 */
  prouds: [
    { id: "stayed_consistent", label: "I stayed consistent" },
    { id: "kept_rules", label: "I followed My Rules" },
    { id: "earned_extra_9", label: "I earned extra" },
    { id: "paperwork_done", label: "I finished a paperwork item" },
    { id: "learned_mentor", label: "I learned from a mentor" },
    { id: "asked_help", label: "I asked for help" },
    { id: "other_proud", label: "Something else" },
  ],
  helpedLessons: [
    { id: "helped_1", label: "Lesson 1: My Family Vision" },
    { id: "helped_2", label: "Lesson 2: My 2-Year Goal" },
    { id: "helped_3", label: "Lesson 3: Protect My Goal" },
    { id: "helped_4", label: "Lesson 4: My Monthly Check-In" },
    { id: "helped_5", label: "Lesson 5: Mid-Season Check" },
    { id: "helped_6", label: "Lesson 6: Find the Extra" },
    { id: "helped_7", label: "Lesson 7: Get Ready on Paper" },
    { id: "helped_8", label: "Lesson 8: Learn from Those Ahead" },
  ],
  seasonResults: [
    { id: "reached", label: "Reached it" },
    { id: "partly", label: "Partly" },
    { id: "behind_9", label: "Behind" },
  ],
  nextSteps: [
    { id: "raise_contribution", label: "Increase my monthly contribution" },
    { id: "grow_extra", label: "Grow my extra income" },
    { id: "finish_paperwork_9", label: "Finish a paperwork item" },
    { id: "another_mentor", label: "Book another mentor conversation" },
    { id: "keep_same", label: "Keep the same" },
  ],
  holidayHabits: [
    { id: "sunday_call", label: "A Sunday call with a partner" },
    { id: "keep_amount", label: "Keep my goal contribution, even if smaller" },
    { id: "plan_childcare", label: "Arrange childcare early" },
    { id: "one_free_outing", label: "One free outing with the children each week" },
    { id: "protect_rest", label: "Protect my own rest" },
  ],
  thankYouNotes: [
    { id: "thanks_watched", label: "Thank you for noticing how hard this is." },
    { id: "thanks_asked", label: "Thank you for asking me how it is going." },
    { id: "thanks_cheered", label: "Thank you for cheering me on when I wanted to stop." },
    { id: "thanks_honest", label: "Thank you for letting me be honest about a bad month." },
  ],
  visionStillTrue: [
    { id: "still_true", label: "Still true" },
    { id: "edited", label: "I want to edit it" },
  ],
  clarityChange: [
    { id: "less_clear", label: "Less clear" },
    { id: "about_same", label: "About the same" },
    { id: "clearer", label: "Clearer" },
  ],
};

/* ------------------------------------------------------------------ */
/* Lessons                                                            */
/* ------------------------------------------------------------------ */

const LESSON_1: CommLesson = {
  id: "anchor-vis-1",
  order: 1,
  month: 3,
  title: "My Family Vision",
  status: "published",
  reading: {
    title: "A picture of the next two years",
    blocks: [
      {
        kind: "p",
        text: "When you parent alone, the days can be so full that the future disappears. A vision gives it back. It is a picture of what you want life to look like two years from now: for your children, for your home, and for you. Two years is close enough to plan, and far enough to change things.",
      },
      { kind: "h", text: "You and your future self" },
      {
        kind: "p",
        text: "Researchers who study future self-continuity have found that people make better choices today when they picture their future self as vivid, realistic and positive, and feel connected to that person. Many people treat their future self like a stranger, so saving feels like giving money to someone else. In experiments, people who saw realistic, age-progressed images of themselves chose to put more into long-term savings. Writing a letter to your future self is another simple tool that studies link with better choices.",
      },
      {
        kind: "p",
        text: "As a parent, you have another reason to look ahead: your children are part of that future.",
      },
      { kind: "h", text: "What a good family vision looks like" },
      {
        kind: "bullets",
        items: [
          "Specific enough to picture. \"A better life\" is too vague. \"My children and I live in a home where they have their own space to study\" is something you can see.",
          "Yours. Not what others expect of you.",
          "Two years. Close enough to plan.",
          "Written down. It is easier to follow, and to share.",
          "Kind to you. It makes room for rest, not just achievement.",
        ],
      },
      { kind: "h", text: "Three questions to start" },
      {
        kind: "numbered",
        items: [
          "Two years from now, our home feels like...",
          "My children will...",
          "I will have built...",
        ],
      },
      { kind: "h", text: "Choose two people to walk with you" },
      {
        kind: "p",
        text: "You will choose two support partners from Anchor Club. Their job is to cheer you on, check in every month, and ask good questions. A large review of studies found that people who monitor their progress toward a goal are more likely to reach it, and that the effect is stronger when progress is written down or reported to someone else. In South Africa, stokvel members often say that belonging to a group with a common goal and set contributions is a big reason they keep saving. And research on single parents keeps finding the same thing: support matters.",
      },
      { kind: "h", text: "Your children and your vision" },
      {
        kind: "p",
        text: "You decide how much to share with your children, and when. For younger children, a simple picture may be enough: \"We are working toward a bigger room for you.\" Older children may enjoy helping you imagine it.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele, a single mother of two, writes: \"In two years we live in a safe home where my children each have a place to study, and I have finished my diploma.\" Her guiding words are stability and courage. She picks two Anchor Club members as partners and tells them her vision over a call after the children are asleep.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Making your vision only about sacrifice.",
          "Keeping it completely secret.",
          "Making it so big that nothing in the next year points toward it.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if a friend asked me what my family's life will look like in two years, could I describe it in two sentences?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Habakkuk 2:2 invites us to write the vision and make it plain. Proverbs 16:3 commits our work to the Lord, and Psalm 68:5 to 6 speaks of God as a father to the fatherless. Naming what you hope for is not presumption; it is deciding what to work toward.",
      },
    ],
    safetyNote:
      "Your vision is yours to share or keep private. If any part of your family situation feels unsafe, use the Need help? link on any screen before you share anything with another member.",
  },
  sourceIds: ["V1", "V2", "V3", "V4", "V5", "A4", "AV1", "AV2", "AN2"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Picture your family in two years",
      questions: [
        {
          id: "home_feels",
          text: "Two years from now, our home feels like...",
          kind: "text",
          maxLength: 200,
          skippable: true,
        },
        {
          id: "children_will",
          text: "My children will...",
          kind: "text",
          maxLength: 200,
          skippable: true,
        },
        {
          id: "built",
          text: "I will have built...",
          kind: "text",
          maxLength: 200,
          skippable: true,
        },
        {
          id: "future_note",
          text: "A short note from my future self (optional)",
          kind: "text",
          maxLength: 300,
          optional: true,
          skippable: true,
        },
        {
          id: "vision_statement",
          text: "My vision in two sentences",
          kind: "text",
          maxLength: 300,
        },
        { id: "guiding_words", text: "Choose 3 or 4 guiding words", kind: "choice", listId: "guidingWords", max: 4 , skippable: true },
      ],
    },
    {
      id: "vision_agree",
      kind: "agreement",
      title: "Keep the sentences you want",
      fields: [{ id: "vision_kept", label: "The sentences I am keeping", listId: "visionSentences", max: 2 }],
    },
    {
      id: "partners",
      kind: "privateChoice",
      title: "Who walks with you",
      questions: [
        {
          id: "partners_chosen",
          text: "How many support partners have you invited?",
          kind: "choice",
          listId: "partnerCounts",
          skippable: true,
        },
        { id: "share_with", text: "What will my partners see?", kind: "choice", listId: "shareOptions", max: 6 , skippable: true },
        { id: "told_children", text: "Have you shared a version with your children?", kind: "choice", listId: "childShare" , skippable: true },
      ],
    },
    {
      id: "card",
      kind: "card",
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Tell both partners your vision",
    instruction:
      "By call or in person, about ten minutes. Ask each of them to say back what they heard, and to ask you one question.",
  },
  monthlyCheck: {
    questions: [
      { id: "shared_vision", text: "Did I share my vision with my partners?", kind: "choice", listId: "yesNo" , skippable: true },
      {
        id: "clarity",
        text: "How clear is my picture of our life in two years?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices", "partners"], agreements: ["vision_agree"], card: true },
  cardSections: [
    { stepId: "choices", title: "My vision and my guiding words", questions: ["vision_statement", "guiding_words"] },
    { stepId: "vision_agree", title: "The sentences I kept" },
    { stepId: "partners", title: "What my partners see", questions: ["share_with", "told_children"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_2: CommLesson = {
  id: "anchor-vis-2",
  order: 2,
  month: 4,
  title: "My 2-Year Goal",
  status: "published",
  reading: {
    title: "From vision to goal",
    blocks: [
      {
        kind: "p",
        text: "A vision without a goal is a wish. Now you will choose one goal that is worth working toward for the next two years. Everything you do, month by month, will help you reach it.",
      },
      { kind: "h", text: "Why a specific goal works" },
      {
        kind: "p",
        text: "Decades of research on goal setting show that specific, challenging goals lead to better results than vague encouragement such as just do your best. So your goal answers three questions: What exactly? How much? By when? The by when is already set: two years. You choose the goal, and you enter the real cost.",
      },
      { kind: "h", text: "How this connects to Smart Saver" },
      {
        kind: "p",
        text: "Smart Saver covers goals of up to 12 months, such as your emergency fund and saving pots. Keep those going. This lesson is for the bigger goal that takes two years.",
      },
      { kind: "h", text: "Enter the real cost" },
      {
        kind: "p",
        text: "Prices depend on your choices. A school, a course, or a deposit costs different amounts in different places. Do a little research, and use the cost you really expect. The app never fills in an amount for you.",
      },
      { kind: "h", text: "How the app works it out" },
      {
        kind: "p",
        text: "The app divides your target over 24 months. If your goal is R24,000, you save R1,000 a month. Your milestones are half, R12,000, at the end of Year 1, and the full R24,000 at the end of Year 2. By 30 November of Year 1 your season target is R9,000.",
      },
      { kind: "h", text: "Be realistic, and kind to yourself" },
      {
        kind: "p",
        text: "Research on single parents finds that money pressure is one of their biggest stressors, so a goal should stretch you without breaking you. Compare the monthly amount with the budget you built in Smart Saver. Your children's basic needs come first. If the monthly amount makes it hard to cover the basics, choose a lower target or a different goal. A smaller goal that you reach is worth more than a big one you abandon.",
      },
      {
        kind: "p",
        text: "One caution on the debt goal: choose it once your children's basic needs and your emergency basics are covered in Smart Saver.",
      },
      { kind: "h", text: "Where will your goal money live?" },
      {
        kind: "p",
        text: "Decide now. Many people do better when goal money is kept separate from spending money.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato chooses Fund my children's education with a target of R24,000. It works out to R1,000 a month. She checks her budget and sees it is a stretch, so she lowers her target to R18,000, which is R750 a month. She feels comfortable, and she links the goal to her guiding word hope.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Choosing a goal because others expect it.",
          "Guessing the cost instead of checking it.",
          "Picking an amount that squeezes out your rest or your children's needs.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if I save this amount every month, what changes for my children in two years?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Luke 14:28 asks you to count the cost before you build. Proverbs 21:5 links the plans of the diligent with profit. A goal you have counted carefully is a goal you can carry.",
      },
    ],
    safetyNote:
      "Your children's basic needs and your own rest come before this goal. If the monthly amount threatens either, lower the target or change the goal.",
  },
  sourceIds: ["V6", "V4", "A1", "A2", "V7", "AV3", "AV4"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Choose one goal",
      questions: [
        { id: "goal", text: "My goal", kind: "choice", listId: "goalMenu" , skippable: true },
        { id: "linked_word", text: "The guiding word this goal is tied to", kind: "choice", listId: "guidingWords" , skippable: true },
        {
          id: "cost",
          text: "What it really costs, in Rand (check a quote or a fee schedule)",
          kind: "text",
          maxLength: 12,
        },
        { id: "money_home", text: "Where my goal money will live", kind: "choice", listId: "moneyHome" , skippable: true },
        { id: "goal_feel", text: "How does this monthly amount feel?", kind: "choice", listId: "goalFeel" , skippable: true },
      ],
    },
    {
      id: "goal_agree",
      kind: "agreement",
      title: "Commit to my goal",
      fields: [
        { id: "committed_goal", label: "The goal I am committing to", listId: "goalMenu" },
        { id: "commit_word", label: "Linked to my word", listId: "guidingWords" },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Make your first saving",
    instruction: "Put your first monthly amount into your goal money this month, and log it in the app.",
  },
  monthlyCheck: {
    questions: [
      { id: "first_contribution", text: "Did I make my first contribution?", kind: "choice", listId: "yesNo" , skippable: true },
      {
        id: "strain",
        text: "How much strain does the monthly amount put on us? (1 = easy, 5 = very hard)",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["goal_agree"], card: true },
  cardSections: [
    { stepId: "goal_agree", title: "My Goal and my word" },
    { stepId: "choices", title: "My plan", questions: ["cost", "money_home", "goal_feel"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_3: CommLesson = {
  id: "anchor-vis-3",
  order: 3,
  month: 5,
  title: "Protect My Goal",
  status: "published",
  reading: {
    title: "Every goal meets obstacles",
    blocks: [
      {
        kind: "p",
        text: "An unexpected bill. A child who falls ill. Support that does not arrive. A tempting treat after a hard week. These do not mean you have failed. They happen to everyone, and they happen more often when you are the only adult. The people who reach their goals usually decide in advance what they will do when obstacles come.",
      },
      { kind: "h", text: "The WOOP idea" },
      {
        kind: "p",
        text: "The psychologist Gabriele Oettingen developed a method called WOOP: Wish, Outcome, Obstacle, Plan. You name a wish that is challenging but possible, imagine the best result, then honestly name what could get in the way, and make an if-then plan: If this obstacle happens, then I will do this. The approach combines mental contrasting with what researchers call implementation intentions, and it has been tested for goals such as time management and health. A review of dozens of studies found that if-then planning has a medium-to-large effect on reaching goals.",
      },
      { kind: "h", text: "Make it hard to dip in" },
      {
        kind: "p",
        text: "A study in the Philippines offered bank customers a savings account that restricted withdrawals until they reached a goal. About 28% of those offered opened one, and after a year the group offered the account had higher savings than the comparison group. The lesson: where you can, keep your goal money separate and not easy to reach.",
      },
      { kind: "h", text: "Common obstacles for single parents" },
      {
        kind: "bullets",
        items: [
          "Unplanned expenses: a child's illness, school costs, a broken appliance.",
          "Irregular income, or support that is late: plan for months when money is short.",
          "Requests for money from family or friends. Supporting people matters. Plan for it so it does not wreck your goal.",
          "Spending to make up for guilt: buying treats because you could not be there. It is human, and it is worth deciding in advance what you will spend on treats.",
          "Exhaustion and lost motivation.",
        ],
      },
      { kind: "h", text: "Quick-money offers and scams" },
      {
        kind: "p",
        text: "South Africa's FSCA warns about promises of unusually high or guaranteed returns, offers made through social media or messaging apps, and requests for upfront payments. Always check that a provider is authorised. Scams often spread through church groups, family groups and WhatsApp chats, because people trust whoever shares them.",
      },
      { kind: "h", text: "Example rules" },
      {
        kind: "numbered",
        items: [
          "If I get paid, then I move my goal money first, the same day.",
          "If my child needs something unexpected, then I use my emergency pot, not my goal pot.",
          "If my support is late, then I keep saving a smaller amount instead of stopping, and I tell my partner.",
          "If I want a treat I did not plan, then I wait 48 hours.",
          "If someone offers me quick returns, then I check with my partners and verify with the FSCA before I pay anything.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato's biggest obstacle is guilt spending on weekends. Her rule: If I want to buy something for the children I did not plan, then I choose something free to do together first. Her partners know her rule and ask about it at check-ins.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Rules that are too vague, such as be careful.",
          "No plan for months when money is short.",
          "Keeping goal money in the same account as spending money.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is the one thing most likely to stop me, and what will I do when it shows up?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 22:3 describes the prudent person who sees danger and takes refuge. Planning for the hard month is not a lack of faith. It is stewardship.",
      },
    ],
    safetyNote:
      "If someone is pressuring you into a money arrangement you cannot check, or you are afraid of a person who demands money from you, use the Need help? link on any screen.",
  },
  sourceIds: ["V8", "V9", "V10", "V11", "V12", "V13", "V14", "V15", "AV5"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "outcome",
          text: "What will be the best thing about reaching this goal?",
          kind: "text",
          maxLength: 150,
          skippable: true,
        },
        { id: "obstacle_top", text: "My top 3 obstacles", kind: "choice", listId: "obstacles", max: 3 , skippable: true },
      ],
    },
    {
      id: "obstacles",
      kind: "agreement",
      title: "Name the three most likely",
      fields: [
        { id: "obstacle1", label: "Obstacle 1", listId: "obstacles" },
        { id: "obstacle2", label: "Obstacle 2", listId: "obstacles" },
        { id: "obstacle3", label: "Obstacle 3", listId: "obstacles" },
      ],
    },
    {
      id: "rules",
      kind: "sentenceBuilder",
      title: "My Rules",
      instructions:
        "For each obstacle, choose what you will do. The app shows it as one sentence you can read back to your partners.",
      template: "If this happens, then I will {rule}.",
      situationStepId: "obstacles",
      situationField: "obstacle1",
      fields: [{ id: "rule", label: "then I will", listId: "goalRules" }],
      responseListId: "rulesFollowed",
    },
    {
      id: "rules_agree",
      kind: "agreement",
      title: "Share My Rules with my partners",
      fields: [{ id: "share_rules", label: "Do you want your partners to see My Rules?", listId: "yesNoShare" }],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Put one rule into practice",
    instruction:
      "Move your goal money to its separate place, tell your partners your rules, and use one rule at least once this month.",
  },
  monthlyCheck: {
    questions: [
      { id: "obstacle_came", text: "Did an obstacle show up this month?", kind: "choice", listId: "yesNo" , skippable: true },
      { id: "followed_rules", text: "Did I follow My Rules?", kind: "choice", listId: "rulesFollowed" , skippable: true },
      {
        id: "confidence",
        text: "How confident am I that I will reach my goal?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["obstacles", "rules_agree"], builders: ["rules"], card: true },
  cardSections: [
    { stepId: "rules", title: "My Rules" },
    { stepId: "obstacles", title: "What is most likely to stop me" },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_4: CommLesson = {
  id: "anchor-vis-4",
  order: 4,
  month: 6,
  title: "My Monthly Check-In",
  status: "published",
  reading: {
    title: "What accountability is, and what it is not",
    blocks: [
      {
        kind: "p",
        text: "Accountability is not being watched or judged. It is having people who know your goal, ask how it is going, and cheer when you make progress. Your two support partners are there for this. As a single parent, you may often be the one who looks after everyone else. This is a space where someone asks about you.",
      },
      { kind: "h", text: "Why it works" },
      {
        kind: "p",
        text: "Research that combined results from many studies found that people are more likely to reach their goals when they check their progress often, and the effect is stronger when they record it or report it to someone else. South Africans have long used the same idea in stokvels. The National Stokvel Association's chairperson says more than 11 million South Africans are believed to belong to one, and one of its leaders said that accountability to a group with a common goal and set contributions makes it hard not to keep saving. Peer support from other parents also helps with loneliness: single parents who join groups of others in the same position often find understanding, friendship and practical help.",
      },
      { kind: "h", text: "A 15-minute monthly check-in" },
      {
        kind: "p",
        text: "Call or message each partner once a month, perhaps after the children are in bed. Use four steps:",
      },
      {
        kind: "numbered",
        items: [
          "The numbers. Share your progress and status.",
          "One win. Name one thing that went well.",
          "One obstacle. Name one thing that got in the way.",
          "One action. Agree on one action for next month.",
        ],
      },
      {
        kind: "p",
        text: "Questions your partner can ask: How is it going? What got in the way? What will you do next? How can I help?",
      },
      { kind: "h", text: "Ground rules" },
      {
        kind: "bullets",
        items: [
          "Honesty without shame. If you are behind, say so. Being behind is information.",
          "Privacy. What is said in the check-in stays between you.",
          "No lending, no lecturing. Partners support. They do not rescue or judge.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele calls her partner Thabo after the children are asleep. She shares that she is on track, that her support was late this month, and that she will cut back on takeaways. Thabo asks, How can I help? Zanele says, Ask me about the takeaways next time. He does.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Skipping the check-in when you feel behind.",
          "Partners giving advice nobody asked for.",
          "Talking about other people's goals and information.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what would make me honest about a bad month?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 27:17 speaks of iron sharpening iron, and Ecclesiastes 4:9 to 10 that two are better than one, because if one falls the other helps them up. A partner who asks the question is that help.",
      },
    ],
    safetyNote:
      "A support partner never lends you money, judges you, or shares your information. If a partner crosses that line, replace them and tell a club leader.",
  },
  sourceIds: ["V4", "V5", "V16", "V17", "A11", "NC1", "SC10"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Set your check-in",
      questions: [
        { id: "meet_mode", text: "How will you meet?", kind: "choice", listId: "meetModes", max: 3 , skippable: true },
        {
          id: "when_text",
          text: "When will you meet each month? (for example, the first Tuesday after bedtime)",
          kind: "text",
          maxLength: 120,
          skippable: true,
        },
        { id: "partner_ready", text: "Have both partners accepted?", kind: "choice", listId: "partnerReadiness" , skippable: true },
      ],
    },
    {
      id: "first_checkin",
      kind: "agreement",
      title: "Record your first check-in",
      fields: [
        { id: "win", label: "One win", listId: "checkinWins" },
        { id: "action", label: "One action for next month", listId: "checkinActions" },
      ],
    },
    {
      id: "setbacks",
      kind: "privateChoice",
      title: "What got in the way",
      questions: [
        { id: "setback", text: "Did anything get in the way this month?", kind: "choice", listId: "setbacks", max: 3 , skippable: true },
        { id: "response", text: "How will I respond?", kind: "choice", listId: "responses", max: 2 , skippable: true },
        {
          id: "extra_amount",
          text: "Extra amount earned or saved this month, in Rand (optional)",
          kind: "text",
          maxLength: 12,
          optional: true,
          skippable: true,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Hold your first check-in",
    instruction: "Hold a 15-minute monthly check-in with each partner, using the four steps: numbers, win, obstacle, action.",
  },
  monthlyCheck: {
    questions: [
      { id: "held_checkin", text: "Did I hold a check-in this month?", kind: "choice", listId: "yesNo" , skippable: true },
      {
        id: "supported",
        text: "How supported did I feel?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices", "setbacks"], agreements: ["first_checkin"], card: true },
  cardSections: [
    { stepId: "choices", title: "My check-in schedule" },
    { stepId: "first_checkin", title: "My first check-in" },
    { stepId: "setbacks", title: "My setback and my response", questions: ["setback", "response"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_5: CommLesson = {
  id: "anchor-vis-5",
  order: 5,
  month: 7,
  title: "Mid-Season Check",
  status: "published",
  reading: {
    title: "You are halfway",
    blocks: [
      {
        kind: "p",
        text: "This season is about halfway through. It is time to look at real numbers, not feelings.",
      },
      { kind: "h", text: "Why checking matters" },
      {
        kind: "p",
        text: "People who check their progress regularly are more likely to reach their goals, especially when they write progress down. So today you will look at three things: where you are, what is helping, and what you will change.",
      },
      { kind: "h", text: "Being behind is information, not failure" },
      {
        kind: "p",
        text: "If you are behind, you have time to fix it. A small change now is much easier than a big change in November. If you are ahead, celebrate, and keep going. And if the goal is putting too much strain on you or your children, it is fine to lower the target or change the goal. Protecting your family comes first.",
      },
      { kind: "h", text: "Three questions for today" },
      {
        kind: "numbered",
        items: [
          "Where am I? What have I saved compared with where I should be?",
          "What is working, and what is slowing me down?",
          "What is one change I will make for the second half?",
        ],
      },
      {
        kind: "p",
        text: "One change you actually make is worth more than five you only plan.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato is slightly behind because her support was late for two months. She chooses one fix: add a small weekend task to earn R300 a month, and she tells her partners at her next check-in.",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 14:15 says the prudent give thought to their steps. Looking honestly at where you are is part of the plan, not a failure of it.",
      },
    ],
  },
  sourceIds: ["V4", "V11", "A2", "AN3"],
  steps: [
    { id: "reading", kind: "reading" },
    { id: "trend", kind: "trend", title: "My numbers", summaryLessons: ["anchor-vis-1", "anchor-vis-2", "anchor-vis-3", "anchor-vis-4"] },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Private reflection",
      questions: [
        { id: "going_well", text: "What is going well?", kind: "choice", listId: "goingWell", max: 2 , skippable: true },
        { id: "slowing", text: "What is slowing me down?", kind: "choice", listId: "setbacks", max: 2 , skippable: true },
      ],
    },
    {
      id: "status_agree",
      kind: "agreement",
      title: "Confirm my status and choose one fix",
      fields: [
        { id: "status", label: "My status", listId: "midStatuses" },
        { id: "fix", label: "My one change", listId: "fixes" },
        { id: "celebration", label: "My celebration", listId: "celebrations" },
      ],
    },
    {
      id: "share_summary",
      kind: "privateChoice",
      title: "Share with my partners",
      questions: [
        { id: "share_mid", text: "Share my Mid-Season Summary with my partners?", kind: "choice", listId: "yesNoShare" , skippable: true },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Put your fix into action",
    instruction: "Start the one change you chose, and tell your partners about it at your next check-in.",
  },
  monthlyCheck: {
    questions: [
      { id: "fix_done", text: "Did I do my fix?", kind: "choice", listId: "fixProgress" , skippable: true },
      {
        id: "confidence",
        text: "How confident am I that I will reach my goal?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices", "share_summary"], agreements: ["status_agree"], card: true },
  summary: ANCHOR_VISION_MID_SEASON_SUMMARY,
  cardSections: [
    { stepId: "status_agree", title: "My mid-season status, change and celebration" },
    { stepId: "choices", title: "What is working and what is slowing me" },
  ],
  outputs: [ANCHOR_VISION_MID_SEASON_SUMMARY, ANCHOR_VISION_CARD],
};

const LESSON_6: CommLesson = {
  id: "anchor-vis-6",
  order: 6,
  month: 8,
  title: "Find the Extra",
  status: "published",
  reading: {
    title: "Two ways to move faster",
    blocks: [
      {
        kind: "p",
        text: "There are only two ways to reach a goal sooner: bring in a little more, or spend a little less. When you parent alone, time is your scarcest resource, so choose small changes that fit your life, not dramatic ones. Small amounts, repeated every month, add up.",
      },
      { kind: "h", text: "Bring in a little more" },
      {
        kind: "bullets",
        items: [
          "Use a skill people will pay for, in the hours you have: sewing, braiding, tutoring, repairs, cooking, cleaning, design.",
          "Sell what you do not use.",
          "Ask about flexible work or extra hours where it suits your children's routine.",
          "Business support: the government's Small Enterprise Development Agency (Seda, now part of the Small Enterprise Development and Finance Agency) provides business development support, including help with writing a business plan. Ask what is currently available.",
        ],
      },
      { kind: "h", text: "Spend a little less" },
      {
        kind: "bullets",
        items: [
          "Cancel subscriptions you do not use.",
          "Reduce airtime and data spending.",
          "Review transport costs.",
          "The FSCA's My Money guides show how to find spending that does not match your priorities, and you practised this in Smart Saver.",
        ],
      },
      { kind: "h", text: "Check what you are entitled to" },
      {
        kind: "p",
        text: "Some single parents miss out on support that exists for them. Lesson 7 shows you how to check three things: the Child Support Grant from SASSA, school fee exemption at public schools, and the maintenance process if the other parent is responsible for supporting your child. These are not extras. They are support that is meant to reach your family.",
      },
      { kind: "h", text: "Be careful with quick money" },
      {
        kind: "p",
        text: "If an offer promises unusually high or guaranteed returns, asks for an upfront payment, or arrives through a messaging app, treat it as a warning sign. Check with your partners and verify the provider with the FSCA before you pay anything.",
      },
      { kind: "h", text: "Savings groups can add accountability" },
      {
        kind: "p",
        text: "A stokvel can help you keep saving, but only join groups you trust, with clear rules about contributions and payouts.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato picks two ways: sewing school uniform repairs on weekends, about R300 a month, and cancelling a subscription, R90. That is R390 a month, and her monthly check shows she is back On track.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Taking on so much that you have no time left for rest or your children.",
          "Counting extra money as free and spending it.",
          "Falling for quick-money offers.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is one small thing I could start this month?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 13:11 warns that wealth gained hastily dwindles, and Proverbs 14:23 that in all toil there is profit. Steady and small is the shape of this lesson.",
      },
    ],
    safetyNote:
      "Do not take on work that leaves you no time to rest or no one to care for your children. If an offer asks for money up front, do not pay it before you have checked the provider.",
  },
  sourceIds: ["V18", "V19", "V20", "V21", "V13", "A2", "AV6", "AV7"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Pick two ways",
      questions: [
        { id: "ways", text: "My two ways", kind: "choice", listId: "extraWays", max: 2 , skippable: true },
        {
          id: "expected_amount",
          text: "What you expect that will add per month, in Rand",
          kind: "text",
          maxLength: 12,
          skippable: true,
        },
      ],
    },
    {
      id: "ways_agree",
      kind: "agreement",
      title: "My Extra Plan",
      fields: [
        { id: "way1", label: "First way", listId: "extraWays" },
        { id: "way2", label: "Second way", listId: "extraWays" },
        { id: "started", label: "Have you started one?", listId: "startStatus" },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Start one of your two ways",
    instruction: "Start one of the two this month, and put the money toward your goal rather than treating it as free.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "extra_earned",
        text: "Extra amount earned or saved this month, in Rand",
        kind: "text",
        maxLength: 12,
        skippable: true,
      },
      { id: "toward_goal", text: "Did I put it toward my goal?", kind: "choice", listId: "rulesFollowed" , skippable: true },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["ways_agree"], card: true },
  cardSections: [
    { stepId: "ways_agree", title: "My Extra Plan" },
    { stepId: "choices", title: "What I expect it to add", questions: ["expected_amount"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_7: CommLesson = {
  id: "anchor-vis-7",
  order: 7,
  month: 9,
  title: "Get Ready on Paper",
  status: "published",
  reading: {
    title: "Every goal has paperwork, and so does being a single parent",
    blocks: [
      {
        kind: "p",
        text: "Almost every big goal has documents or applications behind it. And parenting alone brings its own paperwork: documents for your children, and support you may be entitled to. Preparing early avoids delays and stress. Government rules, amounts and procedures change, so this lesson points you to the official pages rather than quoting figures. It is not legal advice.",
      },
      { kind: "h", text: "Plan when and where" },
      {
        kind: "p",
        text: "Research on if-then planning shows that deciding in advance when and where you will act helps turn intentions into action. So do not just say, I will sort my documents. Say, On Saturday morning I will collect my child's birth certificate copy.",
      },
      { kind: "h", text: "Paperwork for your goal" },
      {
        kind: "bullets",
        items: [
          "Children's education: school fee schedules, admission papers, and savings account details.",
          "Your own studies: admission requirements, certificates, and funding. NSFAS provides bursaries to eligible students at public universities and TVET colleges. Rules and dates change every year, so check the current rules at nsfas.org.za.",
          "Income or business: a business plan, business name and registration, a business bank account, and supplier quotes.",
          "A vehicle: a valid driver's licence, proof of income, bank statements, quotes and insurance quotes.",
          "A home: ID, proof of income, bank statements, quotes, and any lease or ownership papers.",
          "A debt: a statement of what you owe, and a repayment plan.",
          "An investment fund: ID, proof of address, bank details. Check that any provider is authorised by the FSCA.",
        ],
      },
      { kind: "h", text: "Paperwork for your family: check what you are entitled to" },
      {
        kind: "bullets",
        items: [
          "Child Support Grant. The government provides a Child Support Grant to help primary caregivers with the cost of raising a child. Rules, amounts and how to apply are set out on the government's website and at SASSA offices.",
          "School fee exemption. Parents who cannot afford school fees at a public school can apply to the school governing body for conditional, partial or full exemption. Exemptions are calculated back to the start of the year if you qualify. Ask the school principal or office for the procedure.",
          "Child maintenance. As the primary caregiver, you have the right to apply to a maintenance court for an order that the other parent contributes to your child's support. You apply at the magistrate's court in the district where you live. Documents usually include your ID, your child's birth certificate, proof of residence, a divorce settlement if you have one, and details of the other parent. Many parents apply without a private lawyer. Not paying a court-ordered amount is a criminal offence.",
          "A Plan for My Children, from the Stress and Emotional Wellbeing skill: who would care for them if you were suddenly unwell. Speak to a legal adviser or your local legal aid office about guardianship and a will.",
        ],
      },
      { kind: "h", text: "If contacting the other parent feels unsafe" },
      {
        kind: "p",
        text: "Do not approach them alone. Ask the court clerk for help, or use the Need help? link on any screen. You can apply for a maintenance order without meeting the other parent in person; the court has procedures for this.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele lists six items: her goal's quote, her child's birth certificate copy, a school fee exemption form, her proof of residence, her bank statements, and her Plan for My Children. She gives each a date and an owner, and asks one partner to ask about the first item at their next check-in.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Leaving paperwork until the week you need it.",
          "Waiting for the right time without picking a date.",
          "Assuming you do not qualify without checking.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what paperwork would make the biggest difference for my family, and which item can I finish this week?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 24:27 prepares the work outside and then builds the house. Order before building is wisdom, not worry.",
      },
    ],
    safetyNote:
      "This lesson is general information, not legal advice, and government rules change. Check the official pages linked above, or speak to Legal Aid South Africa or your local court. If contacting the other parent feels unsafe, do not approach them alone: ask the court clerk, or use the Need help? link.",
  },
  sourceIds: [
    "V10",
    "V22",
    "V23",
    "V24",
    "V25",
    "V26",
    "V27",
    "V28",
    "V29",
    "V30",
    "V18",
    "A16",
    "A17",
    "AV8",
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Build your checklist",
      questions: [
        { id: "items", text: "My items (at least 3)", kind: "choice", listId: "paperworkItems", max: 6 , skippable: true },
        { id: "entitlements", text: "Support I have not checked yet", kind: "choice", listId: "entitlementChecks", max: 4 , skippable: true },
      ],
    },
    {
      id: "checklist",
      kind: "agreement",
      title: "Choose your first three",
      fields: [
        { id: "item1", label: "Item 1", listId: "paperworkItems" },
        { id: "item2", label: "Item 2", listId: "paperworkItems" },
        { id: "item3", label: "Item 3", listId: "paperworkItems" },
      ],
    },
    {
      id: "plan",
      kind: "sentenceBuilder",
      title: "Give each item an owner and a date",
      instructions:
        "Decide in advance who will do it and when. This is the if-then planning that makes the difference.",
      template: "I will get this done {when}, and {who}.",
      situationStepId: "checklist",
      situationField: "item1",
      responseListId: "yesNo",
      fields: [
        { id: "when", label: "by", listId: "paperworkWhens" },
        { id: "who", label: "owner", listId: "paperworkWho" },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Finish your first item",
    instruction: "Finish the first item on your checklist and tell a partner you did it.",
  },
  monthlyCheck: {
    questions: [
      { id: "items_done", text: "How many items have I done?", kind: "choice", listId: "paperworkProgress" , skippable: true },
      {
        id: "ready_feel",
        text: "How ready do I feel to act on my goal?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["checklist"], builders: ["plan"], card: true },
  cardSections: [
    { stepId: "checklist", title: "My Paperwork Checklist" },
    { stepId: "plan", title: "Who and when" },
    { stepId: "choices", title: "Support I should check", questions: ["entitlements"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_8: CommLesson = {
  id: "anchor-vis-8",
  order: 8,
  month: 10,
  title: "Learn from Those Ahead",
  status: "published",
  reading: {
    title: "You do not have to learn everything the hard way",
    blocks: [
      {
        kind: "p",
        text: "Someone a few years ahead of you has already made the mistakes and found what works. One good conversation can save you months. And for a single parent, talking to someone who has been where you are can lift more than advice. It reminds you that it can be done.",
      },
      { kind: "h", text: "What research says about mentoring" },
      {
        kind: "p",
        text: "Reviews of dozens of mentoring programmes for young people find that mentoring tends to help. The average benefit is modest, but it is larger when programmes follow good practice and when the mentor and the person being mentored build a strong relationship. The research is mostly about young people, so use it as a guide: choose someone you can talk to honestly, and invest in the relationship.",
      },
      { kind: "h", text: "Who to ask" },
      {
        kind: "p",
        text: "Look for someone a few years ahead of you who has reached something similar to your goal, ideally another single parent who has been through it. This could be an Anchor Club member, a volunteer mentor from the RelateWorld community, a colleague, or a leader at your church. Your partners can help you find someone.",
      },
      { kind: "h", text: "Prepare three questions" },
      {
        kind: "bullets",
        items: [
          "How did you decide what it would cost?",
          "What obstacles did you face, and what did you do?",
          "What would you do differently?",
          "How did you protect your time with your children?",
          "What advice do you have for my next year?",
        ],
      },
      { kind: "h", text: "Be a good mentee" },
      {
        kind: "bullets",
        items: [
          "Respect their time. Thirty minutes is enough, perhaps by phone.",
          "Come prepared.",
          "Listen more than you talk.",
          "Thank them, and tell them what you did with their advice.",
        ],
      },
      { kind: "h", text: "Stay safe" },
      {
        kind: "p",
        text: "Meet in public places or by phone or video, especially with someone you do not know well. Share only what you are comfortable sharing.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele asks a woman from her church, a single mother who finished her diploma while working. She asks how she managed her time and what she wishes she had known. Zanele comes away with one change: to study for thirty minutes after the children are asleep, instead of waiting for a long free evening.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: ["Asking for a lot of time or money.", "Not following up.", "Waiting until you are ready."],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: who is one person ahead of me whose advice I really value?",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Proverbs 11:14 and Proverbs 15:22 both speak of the safety and the success that come from many advisers. Asking is not weakness.",
      },
    ],
    safetyNote:
      "Meet in a public place, or by phone or video. Never pay a mentor, and never hand over money or your ID document to someone you have just met.",
  },
  sourceIds: ["V31", "V32", "A10", "A12", "SC15", "NC2"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Choose who to ask",
      questions: [
        { id: "mentor_source", text: "Who will I ask?", kind: "choice", listId: "mentorSources" , skippable: true },
        { id: "meet_how", text: "How will we meet?", kind: "choice", listId: "mentorSafety", max: 3 , skippable: true },
        {
          id: "mentor_name",
          text: "Their name, if you already know them (optional)",
          kind: "text",
          maxLength: 60,
          optional: true,
          skippable: true,
        },
      ],
    },
    {
      id: "questions",
      kind: "agreement",
      title: "Prepare three questions",
      fields: [
        { id: "q1", label: "Question 1", listId: "mentorQuestions" },
        { id: "q2", label: "Question 2", listId: "mentorQuestions" },
        { id: "q3", label: "Question 3", listId: "mentorQuestions" },
      ],
    },
    {
      id: "held",
      kind: "privateChoice",
      title: "After the conversation",
      questions: [
        { id: "had_talk", text: "Did I have the conversation?", kind: "choice", listId: "yesNo" , skippable: true },
        {
          id: "one_change",
          text: "One thing I will do differently",
          kind: "text",
          maxLength: 150,
          skippable: true,
        },
        { id: "change_started", text: "Have I started my one change?", kind: "choice", listId: "startStatus" , skippable: true },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Hold a 30-minute conversation",
    instruction: "Meet your mentor, or call them. Thank them afterwards, and tell them what you did with their advice.",
  },
  monthlyCheck: {
    questions: [
      { id: "conversation", text: "Did I have the conversation?", kind: "choice", listId: "yesNo" , skippable: true },
      { id: "change_status", text: "Have I started my one change?", kind: "choice", listId: "startStatus" , skippable: true },
    ],
  },
  completion: { choiceSteps: ["choices", "held"], agreements: ["questions"], card: true },
  cardSections: [
    { stepId: "questions", title: "My three questions" },
    { stepId: "held", title: "What I will do differently", questions: ["one_change", "change_started"] },
  ],
  outputs: [ANCHOR_VISION_CARD],
};

const LESSON_9: CommLesson = {
  id: "anchor-vis-9",
  order: 9,
  month: 11,
  title: "End-of-Season Check",
  status: "published",
  reading: {
    title: "Look back, celebrate, look ahead",
    blocks: [
      {
        kind: "p",
        text: "You have come to the end of the season. Look at what you have done: you chose a vision, set a goal, protected it, checked in with your partners, found extra, got your paperwork moving and learned from someone ahead. For a person who is doing it all alone, that is a great deal.",
      },
      { kind: "h", text: "Why reviewing matters" },
      {
        kind: "p",
        text: "People who review their progress and record it are more likely to reach their goals. And people who stay connected to their future self tend to make choices that serve that person. So this month you will look back at the numbers, and look ahead to the family you are building.",
      },
      { kind: "h", text: "The summer break and school holidays" },
      {
        kind: "p",
        text: "The program pauses from December to February, but your goal does not. Keep saving over the break so you start March ahead. School holidays can add pressure for a single parent: the children are home, childcare is harder, and money may be tighter. So plan ahead:",
      },
      {
        kind: "bullets",
        items: [
          "Arrange childcare early, and share it with other parents where you can.",
          "Keep your goal contribution, even if it is a smaller amount.",
          "Keep one or two support contacts you can call.",
          "Choose one small habit to keep through the holidays.",
        ],
      },
      { kind: "h", text: "Three questions for today" },
      {
        kind: "numbered",
        items: [
          "How did I do? Did I reach this season's target?",
          "What did I learn? What helped most, and what was hardest?",
          "What is my first step for next season?",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato reaches 90% of her season target. She marks it Partly, celebrates with her partners, and chooses a first step for next season: to raise her monthly contribution by R100. She rereads her vision and keeps it unchanged. Her summer habit: a Sunday call with a partner.",
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Philippians 3:13 to 14 presses on toward the goal, and Galatians 6:9 says do not grow weary of doing good. Two years is a long time, and you have started it.",
      },
    ],
  },
  sourceIds: ["V4", "V1", "A2", "SC16", "AV9"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "My season results",
      summaryLessons: ["anchor-vis-1", "anchor-vis-2", "anchor-vis-3", "anchor-vis-4", "anchor-vis-5", "anchor-vis-6", "anchor-vis-7", "anchor-vis-8"],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "My reflections",
      questions: [
        { id: "proudest", text: "My proudest moment this season", kind: "choice", listId: "prouds" , skippable: true },
        { id: "biggest_obstacle", text: "My biggest obstacle", kind: "choice", listId: "setbacks" , skippable: true },
        { id: "helped_most", text: "The lesson that helped most", kind: "choice", listId: "helpedLessons" , skippable: true },
        { id: "differently", text: "One thing to do differently next season", kind: "choice", listId: "nextSteps" , skippable: true },
      ],
    },
    {
      id: "season_agree",
      kind: "agreement",
      title: "My Season Summary",
      fields: [
        { id: "result", label: "My result", listId: "seasonResults" },
        { id: "vision_review", label: "My vision", listId: "visionStillTrue" },
        { id: "next_step", label: "My first step next season", listId: "nextSteps" },
        { id: "holiday_habit", label: "My habit for the holidays", listId: "holidayHabits" },
      ],
    },
    {
      id: "thanks",
      kind: "privateChoice",
      title: "Thank my partners",
      questions: [
        { id: "thank_note", text: "My thank-you message", kind: "choice", listId: "thankYouNotes" , skippable: true },
        { id: "share_season", text: "Share my Season Summary with my partners?", kind: "choice", listId: "yesNoShare" , skippable: true },
      ],
    },
    { id: "review", kind: "review", title: "Look back over the season", instructions: "Read your card from Lesson 1 alongside your numbers." },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Close the season with your partners",
    instruction:
      "Hold an end-of-season conversation with each partner, and keep your summer habit. Your goal continues through the break.",
  },
  monthlyCheck: {
    questions: [
      { id: "clarity_now", text: "Compared to March, how clear is my picture of our future?", kind: "choice", listId: "clarityChange" , skippable: true },
      {
        id: "confidence",
        text: "How confident am I that I will reach my goal?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: {
    choiceSteps: ["choices", "thanks"],
    agreements: ["season_agree"],
    reviews: ["review"],
    card: true,
  },
  summary: ANCHOR_VISION_SEASON_SUMMARY,
  cardSections: [
    { stepId: "season_agree", title: "My Season Summary" },
    { stepId: "choices", title: "What I learned" },
  ],
  outputs: [ANCHOR_VISION_SEASON_SUMMARY, ANCHOR_VISION_CARD],
};

/* ------------------------------------------------------------------ */
/* Config                                                             */
/* ------------------------------------------------------------------ */

export const ANCHOR_VISION_CONFIG: CommConfig = {
  skill: ANCHOR_VISION_SKILL,
  planYear: 1,
  timerMinutes: 5,
  displayName: "My Family Vision",
  sensitive: true,
  lists: LISTS,
  help: {
    message:
      "This skill is about saving and planning, not legal or debt advice. If a money offer feels pressuring, or you cannot cover your children's basic needs, please talk to someone you trust, a club leader, or a counsellor. If you are afraid of anyone in your home, or of a former partner, please get help right away: contact emergency services or a crisis line, or ask the court clerk for help.",
    contacts: [],
  },
  lessons: [
    LESSON_1,
    LESSON_2,
    LESSON_3,
    LESSON_4,
    LESSON_5,
    LESSON_6,
    LESSON_7,
    LESSON_8,
    LESSON_9,
  ],
};

/**
 * Private nudge after two high-strain self-ratings in a row. Only the member sees
 * it; it is never shared and never sent as a notification. A goal that is bending
 * a family should be lowered, not pushed through.
 */
export const ANCHOR_VISION_NUDGE = {
  message:
    "Two months of feeling stretched? That is information, not failure. Lower the target, change the goal, or tell a support partner. Your children and your own rest come first.",
  minRating: 4,
  checks: [
    { lessonId: "anchor-vis-2", stepId: "check", questionId: "strain" },
    { lessonId: "anchor-vis-5", stepId: "check", questionId: "confidence" },
    { lessonId: "anchor-vis-9", stepId: "check", questionId: "confidence" },
  ],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensureAnchorVisionDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    await ensureSourceDefaults(db);
    await db
      .collection(ANCHOR_VISION_NUDGE_COLLECTION)
      .createIndex({ coupleId: 1, userId: 1 }, { unique: true })
      .catch(() => undefined);
    const collection = db.collection(ANCHOR_VISION_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...ANCHOR_VISION_CONFIG,
        sensitive: true,
        contentVersion: CONTENT_VERSION,
        statusTolerancePct: ANCHOR_VISION_STATUS_TOLERANCE_PCT,
        planMonths: ANCHOR_VISION_MONTHS,
        milestones: ANCHOR_VISION_MILESTONES,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = ANCHOR_VISION_CONFIG.lessons.map((defaults) => {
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
            lists: { ...ANCHOR_VISION_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...ANCHOR_VISION_CONFIG.help, ...(doc.help || {}) },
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

export async function getAnchorVisionConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(ANCHOR_VISION_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
      return {
        ...ANCHOR_VISION_CONFIG,
        ...rest,
        sensitive: true,
        lists: { ...ANCHOR_VISION_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...ANCHOR_VISION_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return ANCHOR_VISION_CONFIG;
}

/* ------------------------------------------------------------------ */
/* Membership guard                                                   */
/* ------------------------------------------------------------------ */

export type AnchorVisionUser = { db: Db; user: any };

/** Anchor members set their own goal, so this skill needs a membership, not a pair. */
export async function requireAnchorVisionUser(
  request: NextRequest,
): Promise<AnchorVisionUser | { response: Response }> {
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };
  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== "anchor") {
    return { response: errorJson("This skill is for active Anchor Club members.", 403) };
  }
  await ensureAnchorVisionDefaults(db);
  return { db, user };
}

/**
 * The lesson engine is two-sided, so a member setting their own goal is their own
 * pair: the state row is keyed by their user id, they always sit on side A, and the
 * engine mirrors each answer onto side B (`solo` in the skill context). Support
 * partners never sit on either side; they only receive what the member shares.
 * `spouseId` is never notified, because Anchor sends no partner notifications.
 */
export async function resolveAnchorVisionSelf(request: NextRequest) {
  const base = await requireAnchorVisionUser(request);
  if ("response" in base) return null;
  const me = base.user._id.toString();
  return { db: base.db, user: base.user, me, iAmA: true, spouseId: me, coupleId: me };
}

/* ------------------------------------------------------------------ */
/* My Family Plan Card                                                */
/* ------------------------------------------------------------------ */

export type AnchorVisionCardDoc = {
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

/** The card counts as saved once the vision statement and guiding words exist. */
export function anchorVisionCardAgreed(card: AnchorVisionCardDoc | null): boolean {
  return Boolean(card?.individual?.vision_statement?.A?.length && card?.individual?.guiding_words?.A?.length);
}

export async function syncAnchorVisionCard(
  db: Db,
  memberId: string,
  season: string,
): Promise<AnchorVisionCardDoc | null> {
  const existing = (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId: memberId, artifactId: ANCHOR_VISION_CARD })) as unknown as AnchorVisionCardDoc | null;

  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_VISION_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const individual: Record<string, { A?: string[]; B?: string[] }> = {};
  const shared: Record<string, { values: string[]; lessonId: string; agreedAt: Date }> = {
    ...(existing?.shared || {}),
  };

  const config = await getAnchorVisionConfig(db);
  for (const lesson of config.lessons) {
    for (const section of lesson.cardSections || []) {
      const step = (lesson.steps || []).find((candidate) => candidate.id === section.stepId);
      const state = states.find((row) => row.lessonId === lesson.id && row.stepId === section.stepId);
      if (!step || !state) continue;
      if (step.kind === "privateChoice") {
        if (!state.doneA) continue;
        const questions = section.questions?.length
          ? step.questions.filter((question) => section.questions!.includes(question.id))
          : step.questions;
        for (const question of questions) {
          const a = (state.dataA as any)?.[question.id];
          if (!Array.isArray(a) || !a.length) continue;
          individual[question.id] = { A: a.map(String), B: a.map(String) };
        }
      } else if (step.kind === "agreement") {
        if (!state.shared) continue;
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

  const doc: AnchorVisionCardDoc = {
    coupleId: memberId,
    skill: ANCHOR_VISION_SKILL,
    season,
    artifactId: ANCHOR_VISION_CARD,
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
    .replaceOne({ coupleId: memberId, artifactId: ANCHOR_VISION_CARD }, doc as any, { upsert: true });
  return doc;
}

export async function buildAnchorVisionCardSections(
  db: Db,
  memberId: string,
  season: string,
): Promise<CardSection[]> {
  const config = await getAnchorVisionConfig(db);
  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_VISION_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];
  // A solo member's state row carries their answers on both sides so the shared
  // two-sided engine can drive it. Drop the partner side before it leaves here,
  // otherwise the card screen renders their own answers again as "your partner".
  return scrubSolo(buildCardSections(config, states, true), true);
}

/* ------------------------------------------------------------------ */
/* Private strain nudge                                               */
/* ------------------------------------------------------------------ */

function monthKey(reference: Date = now()): string {
  return reference.toISOString().slice(0, 7);
}

/**
 * Two strained months in a row (most recent first) surface a private card asking
 * the member to lower the target rather than push harder. Anchor has no partner on
 * the other side of a goal, so nothing here is ever sent anywhere else.
 */
export async function anchorVisionNudgeFor(
  db: Db,
  memberId: string,
  season: string,
): Promise<{ message: string } | null> {
  const rows = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_VISION_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const ratings: { value: number; at: number }[] = [];
  for (const check of ANCHOR_VISION_NUDGE.checks) {
    const row = rows.find((entry) => entry.lessonId === check.lessonId && entry.stepId === check.stepId);
    if (!row) continue;
    const data = row.dataA as any;
    const doneAt = row.doneAtA;
    const raw = Array.isArray(data?.[check.questionId]) ? data[check.questionId][0] : null;
    const value = Number(raw);
    if (!doneAt || !Number.isFinite(value)) continue;
    ratings.push({ value, at: new Date(doneAt).getTime() });
  }
  ratings.sort((a, b) => b.at - a.at);
  if (ratings.length < 2) return null;
  const [latest, previous] = ratings;
  if (latest.value < ANCHOR_VISION_NUDGE.minRating || previous.value < ANCHOR_VISION_NUDGE.minRating) {
    return null;
  }

  const key = monthKey();
  const record = await db
    .collection(ANCHOR_VISION_NUDGE_COLLECTION)
    .findOne({ coupleId: memberId, userId: memberId } as any);
  if ((record as any)?.lastShownMonth === key) return null;
  await db.collection(ANCHOR_VISION_NUDGE_COLLECTION).updateOne(
    { coupleId: memberId, userId: memberId } as any,
    { $set: { lastShownMonth: key, updatedAt: now() }, $setOnInsert: { createdAt: now() } },
    { upsert: true },
  );
  return { message: ANCHOR_VISION_NUDGE.message };
}
