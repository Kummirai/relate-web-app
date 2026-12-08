/**
 * Pulse Club: Stress and Emotional Wellbeing.
 *
 * Reuses the shared two-sided lesson engine, source library, reveal rules,
 * confirmation rule and monthly-check pattern. Instead of a Spark couple link
 * it runs on a Pulse accountability pair formed with single-use invite codes,
 * the same linking pattern as My Three-Year Vision.
 */

import { MongoServerError, ObjectId, type Db } from "mongodb";
import { randomInt } from "node:crypto";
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
import { currentSeasonKey, now, resolveUserDoc, userDisplayName } from "./couple";
import { resolveSession } from "./community-auth";
import { getDb } from "./mongodb";
import { getLatestMembership } from "./club-join";
import { ensureSourceDefaults } from "./sources";
import { errorJson } from "./spark-routine";

export const PULSE_STRESS_SKILL = "pulse_stress";
export const PULSE_STRESS_CARD = "pulse_stress_card";
export const PULSE_STRESS_CONFIG_COLLECTION = "pulse_stress_config";
export const PULSE_STRESS_PAIRS = "pulse_stress_pairs";
export const PULSE_STRESS_INVITES = "pulse_stress_invites";
export const PULSE_STRESS_NUDGE_COLLECTION = "pulse_stress_nudge";
export const PULSE_STRESS_MID_SEASON_SUMMARY = "pulse_stress_mid_season_summary";
export const PULSE_STRESS_SEASON_SUMMARY = "pulse_stress_season_summary";

const CONFIG_ID = "pulse_stress_config";
const CONTENT_VERSION = 3;
const INVITE_DAYS = 7;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/* ------------------------------------------------------------------ */
/* Content                                                            */
/* ------------------------------------------------------------------ */

const LISTS: CommConfig["lists"] = {
  stressBodySigns: [
    { id: "headaches", label: "Headaches" },
    { id: "tense_muscles", label: "Tense muscles" },
    { id: "stomach", label: "Stomach upset" },
    { id: "heartbeat", label: "A faster heartbeat" },
    { id: "tiredness", label: "Tiredness" },
    { id: "sleep", label: "Trouble sleeping" },
  ],
  stressMindSigns: [
    { id: "worrying", label: "Worrying" },
    { id: "concentrating", label: "Trouble concentrating" },
    { id: "forgetfulness", label: "Forgetfulness" },
    { id: "deciding", label: "Difficulty deciding" },
    { id: "overwhelmed", label: "Feeling overwhelmed" },
    { id: "racing", label: "Racing thoughts" },
  ],
  stressBehaviorSigns: [
    { id: "snapping", label: "Snapping at people" },
    { id: "withdraw", label: "Withdrawing" },
    { id: "sleeping", label: "Sleeping too much or too little" },
    { id: "eating", label: "Eating too much or too little" },
    { id: "busy", label: "Staying too busy" },
    { id: "avoiding", label: "Avoiding things" },
  ],
  stressNeeds: [
    { id: "listening", label: "Listening" },
    { id: "practical", label: "Practical help" },
    { id: "space", label: "Space" },
    { id: "encouragement", label: "Encouragement and reassurance" },
    { id: "rest", label: "A reminder to rest" },
    { id: "praying", label: "Praying together" },
  ],
  checkInWords: [
    { id: "stress_1_5", label: "\u201cHow is your stress today, 1 to 5?\u201d" },
    { id: "space_help_listen", label: "\u201cDo you need space, help or a listen?\u201d" },
    { id: "talk_or_walk", label: "\u201cDo you want to talk or walk?\u201d" },
    { id: "support_now", label: "\u201cHow can I support you right now?\u201d" },
  ],
  checkInCounts: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2 times" },
    { id: "three_plus", label: "3 or more times" },
  ],
  stressSources: [
    { id: "work", label: "Work, study or business pressure" },
    { id: "money", label: "Money" },
    { id: "family", label: "Family and in-laws" },
    { id: "health", label: "Health" },
    { id: "children", label: "Children or pregnancy" },
    { id: "housing", label: "Housing" },
    { id: "future", label: "Uncertainty about the future" },
    { id: "household", label: "A heavy household load" },
    { id: "time", label: "Time pressure" },
    { id: "relative_health", label: "A relative's health" },
    { id: "grief", label: "Grief or loss" },
    { id: "relationship", label: "How we get along" },
  ],
  firstSteps: [
    { id: "monthly_talk", label: "Talk about it once a month" },
    { id: "make_plan", label: "Make a plan together" },
    { id: "take_over_task", label: "One of us takes over a task" },
    { id: "ask_advice", label: "Ask a trusted person for advice" },
    { id: "learn_more", label: "Learn more about it" },
    { id: "professional", label: "Speak to a professional" },
  ],
  stepStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "started", label: "Started" },
    { id: "done", label: "Done" },
  ],
  calmTools: [
    { id: "slow_breathing", label: "Slow breathing" },
    { id: "grounding", label: "Grounding" },
    { id: "walk", label: "A walk" },
    { id: "stretching", label: "Stretching" },
    { id: "prayer_stillness", label: "Quiet prayer or stillness" },
    { id: "music", label: "Music" },
  ],
  resetParts: [
    { id: "reset_breathing", label: "Slow breathing" },
    { id: "reset_grounding", label: "Grounding" },
    { id: "reset_walk", label: "Short walk" },
    { id: "reset_stretching", label: "Stretching" },
    { id: "reset_prayer", label: "Quiet prayer or stillness" },
  ],
  resetMoments: [
    { id: "morning", label: "Morning" },
    { id: "midday", label: "Midday" },
    { id: "before_dinner", label: "Before dinner" },
    { id: "evening", label: "Evening" },
    { id: "bedtime", label: "Bedtime" },
  ],
  thinkingHabits: [
    { id: "catastrophising", label: "Catastrophising" },
    { id: "mind_reading", label: "Mind reading" },
    { id: "fortune_telling", label: "Fortune telling" },
    { id: "all_or_nothing", label: "All-or-nothing thinking" },
    { id: "shoulds", label: "Shoulds and musts" },
  ],
  balancerQuestions: [
    { id: "evidence", label: "What is the evidence?" },
    { id: "friend", label: "What would I tell a friend?" },
    { id: "likely", label: "What is most likely?" },
    { id: "assume", label: "Am I assuming what they think?" },
  ],
  balancerMsgThoughts: [
    { id: "msg_ignoring", label: "They are ignoring me." },
    { id: "msg_wrong", label: "I have done something wrong." },
    { id: "msg_bad", label: "Something bad has happened." },
  ],
  balancerMsgBalanced: [
    { id: "msg_busy", label: "They may be busy. I can ask later." },
    { id: "msg_check", label: "I do not know yet. I can check in kindly." },
    { id: "msg_reply", label: "Most likely they are busy and will reply." },
  ],
  balancerBillThoughts: [
    { id: "bill_ahead", label: "We will never get ahead." },
    { id: "bill_failing", label: "I am failing to provide." },
    { id: "bill_ruin", label: "This will ruin everything." },
  ],
  balancerBillBalanced: [
    { id: "bill_plan", label: "This is tight, and we can make a plan." },
    { id: "bill_problem", label: "One bill is a problem to solve, not a verdict." },
    { id: "bill_adjust", label: "I can talk it through and adjust." },
  ],
  balancedThoughts: [
    { id: "bt_hard_step", label: "This is hard, and I can take one step." },
    { id: "bt_ask", label: "I can ask instead of guessing." },
    { id: "bt_handled", label: "I have handled hard things before." },
    { id: "bt_mistake", label: "One mistake does not decide everything." },
    { id: "bt_can_do", label: "I can do what I can and leave the rest." },
  ],
  threePlusCounts: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2" },
    { id: "three_plus", label: "3 or more" },
  ],
  seasonTools: [
    { id: "tool_breathing", label: "Slow breathing" },
    { id: "tool_reset", label: "The 5-minute reset" },
    { id: "tool_balanced", label: "Balanced thinking" },
    { id: "tool_checkin", label: "Our check-in words" },
    { id: "tool_together", label: "Facing a stress together" },
    { id: "tool_support", label: "Asking for the support we need" },
    { id: "tool_rest", label: "Protecting our rest" },
    { id: "tool_help", label: "Asking for help" },
  ],
  helpOptions: [
    { id: "more_practice", label: "More practice" },
    { id: "reminder", label: "A reminder" },
    { id: "leader_talk", label: "A talk with a leader or mentor" },
    { id: "revisit", label: "Revisiting a lesson" },
    { id: "different_time", label: "A different time of day" },
  ],
  seasonChanges: [
    { id: "reset_3x", label: "Do our reset together three times a week" },
    { id: "checkin_sunday", label: "Use our check-in words every Sunday" },
    { id: "review_stress", label: "Review our top stress together each month" },
    { id: "balance_thought", label: "Practise balancing one thought a week" },
    { id: "rest_evening", label: "Protect an evening for rest" },
  ],
  celebrations: [
    { id: "meal_home", label: "A meal at home" },
    { id: "walk", label: "A walk together" },
    { id: "thank_you_note", label: "A thank-you note" },
    { id: "prayer_thanks", label: "A prayer of thanks" },
    { id: "other", label: "Something else we choose" },
  ],
  practiceStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "sometimes", label: "Sometimes" },
    { id: "most_weeks", label: "Most weeks" },
  ],
  supportTypes: [
    { id: "support_listen", label: "Listening" },
    { id: "support_practical", label: "Practical help" },
    { id: "support_comfort", label: "Comfort" },
    { id: "support_space", label: "Space" },
    { id: "support_reminder", label: "A reminder to rest" },
    { id: "support_prayer", label: "Praying together" },
    { id: "support_fun", label: "Doing something fun together" },
  ],
  notHelpful: [
    { id: "fixing_fast", label: "Fixing too fast" },
    { id: "minimising", label: "Minimising" },
    { id: "taking_over", label: "Taking over without asking" },
    { id: "silence", label: "Silence" },
    { id: "unasked_advice", label: "Giving advice I did not ask for" },
    { id: "rushed", label: "Being rushed" },
  ],
  qualities: [
    { id: "kind", label: "Kind" },
    { id: "patient", label: "Patient" },
    { id: "hardworking", label: "Hardworking" },
    { id: "faithful", label: "Faithful" },
    { id: "funny", label: "Funny" },
    { id: "generous", label: "Generous" },
    { id: "steady", label: "Steady" },
    { id: "listens", label: "A good listener" },
  ],
  supportQuestions: [
    { id: "space_help_listen_comfort", label: "\u201cDo you need me to listen, help, give space or comfort you?\u201d" },
    { id: "what_help_now", label: "\u201cWhat would help right now?\u201d" },
    { id: "talk_or_walk_support", label: "\u201cDo you want to talk or walk?\u201d" },
  ],
  lightenLoad: [
    { id: "evening_task", label: "Share an evening task" },
    { id: "errand", label: "Handle one errand" },
    { id: "morning_routine", label: "Take over a morning routine" },
  ],
  drains: [
    { id: "drain_work", label: "Work or business" },
    { id: "drain_phone", label: "My phone" },
    { id: "drain_household", label: "Household tasks" },
    { id: "drain_family", label: "Family obligations" },
    { id: "drain_church", label: "Church or community commitments" },
    { id: "drain_travel", label: "Travel" },
    { id: "drain_side_income", label: "Side income" },
    { id: "drain_caring", label: "Caring for others" },
  ],
  recharges: [
    { id: "recharge_sleep", label: "Sleep" },
    { id: "recharge_walk", label: "A walk" },
    { id: "recharge_exercise", label: "Exercise" },
    { id: "recharge_prayer", label: "Prayer or quiet time" },
    { id: "recharge_friends", label: "Time with friends" },
    { id: "recharge_hobby", label: "A hobby" },
    { id: "recharge_partner", label: "Time with my accountability partner" },
  ],
  restSlots: [
    { id: "weekday_evening", label: "A weekday evening" },
    { id: "saturday_morning", label: "Saturday morning" },
    { id: "sunday_afternoon", label: "Sunday afternoon" },
    { id: "weekend_morning", label: "A weekend morning" },
  ],
  reduceActions: [
    { id: "reduce", label: "Reduce it" },
    { id: "share", label: "Share it" },
    { id: "keep", label: "Keep it for now" },
  ],
  phoneFree: [
    { id: "first_hour", label: "The first hour at home" },
    { id: "mealtimes", label: "Mealtimes" },
    { id: "bedtime", label: "Bedtime" },
  ],
  threePlusWeeks: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2 weeks" },
    { id: "three_plus", label: "3 or more weeks" },
  ],
  tellFirst: [
    { id: "partner", label: "My accountability partner" },
    { id: "doctor", label: "A doctor or clinic" },
    { id: "counsellor", label: "A counsellor" },
    { id: "leader", label: "A trusted leader" },
    { id: "family", label: "A family member I trust" },
    { id: "friend", label: "A friend" },
  ],
  supportWho: [
    { id: "who_doctor", label: "A doctor or clinic" },
    { id: "who_counsellor", label: "A counsellor" },
    { id: "who_leader", label: "A trusted leader" },
    { id: "who_mentor", label: "A mentor or trusted adviser" },
    { id: "who_family", label: "A family member we trust" },
  ],
  tellPhrases: [
    { id: "not_myself", label: "\u201cI have not been myself lately.\u201d" },
    { id: "extra_support", label: "\u201cI need some extra support.\u201d" },
    { id: "talk_really", label: "\u201cCan we talk about how I am really doing?\u201d" },
  ],
  respondPhrases: [
    { id: "here_for_you", label: "\u201cThank you for telling me. I am here.\u201d" },
    { id: "find_help", label: "\u201cLet us find some help together.\u201d" },
    { id: "come_with", label: "\u201cCan I come with you?\u201d" },
  ],
  proudMoments: [
    { id: "calm_pressure", label: "A calm moment under pressure" },
    { id: "asked_support", label: "Asking for support" },
    { id: "helped_partner", label: "Helping my accountability partner" },
    { id: "protected_rest", label: "Protecting my rest" },
    { id: "balanced_thought", label: "Balancing a worried thought" },
    { id: "faced_together", label: "Facing a stress together" },
    { id: "other_proud", label: "Something else" },
  ],
  nextSteps: [
    { id: "keep_checkin", label: "Keep our monthly check-in words" },
    { id: "reset_weekly", label: "Do our reset together weekly" },
    { id: "review_stress_monthly", label: "Review our top stress each month" },
    { id: "protect_rest", label: "Protect our rest blocks" },
    { id: "revisit_lesson", label: "Revisit a lesson" },
    { id: "mentor", label: "Speak to a mentor or coach" },
  ],
  summerHabits: [
    { id: "summer_reset", label: "A daily 5-minute reset" },
    { id: "summer_checkin", label: "A weekly check-in" },
    { id: "summer_review", label: "A monthly stress review" },
    { id: "summer_rest", label: "Protecting our rest" },
    { id: "summer_prayer", label: "Praying together" },
  ],
  handleCompare: [
    { id: "less_well", label: "Less well" },
    { id: "about_same", label: "About the same" },
    { id: "better", label: "Better" },
  ],
};

const LESSON_1: CommLesson = {
  id: "pulse-str-1",
  order: 1,
  month: 3,
  title: "Understanding Stress",
  status: "published",
  reading: {
    title: "Understanding Stress",
    blocks: [
      {
        kind: "p",
        text: "Every person faces stress, and working toward goals with an accountability partner brings its own pressures too. Stress is the body's reaction to feeling under pressure or threatened, and it often comes with change or challenges such as money worries, work or study demands, or difficulties in relationships. Even good milestones can bring it. Starting a new role, taking on a bigger goal, or planning a major life step can all be stressful.",
      },
      { kind: "h", text: "Stress is not always bad" },
      {
        kind: "p",
        text: "A little can even be motivating. The problem comes when it goes on for a long time. Long-lasting stress wears on both the mind and the body, and can leave you tired, unable to concentrate and easily irritated.",
      },
      { kind: "h", text: "Everyone feels it differently" },
      {
        kind: "p",
        text: "What is stressful varies from person to person. We tend to feel stressed when we think we do not have the resources to handle what we are facing. That means something that flattens your accountability partner may barely bother you, and the other way around.",
      },
      { kind: "h", text: "Stress shows up in three places" },
      {
        kind: "bullets",
        items: [
          "Body: headaches or dizziness, muscle tension, stomach problems, a faster heartbeat.",
          "Mind: trouble concentrating, difficulty making decisions, feeling overwhelmed, constant worry, forgetfulness.",
          "Behavior: being irritable and snappy, sleeping too much or too little, eating too much or too little.",
        ],
      },
      { kind: "p", text: "If any physical symptoms worry you, see a doctor." },
      { kind: "h", text: "Why this matters for accountability partners" },
      {
        kind: "p",
        text: "Stress rarely stays hidden in how we show up. Research on how partners cope together shows that stress is often experienced and navigated between people, not in complete isolation. Tension or harsh reactions can raise stress quickly, while steady, supportive partnership can act as a buffer against stress and help both people stay grounded and committed to their goals.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Since taking on a demanding new role, Sizwe has been snapping at check-ins, sleeping badly and forgetting things. Nandi thinks he is losing interest or upset with her. When Sizwe finally says, \u201cI think I am stressed about work,\u201d Nandi sees things differently. Instead of misreading his mood, they adjust how they check in and look out for each other.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Notice your own signs of stress in your body, mind and behavior.",
          "Name it: \u201cI think I am stressed because...\u201d",
          "Share your signs with your accountability partner so they can recognise them.",
        ],
      },
      {
        kind: "p",
        text: "This skill is about everyday coping, not treatment. The practical skills in this skill take only a few minutes a day. If stress is more than you can bear, please get help from a doctor, counsellor or trusted leader. The Need help? link is on every screen.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Thinking that being stressed means you are weak.",
          "Hiding it when your partner asks how things are going.",
          "Reading your partner's stress as \u201cthey don't care about the goal or about me.\u201d",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what are my first three signs of stress, and does my accountability partner know them?",
      },
    ],
    safetyNote:
      "If stress feels too heavy, or if you are thinking about harming yourself, please get help right away.",
  },
  sourceIds: ["S1", "S2", "S3", "S5", "S6", "SC1", "SC2"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "body_signs",
          text: "When I am stressed, my body often...",
          kind: "choice",
          listId: "stressBodySigns",
          max: 3,
          skippable: true,
        },
        {
          id: "mind_signs",
          text: "When I am stressed, my mind often...",
          kind: "choice",
          listId: "stressMindSigns",
          max: 3,
          skippable: true,
        },
        {
          id: "behavior_signs",
          text: "When I am stressed, I often...",
          kind: "choice",
          listId: "stressBehaviorSigns",
          max: 3,
          skippable: true,
        },
        {
          id: "stress_rating",
          text: "How stressed have I felt in the past month?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "need",
          text: "What I need most from my accountability partner when I am stressed",
          kind: "choice",
          listId: "stressNeeds",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "checkin",
      kind: "agreement",
      title: "Our check-in words",
      fields: [
        { id: "checkin", label: "The words we will use to check in", listId: "checkInWords", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Share your signs",
    instruction:
      "Have a 10-minute talk to share your signs of stress with each other, and use your check-in words at least 3 times this month.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one_two", label: "1 to 2 times" },
      { id: "three_plus", label: "3 or more times" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "stress_rating",
        text: "How stressed did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
      {
        id: "checkin_uses",
        text: "How many times did we use our check-in words?",
        kind: "choice",
        listId: "checkInCounts",
        max: 1,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["checkin"] },
  cardSections: [
    {
      stepId: "choices",
      title: "My signs of stress",
      questions: ["body_signs", "mind_signs", "behavior_signs"],
    },
    { stepId: "choices", title: "What I need when I am stressed", questions: ["need"] },
    { stepId: "checkin", title: "Our check-in words" },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_2: CommLesson = {
  id: "pulse-str-2",
  order: 2,
  month: 4,
  title: "Our Stress Sources",
  status: "published",
  reading: {
    title: "Our Stress Sources",
    blocks: [
      {
        kind: "p",
        text: "Last month you learned to notice the signs of stress. This month you will look at where it comes from. If you know what is causing your stress, it becomes easier to find ways to manage it.",
      },
      { kind: "h", text: "Stress comes from different places for different people" },
      {
        kind: "p",
        text: "Common sources include money worries, pressure at work or in a business, family and in-laws, health, children and pregnancy, housing, and uncertainty about the future. Big changes can add to it, even good ones such as a new home, a new baby or a wedding. Illness, injury and loss weigh heavily too.",
      },
      {
        kind: "p",
        text: "Stress tends to build when we feel we do not have the resources to handle what we are facing. So the goal is not to remove all stress. It is to understand it, and to decide what to do about each part.",
      },
      { kind: "h", text: "Sort each stress source into one of three groups" },
      {
        kind: "bullets",
        items: [
          "We can change it. Example: an overloaded schedule. Look at your commitments, decide what matters most, and let go of what is not essential.",
          "We cannot change it, but we can cope. Example: a long commute or a relative who is unwell. Here you work on how you respond, not on removing it.",
          "We can face it together. Researchers who study how people cope describe several ways accountability partners help each other. Sometimes one partner is mainly affected and the other supports them. Sometimes both are affected and work as a team. Sometimes one partner takes over a few tasks to lighten the other's load.",
        ],
      },
      {
        kind: "p",
        text: "Talking to someone can also help you find a solution, even when it feels hard to explain how you feel.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele and Kagiso both feel stressed about money. When they name it, they discover that Zanele worries most about school fees, and Kagiso about irregular income. They decide to face the school fees together with a monthly talk about the plan. Kagiso agrees to share his worry about income instead of hiding it.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Treating all stress as the same thing.",
          "Trying to fix what cannot be fixed.",
          "Carrying a stress alone that your accountability partner could share.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which of my stress sources am I carrying alone that my accountability partner could help carry?",
      },
    ],
  },
  sourceIds: ["S2", "S3", "S5", "S6", "SC3", "SC4"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "sources",
          text: "My biggest sources of stress right now",
          kind: "choice",
          listId: "stressSources",
          max: 3,
          skippable: true,
        },
      ],
    },
    {
      id: "sort",
      kind: "sort",
      title: "Sort our stress sources",
      instructions:
        "Together, place each source in one group. One of you proposes a sorting; the other agrees or changes an item.",
      sourceStepId: "choices",
      sourceQuestionId: "sources",
      maxItems: 6,
      groups: [
        { id: "change", label: "We can change it" },
        { id: "cope", label: "We can cope with it" },
        { id: "together", label: "We can face it together" },
      ],
    },
    {
      id: "pick",
      kind: "agreement",
      title: "One stress to face together",
      fields: [
        {
          id: "stress_together",
          label: "The stress we will face together this season",
          listId: "stressSources",
          max: 1,
        },
        { id: "first_step", label: "Our first small step", listId: "firstSteps", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Take your first step",
    instruction:
      "Take your first small step this month, and have one 15-minute conversation about the stress you chose.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "started", label: "We started" },
      { id: "done", label: "We did it" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "first_step_status",
        text: "Did we take our first step?",
        kind: "choice",
        listId: "stepStatus",
        max: 1,
        skippable: true,
      },
      {
        id: "weight",
        text: "How much did our chosen stress weigh on me this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], sorts: ["sort"], agreements: ["pick"] },
  cardSections: [
    { stepId: "choices", title: "My biggest stress sources", questions: ["sources"] },
    { stepId: "sort", title: "Our stress sources by group" },
    { stepId: "pick", title: "The stress we face together" },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_3: CommLesson = {
  id: "pulse-str-3",
  order: 3,
  month: 5,
  title: "Calming the Body",
  status: "published",
  reading: {
    title: "Calming the Body",
    blocks: [
      {
        kind: "p",
        text: "Much of the stress response happens in the body: a faster heartbeat, tense muscles, shallow breathing. So one of the quickest ways to feel calmer is to calm the body first. You do not need much time. A few minutes a day is enough to practise these skills.",
      },
      { kind: "h", text: "Tool 1: Slow breathing" },
      {
        kind: "p",
        text: "It is a calming technique that takes only a few minutes and can be done anywhere. Breathe in gently through your nose and out through your mouth. Some people find it helpful to count steadily from 1 to 5 on the way in. You may not reach 5 at first, and that is fine. It works best when it becomes part of your daily routine, and it is easiest to learn when you start while you are calm.",
      },
      { kind: "h", text: "Tool 2: Grounding" },
      {
        kind: "p",
        text: "Grounding means bringing your attention to the present, to your surroundings and what you are doing, instead of getting caught in worries. A simple way: notice 3 things you can see, 3 things you can hear and 3 things you can touch.",
      },
      { kind: "h", text: "Tool 3: Movement" },
      {
        kind: "p",
        text: "A daily walk is a small step that can make a big difference. Exercise raises your body's natural mood boosters, and relaxation exercises and yoga can reduce stress too.",
      },
      { kind: "h", text: "Our 5-minute reset" },
      {
        kind: "numbered",
        items: [
          "2 minutes: slow breathing.",
          "1 minute: grounding (see, hear, touch).",
          "2 minutes: gentle movement, such as stretching or a short walk.",
        ],
      },
      { kind: "p", text: "If it is meaningful to you, add a moment of quiet prayer or stillness." },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Nandi and Sipho are both tired at the end of the day. They agree on a reset together on the veranda before dinner: breathe, name what they can see and hear, then walk once around the yard. It takes five minutes, and dinner feels calmer.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Waiting until you are overwhelmed before trying a tool for the first time.",
          "Expecting instant results instead of practising a little each day.",
          "Forcing the breath instead of letting it flow gently.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which of these three tools could I do every day, even for two minutes?",
      },
    ],
    safetyNote:
      "If you have breathing problems or another medical condition, talk to a doctor before trying breathing exercises. If an exercise makes you dizzy or uncomfortable, stop. You can always try another tool.",
  },
  sourceIds: ["S1", "S4", "S5", "S11", "S12", "S13", "SC5", "SC6"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "breathe",
      kind: "breathing",
      title: "Slow breathing",
      minutes: 3,
      mode: "breathe",
      prompt: "Breathe in gently through your nose, and out through your mouth. Let the breath flow.",
      safetyText:
        "If you have breathing problems or another medical condition, talk to a doctor before trying breathing exercises. If you feel dizzy or uncomfortable, stop. You can always try another tool.",
    },
    {
      id: "ground",
      kind: "breathing",
      title: "Grounding",
      minutes: 1,
      mode: "grounding",
      prompt: "Notice 3 things you can see, 3 things you can hear and 3 things you can touch.",
      safetyText: "If this feels uncomfortable, stop. You can try another tool another time.",
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "calm_rating",
          text: "How calm do I feel right now?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "tools",
          text: "Which tools suit me best?",
          kind: "choice",
          listId: "calmTools",
          max: 2,
          skippable: true,
        },
        {
          id: "reset_parts",
          text: "For my own 5-minute reset I would like...",
          kind: "choice",
          listId: "resetParts",
          max: 3,
          skippable: true,
        },
      ],
    },
    {
      id: "reset_agree",
      kind: "agreement",
      title: "Our 5-minute reset",
      fields: [
        {
          id: "shared_moment",
          label: "When we will do a reset together",
          listId: "resetMoments",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    {
      id: "challenge",
      kind: "dailyChallenge",
      title: "7-Day Reset Challenge",
      instruction:
        "Do your 5-minute reset on as many of the next 7 days as you can. Tap Done today when you have done it.",
      days: 7,
    },
    { id: "check", kind: "monthlyCheck" },
  ],
  monthlyCheck: {
    questions: [
      {
        id: "reset_days",
        text: "How many days did I do my reset?",
        kind: "auto",
        skippable: true,
      },
      {
        id: "calm_month",
        text: "How calm did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { exercises: ["breathe", "ground"], choiceSteps: ["choices"], agreements: ["reset_agree"] },
  cardSections: [
    { stepId: "choices", title: "My reset", questions: ["reset_parts"] },
    { stepId: "reset_agree", title: "Our shared reset moment" },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_4: CommLesson = {
  id: "pulse-str-4",
  order: 4,
  month: 6,
  title: "Healthy Thinking",
  status: "published",
  reading: {
    title: "Healthy Thinking",
    blocks: [
      {
        kind: "p",
        text: "What we think about a situation affects how we feel and what we do. When we are stressed, our thoughts often get louder and less fair. Everyone has worrying thoughts. It is a normal part of having a human mind. The skill is to notice them and not simply believe them.",
      },
      { kind: "h", text: "Common unhelpful thinking habits" },
      {
        kind: "bullets",
        items: [
          "Catastrophising: jumping straight to the worst outcome. \u201cIf I make this mistake, I will lose my job.\u201d",
          "Mind reading: assuming you know what someone else is thinking. \u201cShe is quiet, so she must be angry with me.\u201d",
          "Fortune telling: predicting that something bad will happen.",
          "All-or-nothing thinking: seeing things as completely good or completely bad.",
          "Shoulds and musts: putting strict rules on yourself and others.",
        ],
      },
      {
        kind: "p",
        text: "These thoughts can feel convincing, but they are habits, and habits can change with practice. Trying to push a thought away usually makes it stronger. What helps is gently noticing it, questioning how accurate it is, and practising a more balanced thought.",
      },
      { kind: "h", text: "A way to step back" },
      {
        kind: "p",
        text: "Try saying, \u201cI am having the thought that...\u201d in front of the thought. It creates a little distance. Then ask yourself:",
      },
      {
        kind: "bullets",
        items: [
          "What is the evidence for this thought, and what is the evidence against it?",
          "What would I tell a friend who had this thought?",
          "What is most likely to happen?",
          "Am I assuming I know what someone else thinks?",
        ],
      },
      {
        kind: "p",
        text: "A balanced thought is not forced positivity. It is a fairer, more accurate thought. \u201cI am worried about this meeting. I have handled hard meetings before, and I can prepare.\u201d",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Themba is late home and hasn't called. Lerato thinks, \u201cHe doesn't care about me.\u201d She notices the habit: mind reading. She asks herself, \u201cWhat is most likely?\u201d and decides, \u201cHe is probably stuck at work. I will ask him when he arrives.\u201d The evening goes well.",
      },
      { kind: "h", text: "Why this matters for accountability partners" },
      {
        kind: "p",
        text: "Mind reading is common between partners. Many misunderstandings start with a guess about what the other is thinking.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Trying to stop thinking the thought.",
          "Replacing a worried thought with a false, over-positive one.",
          "Using these skills to argue your accountability partner out of their feelings.",
        ],
      },
      {
        kind: "p",
        text: "A reminder. These are everyday skills, not treatment. If distressing thoughts stay with you and are hard to cope with, please talk to a doctor or counsellor.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which unhelpful thinking habit do I notice most when I am stressed?",
      },
    ],
  },
  sourceIds: ["S1", "S14", "S15", "S16", "SC7", "SC8"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "habits",
          text: "Thinking habits I notice in myself when I am stressed",
          kind: "choice",
          listId: "thinkingHabits",
          max: 2,
          skippable: true,
        },
      ],
    },
    {
      id: "balancer",
      kind: "thoughtBalancer",
      title: "Thought balancer",
      instructions:
        "For each everyday situation, build a chain together with your accountability partner: the stressful thought, the habit, a question to ask, and a balanced thought.",
      scenarios: [
        {
          id: "unanswered_message",
          label: "A message goes unanswered",
          thoughtListId: "balancerMsgThoughts",
          habitListId: "thinkingHabits",
          questionListId: "balancerQuestions",
          balancedListId: "balancerMsgBalanced",
        },
        {
          id: "higher_bill",
          label: "A bill arrives that is higher than expected",
          thoughtListId: "balancerBillThoughts",
          habitListId: "thinkingHabits",
          questionListId: "balancerQuestions",
          balancedListId: "balancerBillBalanced",
        },
      ],
    },
    {
      id: "reflect",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "helpful_rating",
          text: "How helpful was it to step back from the thought?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "habit_watch",
          text: "My thinking habit to watch",
          kind: "choice",
          listId: "thinkingHabits",
          max: 1,
          skippable: true,
        },
        {
          id: "balanced_use",
          text: "A balanced thought I will use",
          kind: "choice",
          listId: "balancedThoughts",
          max: 1,
          skippable: true,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Catch one thought",
    instruction:
      "This month, notice one unhelpful thought. Say \u201cI am having the thought that...\u201d and find a balanced thought. Tell your accountability partner about it once.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "once", label: "Once" },
      { id: "more", label: "More than once" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "caught_count",
        text: "How many times did I catch an unhelpful thought and balance it?",
        kind: "choice",
        listId: "threePlusCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "bothered",
        text: "How much did unhelpful thoughts bother me this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices", "reflect"], balancers: ["balancer"] },
  cardSections: [
    { stepId: "reflect", title: "My thinking habit to watch", questions: ["habit_watch"] },
    { stepId: "reflect", title: "My balanced thought", questions: ["balanced_use"] },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_5: CommLesson = {
  id: "pulse-str-5",
  order: 5,
  month: 7,
  title: "Mid-Season Check",
  status: "published",
  reading: {
    title: "Mid-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You are about halfway through the season. This is a good time to look at what is helping and what is not.",
      },
      {
        kind: "p",
        text: "Small, regular practice is what works. A few minutes a day is enough for the skills you have learned. And reducing your stress does more than help you feel better today. It may also protect your health over the long term.",
      },
      {
        kind: "p",
        text: "So far you have learned: understanding stress and your signs, our stress sources, calming the body, and healthy thinking.",
      },
      {
        kind: "p",
        text: "Today you will look at how things have moved, choose the tool that helps most, name the one that is hardest, and agree one change for the second half of the season. One change you actually make is worth more than five you only plan.",
      },
    ],
  },
  sourceIds: ["S1", "S5", "SC9"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "How the season is going",
      summaryLessons: ["pulse-str-1", "pulse-str-2", "pulse-str-3", "pulse-str-4"],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "tool_best",
          text: "Which tool helps me most?",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "tool_hardest",
          text: "Which is hardest for me?",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "help_most",
          text: "What would help most?",
          kind: "choice",
          listId: "helpOptions",
          max: 2,
          skippable: true,
        },
      ],
    },
    {
      id: "change",
      kind: "agreement",
      title: "One change for the second half",
      fields: [
        { id: "change_one", label: "Our one change", listId: "seasonChanges", max: 1 },
        { id: "celebration", label: "How we will celebrate progress", listId: "celebrations", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Start your one change",
    instruction: "Put your one change into practice starting today.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "started", label: "We started" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "change_practice",
        text: "Did we practise our one change?",
        kind: "choice",
        listId: "practiceStatus",
        max: 1,
        skippable: true,
      },
      {
        id: "stress_rating",
        text: "How stressed did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["change"] },
  cardSections: [{ stepId: "change", title: "Our one change this season" }],
  summary: PULSE_STRESS_MID_SEASON_SUMMARY,
  outputs: [PULSE_STRESS_MID_SEASON_SUMMARY],
};

const LESSON_6: CommLesson = {
  id: "pulse-str-6",
  order: 6,
  month: 8,
  title: "Supporting Each Other",
  status: "published",
  reading: {
    title: "Supporting Each Other",
    blocks: [
      {
        kind: "p",
        text: "When one of you is stressed, you both feel it. Researchers who study how people cope with stress now see it as something shared between partners, not only a personal problem. And how partners cope together matters. Studies find that when partners support each other through stress, satisfaction with the relationship is higher. Hostile reactions do the opposite: they can raise stress straight away. A close partnership can be a buffer against stress.",
      },
      { kind: "h", text: "Four ways to support your accountability partner" },
      {
        kind: "bullets",
        items: [
          "Listen. Let them talk without fixing, using Listen, Reflect, Check from the Communication skill.",
          "Practical help. Take over a few tasks to lighten their load.",
          "Comfort. A hug, kind words, a reminder that you are on their side.",
          "Space. Some people need a little time alone to settle. Ask, and agree when you will check in.",
        ],
      },
      { kind: "h", text: "Ask, do not guess" },
      {
        kind: "p",
        text: "Your partner's needs may differ from yours. A simple question works best: \u201cDo you need me to listen, to help, to give you space, or to comfort you?\u201d",
      },
      { kind: "h", text: "When you are both stressed" },
      {
        kind: "p",
        text: "Do not compete over who has it worse. Face it as a team: choose one thing you will tackle together, and do it side by side.",
      },
      {
        kind: "p",
        text: "The supporter needs support too. Supporting your accountability partner can also lower your own stress, because their wellbeing affects yours. But you cannot pour from an empty cup. Keep up your own rest and reset.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Bongani comes home exhausted. Ayanda used to jump to solutions. This time she asks, \u201cDo you need me to listen, to help, or to give you space?\u201d Bongani says, \u201cListen, for ten minutes.\u201d She listens, reflects what she heard, and then offers to cook. Bongani feels carried, not managed.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Fixing before listening.",
          "Taking a stressed partner's snapping personally.",
          "Minimising (\u201cIt is not that bad\u201d).",
          "Offering support in a way your partner does not want.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: do I know which kind of support my accountability partner wants most right now?",
      },
    ],
  },
  sourceIds: ["S5", "S6", "S7", "SC1", "SC10", "SC11"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "support_helps",
          text: "When I am stressed, the support that helps me most is...",
          kind: "choice",
          listId: "supportTypes",
          max: 2,
          skippable: true,
        },
        {
          id: "not_helpful",
          text: "What is not helpful when I am stressed?",
          kind: "choice",
          listId: "notHelpful",
          max: 2,
          skippable: true,
        },
      ],
    },
    {
      id: "practice",
      kind: "scenario",
      title: "Practise asking",
      instructions:
        "Take turns. The supporter asks, \u201cDo you need me to listen, help, give you space or comfort you?\u201d and then responds to the answer. Swap roles when you are done.",
      scenarios: [
        {
          id: "tired_home",
          label: "One of you comes home tired after a long day",
          options: [],
        },
        {
          id: "family_worry",
          label: "One of you is worried about a family matter",
          options: [],
        },
      ],
    },
    {
      id: "reflect",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "supported_rating",
          text: "How supported did I feel in this exercise?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "partner_did_well",
          text: "One thing my partner did well",
          kind: "choice",
          listId: "qualities",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "promise",
      kind: "agreement",
      title: "Our support promise",
      fields: [
        {
          id: "ask_question",
          label: "When one of us says \u201cI am stressed,\u201d we will first ask...",
          listId: "supportQuestions",
          max: 1,
        },
        {
          id: "lighten",
          label: "One practical way we will lighten each other's load",
          listId: "lightenLoad",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use your support question",
    instruction:
      "Use your support question at least twice this month when your accountability partner is stressed, and practise one way of lightening the load.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one_two", label: "1 to 2 times" },
      { id: "three_plus", label: "3 or more times" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "supported",
        text: "How supported did I feel by my accountability partner this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
      {
        id: "asked_count",
        text: "How many times did we ask the support question?",
        kind: "choice",
        listId: "threePlusCounts",
        max: 1,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices", "reflect"], scenarios: ["practice"], agreements: ["promise"] },
  cardSections: [
    { stepId: "choices", title: "The support that helps me most", questions: ["support_helps"] },
    { stepId: "promise", title: "Our support promise" },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_7: CommLesson = {
  id: "pulse-str-7",
  order: 7,
  month: 9,
  title: "Rest, Boundaries and Balance",
  status: "published",
  reading: {
    title: "Rest, Boundaries and Balance",
    blocks: [
      {
        kind: "p",
        text: "Rest is not a reward for finishing everything. It is part of staying well. Many people run on empty because they say yes to everything and rest only when they collapse.",
      },
      { kind: "h", text: "Look at your commitments" },
      {
        kind: "p",
        text: "One simple way to lower stress is to list all your commitments, rate your priorities, and let go of tasks that are not essential. Time-management habits and setting aside time for yourself also help.",
      },
      { kind: "h", text: "Protect three kinds of rest" },
      {
        kind: "bullets",
        items: [
          "Body rest: enough sleep, regular meals and some movement. Regular exercise can improve mood and help sleep.",
          "Mind rest: moments without screens or problems to solve. Even a short quiet time helps.",
          "Heart rest: time with people and things that fill you up, such as friends, a hobby, worship or prayer.",
        ],
      },
      { kind: "h", text: "Saying no kindly" },
      {
        kind: "p",
        text: "Boundaries protect your relationship and your health. You can say, \u201cI would love to, but I cannot take that on right now,\u201d and mean it. Decide together before you say yes to big requests.",
      },
      { kind: "h", text: "Watch how you cope" },
      {
        kind: "p",
        text: "When people are stressed, some turn to overeating, smoking or other habits that bring more problems. Try not to use alcohol, cigarettes, gambling or drugs to deal with stress.",
      },
      {
        kind: "p",
        text: "Relationships help. Time with people you trust is a buffer against stress, and so is time with your accountability partner.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Chipo and Tafara realise every evening is booked: work, family visits, church tasks, errands. They agree to protect Wednesday evening, and each chooses one commitment to reduce for a season. They feel the relief within weeks.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Treating rest as laziness.",
          "Saying yes first and regretting it later.",
          "Planning rest only \u201cwhen things calm down.\u201d",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is the one thing I could say no to this season, and what rest would I protect instead?",
      },
    ],
  },
  sourceIds: ["S2", "S3", "S5", "S17", "SC12", "SC13"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "drains",
          text: "What drains my time and energy most?",
          kind: "choice",
          listId: "drains",
          max: 3,
          skippable: true,
        },
        {
          id: "recharges",
          text: "What recharges me?",
          kind: "choice",
          listId: "recharges",
          max: 3,
          skippable: true,
        },
        {
          id: "rest_block",
          text: "My weekly rest block",
          kind: "choice",
          listId: "restSlots",
          max: 1,
          skippable: true,
        },
        {
          id: "reduce_commitment",
          text: "One commitment I will reduce or share this season",
          kind: "choice",
          listId: "drains",
          max: 1,
          skippable: true,
        },
        {
          id: "reduce_action",
          text: "What I will do with it",
          kind: "choice",
          listId: "reduceActions",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "rest_agree",
      kind: "agreement",
      title: "Our Rest Plan",
      fields: [
        { id: "rest_together", label: "Our weekly time together", listId: "restSlots", max: 1 },
        { id: "phone_free", label: "Our phone-free time", listId: "phoneFree", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Protect your rest",
    instruction:
      "Protect your rest blocks for 3 of the next 4 weeks, and keep one phone-free time together.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one_two", label: "1 to 2 weeks" },
      { id: "three_plus", label: "3 or more weeks" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "rest_weeks",
        text: "How many weeks did I protect my rest block?",
        kind: "choice",
        listId: "threePlusWeeks",
        max: 1,
        skippable: true,
      },
      {
        id: "rested",
        text: "How rested did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["rest_agree"] },
  cardSections: [
    {
      stepId: "choices",
      title: "My rest plan",
      questions: ["rest_block", "reduce_commitment", "reduce_action"],
    },
    { stepId: "rest_agree", title: "Our rest plan together" },
  ],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_8: CommLesson = {
  id: "pulse-str-8",
  order: 8,
  month: 10,
  title: "When It Is More Than Stress",
  status: "published",
  reading: {
    title: "When It Is More Than Stress",
    blocks: [
      {
        kind: "p",
        text: "Most stress passes, especially when you use the tools you have learned. But sometimes stress grows into something heavier. Knowing the difference, and asking for help early, is a sign of strength.",
      },
      { kind: "h", text: "Stress that goes on" },
      {
        kind: "p",
        text: "Long-term or severe stress can leave you drained in body, mind and heart. Some people call this burn-out. The World Health Organization describes burn-out as a result of long-lasting stress at work that has not been well managed, marked by feeling exhausted, feeling distant or negative about your job, and feeling less effective. It is described as an occupational phenomenon, not a medical condition, and it applies to work.",
      },
      { kind: "h", text: "Low mood and worry" },
      {
        kind: "p",
        text: "A low mood often gets better after a few days or weeks. But a low mood that lasts two weeks or more can be a sign of depression. Other signs can include not enjoying things you used to enjoy, feeling hopeless, and not being able to concentrate. Anxiety, such as worry, dread or fear that is hard to control, can also grow beyond everyday stress.",
      },
      {
        kind: "p",
        text: "You cannot tell by yourself exactly what is happening. A doctor or counsellor can help.",
      },
      { kind: "h", text: "It is time to get help if" },
      {
        kind: "bullets",
        items: [
          "you are struggling to cope with stress, a low mood or anxiety,",
          "the things you are trying yourself are not helping, or",
          "it is affecting your daily life or your relationship.",
        ],
      },
      {
        kind: "p",
        text: "If you ever have thoughts of harming yourself, or your accountability partner tells you they do, please get help right away. Contact emergency services or a crisis line, or tell someone you trust immediately. A mental health emergency should be taken as seriously as a physical emergency.",
      },
      { kind: "h", text: "If your accountability partner is struggling" },
      {
        kind: "bullets",
        items: [
          "Listen without judging. Avoid \u201cjust cheer up\u201d or \u201cothers have it worse.\u201d",
          "Tell them you care, and that you will help them find support.",
          "Offer to go with them to see a doctor or counsellor.",
          "Keep checking in with kindness.",
        ],
      },
      {
        kind: "p",
        text: "If you are the one struggling, tell your accountability partner, even if it is hard. You do not have to find the words perfectly. \u201cI have not been myself, and I need help\u201d is enough. Talking to someone can reduce the load.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Joseph notices that Mercy has seemed flat for weeks. She has stopped enjoying things and is not sleeping well. He does not tell her to cheer up. He says, \u201cI have noticed you seem very low, and I care about you. Would you like me to come with you to the clinic?\u201d Mercy agrees, and she feels less alone.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Waiting until it is a crisis.",
          "Hiding it to protect your partner or your image.",
          "Thinking that prayer and professional help cannot go together. They can.",
        ],
      },
      {
        kind: "p",
        text: "This skill teaches everyday coping, not treatment. If you are worried about yourself or your partner, please speak to a doctor, counsellor or trusted leader.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if I were struggling, would I know who to tell, and would my accountability partner know how to help?",
      },
    ],
    safetyNote:
      "If you are thinking about harming yourself, please get help right now. Contact emergency services or a crisis line, or tell someone you trust straight away.",
  },
  sourceIds: ["S2", "S3", "S5", "S8", "S9", "S17", "S18", "SC14", "SC15"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "reflection",
      kind: "reflection",
      title: "A private moment",
      intro:
        "This is only for you. Nothing here is saved, scored or shared. Tick anything you have noticed for two weeks or more.",
      items: [
        "Feeling low or hopeless",
        "Not enjoying things I used to",
        "Constant worry that is hard to control",
        "Trouble sleeping",
        "Changes in appetite",
        "Trouble concentrating",
        "Feeling exhausted all the time",
        "Feeling cut off from people",
        "Thinking about harming myself",
      ],
      supportText:
        "If several of these have lasted two weeks or more, or you are struggling to cope, please talk to a doctor, counsellor or trusted leader.",
      urgentItem: "Thinking about harming myself",
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "tell_first",
          text: "If I were struggling, who would I want to tell first?",
          kind: "choice",
          listId: "tellFirst",
          max: 1,
          skippable: true,
        },
        {
          id: "comfort_tell",
          text: "How comfortable would I feel telling my accountability partner I was struggling?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
      ],
    },
    {
      id: "plan",
      kind: "agreement",
      title: "Our Support Plan",
      fields: [
        { id: "who_help", label: "Who we would go to for help", listId: "supportWho", max: 3 },
        {
          id: "tell_phrase",
          label: "How we will tell each other we are struggling",
          listId: "tellPhrases",
          max: 1,
        },
        { id: "respond_phrase", label: "How we will respond", listId: "respondPhrases", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Save one support contact",
    instruction:
      "Save one support contact (a clinic, counsellor or leader) in both of your phones, and have a 10-minute talk about how you are really doing.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "One of us" },
      { id: "both", label: "Both of us" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "comfort_open",
        text: "How comfortable was I telling my accountability partner how I was really doing this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
      {
        id: "checkin_count",
        text: "How many times did we check in about how we are doing?",
        kind: "choice",
        listId: "threePlusCounts",
        max: 1,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["plan"] },
  cardSections: [{ stepId: "plan", title: "Our support plan" }],
  outputs: [PULSE_STRESS_CARD],
};

const LESSON_9: CommLesson = {
  id: "pulse-str-9",
  order: 9,
  month: 11,
  title: "End-of-Season Check",
  status: "published",
  reading: {
    title: "End-of-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You have come to the end of the season. Look back at what you have learned about stress: how it shows up, where it comes from, how to calm the body and the mind, how to support each other, how to rest, and when to ask for help.",
      },
      {
        kind: "p",
        text: "Celebrate how far you have come. A few minutes a day, practised over months, makes a real difference. And reducing your stress helps you feel better now and may protect your health in the long run.",
      },
      {
        kind: "p",
        text: "Then look ahead. The program pauses over the summer, but stress does not take a break. Choose one small habit to keep through the summer, and start the next season with a fresh review.",
      },
      {
        kind: "p",
        text: "Today you will see your progress over the season, name your proudest moment and your next step, and review Our Stress Card together.",
      },
    ],
  },
  sourceIds: ["S1", "S5", "SC16", "SC17"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "Our season in review",
      summaryLessons: [
        "pulse-str-1",
        "pulse-str-2",
        "pulse-str-3",
        "pulse-str-4",
        "pulse-str-5",
        "pulse-str-6",
        "pulse-str-7",
        "pulse-str-8",
      ],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "proudest",
          text: "My proudest moment this season",
          kind: "choice",
          listId: "proudMoments",
          max: 1,
          skippable: true,
        },
        {
          id: "tool_most",
          text: "The tool that helped us most",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "tool_practice",
          text: "The tool we still need to practise",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "grateful",
          text: "One thing I am grateful for in my accountability partner this season",
          kind: "choice",
          listId: "qualities",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "review",
      kind: "review",
      title: "Review Our Stress Card",
      instructions:
        "Flag up to 2 items you would like to update. Individual items are edited by their owner; shared items need both of you.",
    },
    {
      id: "next",
      kind: "agreement",
      title: "Our next step",
      fields: [
        { id: "next_step", label: "First step for next season", listId: "nextSteps", max: 1 },
        { id: "summer_habit", label: "Our summer habit", listId: "summerHabits", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Keep your summer habit",
    instruction:
      "Keep your summer habit. In March you will start the next season with a Welcome Back review.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "chosen", label: "We chose it" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "handle_compare",
        text: "Compared to March, how well do I feel I can handle stress?",
        kind: "choice",
        listId: "handleCompare",
        max: 1,
        skippable: true,
      },
      {
        id: "stress_rating",
        text: "How stressed did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], reviews: ["review"], agreements: ["next"] },
  cardSections: [{ stepId: "next", title: "Our next step" }],
  summary: PULSE_STRESS_SEASON_SUMMARY,
  outputs: [PULSE_STRESS_SEASON_SUMMARY, PULSE_STRESS_CARD],
};

export const PULSE_STRESS_CONFIG: CommConfig = {
  skill: PULSE_STRESS_SKILL,
  planYear: 1,
  timerMinutes: 5,
  displayName: "Stress & Wellbeing",
  sensitive: true,
  lists: LISTS,
  help: {
    message:
      "If stress feels too heavy, or if you are thinking about harming yourself, please get help right away. Contact emergency services or a crisis line, or talk to a doctor, counsellor or trusted leader.",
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

export const PULSE_STRESS_NUDGE = {
  message:
    "Feeling very stressed for a while? It may help to talk to a doctor, counsellor or trusted leader.",
  minRating: 4,
  checks: [
    { lessonId: "pulse-str-1", stepId: "check", questionId: "stress_rating" },
    { lessonId: "pulse-str-5", stepId: "check", questionId: "stress_rating" },
    { lessonId: "pulse-str-9", stepId: "check", questionId: "stress_rating" },
  ],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensurePulseStressDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    await ensureSourceDefaults(db);
    const collection = db.collection(PULSE_STRESS_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...PULSE_STRESS_CONFIG,
        sensitive: true,
        contentVersion: CONTENT_VERSION,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = PULSE_STRESS_CONFIG.lessons.map((defaults) => {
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
            lists: { ...PULSE_STRESS_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...PULSE_STRESS_CONFIG.help, ...(doc.help || {}) },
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

export async function getPulseStressConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(PULSE_STRESS_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
      return {
        ...PULSE_STRESS_CONFIG,
        ...rest,
        sensitive: true,
        lists: { ...PULSE_STRESS_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...PULSE_STRESS_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return PULSE_STRESS_CONFIG;
}

/* ------------------------------------------------------------------ */
/* Accountability pairs                                               */
/* ------------------------------------------------------------------ */

let indexesReady: Promise<void> | null = null;

async function ensurePairIndexes(db: Db): Promise<void> {
  if (!indexesReady) {
    const attempt = Promise.all([
      db.collection(PULSE_STRESS_PAIRS).createIndex({ memberA: 1, status: 1 }),
      db.collection(PULSE_STRESS_PAIRS).createIndex({ memberB: 1, status: 1 }),
      db.collection(PULSE_STRESS_INVITES).createIndex({ code: 1 }, { unique: true }),
      db.collection(PULSE_STRESS_INVITES).createIndex({ ownerId: 1, status: 1 }),
      db.collection(PULSE_STRESS_INVITES).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db
        .collection(PULSE_STRESS_NUDGE_COLLECTION)
        .createIndex({ coupleId: 1, userId: 1 }, { unique: true }),
    ])
      .then(() => undefined)
      .catch(() => {
        // Index creation is best-effort; retry on the next request.
        indexesReady = null;
      });
    indexesReady = attempt;
  }
  await indexesReady;
}

function createInviteCode() {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

export type PulseStressUser = { db: Db; user: any };

export async function requirePulseStressUser(
  request: NextRequest,
): Promise<PulseStressUser | { response: Response }> {
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };
  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== "pulse") {
    return { response: errorJson("This skill is for active Pulse Club members.", 403) };
  }
  await ensurePulseStressDefaults(db);
  await ensurePairIndexes(db);
  return { db, user };
}

async function pairForUser(db: Db, userId: string) {
  return db.collection(PULSE_STRESS_PAIRS).findOne({
    status: "active",
    $or: [{ memberA: userId }, { memberB: userId }],
  }) as Promise<any>;
}

async function activePairCount(db: Db, userId: string) {
  return db.collection(PULSE_STRESS_PAIRS).countDocuments({
    status: "active",
    $or: [{ memberA: userId }, { memberB: userId }],
  });
}

/** Put a claimed code back so the member can try again after a failed link. */
async function releaseInvite(db: Db, invitationId: any, userId: string) {
  const invites = db.collection(PULSE_STRESS_INVITES);
  const invite = (await invites.findOne({
    _id: invitationId,
    status: "accepted",
    acceptedBy: userId,
  })) as any;
  if (!invite) return;
  const expired = new Date(invite.expiresAt).getTime() <= now().getTime();
  await invites.updateOne(
    { _id: invitationId, status: "accepted", acceptedBy: userId },
    {
      $set: { status: expired ? "expired" : "pending" },
      $unset: { acceptedBy: "", acceptedAt: "" },
    },
  );
}

export async function getPulseStressPairState(db: Db, user: any) {
  const me = user._id.toString();
  const pair = await pairForUser(db, me);
  let partnerName: string | null = null;
  if (pair) {
    const iAmA = pair.memberA === me;
    const partnerId = iAmA ? pair.memberB : pair.memberA;
    const partner = await resolveUserDoc(db, partnerId);
    partnerName = partner ? userDisplayName(partner) : "Your partner";
  }
  const invites = await db
    .collection(PULSE_STRESS_INVITES)
    .find({ ownerId: me, status: "pending", expiresAt: { $gt: now() } })
    .toArray();
  return {
    linked: Boolean(pair),
    pairId: pair ? pair._id.toString() : null,
    iAmA: pair ? pair.memberA === me : true,
    partnerName,
    pendingInvitations: invites.map((invite: any) => ({
      invitationId: invite._id.toString(),
      code: invite.code,
      expiresAt: invite.expiresAt,
    })),
  };
}

/** Resolver used by the shared lesson engine. Mirrors requireSparkCouple. */
export async function resolvePulseStressPair(request: NextRequest) {
  const base = await requirePulseStressUser(request);
  if ("response" in base) return null;
  const { db, user } = base;
  const me = user._id.toString();
  const pair = await pairForUser(db, me);
  if (!pair) return null;
  const iAmA = pair.memberA === me;
  return {
    db,
    user,
    couple: pair,
    me,
    iAmA,
    spouseId: (iAmA ? pair.memberB : pair.memberA) as string,
    coupleId: pair._id.toString(),
  };
}

export async function createPulseStressInvite(db: Db, userId: string): Promise<string> {
  if (await pairForUser(db, userId)) {
    throw new Error("You already have an accountability partner for this skill.");
  }
  const invites = db.collection(PULSE_STRESS_INVITES);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = createInviteCode();
    const created = now();
    try {
      await invites.insertOne({
        code,
        ownerId: userId,
        status: "pending",
        createdAt: created,
        expiresAt: new Date(created.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000),
      });
      return code;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) continue;
      throw error;
    }
  }
  throw new Error("Could not create a code. Please try again.");
}

export async function acceptPulseStressInvite(
  db: Db,
  user: any,
  rawCode: string,
): Promise<{ ownerName: string }> {
  const invites = db.collection(PULSE_STRESS_INVITES);
  const pairs = db.collection(PULSE_STRESS_PAIRS);
  const code = String(rawCode || "").replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 6);
  if (code.length !== 6) throw new Error("Enter the six-character code from a Pulse member.");
  const me = user._id.toString();

  const pending = (await invites.findOne({ code, status: "pending" })) as any;
  if (!pending) throw new Error("That code was not found or has already been used.");
  if (pending.ownerId === me) throw new Error("You cannot accept your own invitation.");
  if (new Date(pending.expiresAt).getTime() <= now().getTime()) {
    await invites.updateOne({ _id: pending._id }, { $set: { status: "expired" } });
    throw new Error("That code has expired. Ask your partner for a new one.");
  }

  // Claim the code atomically so two people cannot use it at once.
  const claimAt = now();
  const invite = (await invites.findOneAndUpdate(
    { _id: pending._id, status: "pending", expiresAt: { $gt: claimAt } },
    { $set: { status: "accepted", acceptedBy: me, acceptedAt: claimAt } },
    { returnDocument: "after" },
  )) as any;
  if (!invite) throw new Error("That code has expired or has already been used.");

  let pairCreated = false;
  try {
    const ownerId = String(invite.ownerId);
    const ownerMembership = await getLatestMembership(ownerId);
    if (ownerMembership?.status !== "active" || ownerMembership.clubSlug !== "pulse") {
      throw new Error("The inviter must be an active Pulse Club member.");
    }
    if (await pairForUser(db, me)) {
      throw new Error("You already have an accountability partner for this skill.");
    }
    if (await pairForUser(db, ownerId)) {
      throw new Error("That member already has an accountability partner for this skill.");
    }

    const owner = await resolveUserDoc(db, ownerId);
    const ownerName = owner ? userDisplayName(owner) : "your partner";
    const pairId = new ObjectId();
    await pairs.insertOne({
      _id: pairId,
      memberA: ownerId,
      memberB: me,
      status: "active",
      createdAt: now(),
    });
    pairCreated = true;

    // Guard against two invites from the same member being accepted at once.
    const [ownerPairs, myPairs] = await Promise.all([
      activePairCount(db, ownerId),
      activePairCount(db, me),
    ]);
    if (ownerPairs > 1 || myPairs > 1) {
      await pairs.deleteOne({ _id: pairId });
      pairCreated = false;
      throw new Error("That member just linked with someone else. Please try again.");
    }

    // Any other codes either member shared are now moot.
    void invites
      .updateMany(
        { _id: { $ne: invite._id }, status: "pending", ownerId: { $in: [ownerId, me] } },
        { $set: { status: "cancelled" } },
      )
      .catch(() => undefined);

    return { ownerName };
  } catch (error) {
    if (!pairCreated) await releaseInvite(db, invite._id, me);
    throw error;
  }
}

export async function cancelPulseStressInvite(db: Db, userId: string, invitationId: string): Promise<void> {
  if (!ObjectId.isValid(invitationId)) throw new Error("Invitation id is invalid.");
  const result = await db.collection(PULSE_STRESS_INVITES).updateOne(
    { _id: new ObjectId(invitationId), ownerId: userId, status: "pending" },
    { $set: { status: "cancelled" } },
  );
  if (result.matchedCount !== 1) throw new Error("Invitation not found or no longer pending.");
}

export async function removePulseStressPartner(db: Db, userId: string): Promise<void> {
  const pair = await pairForUser(db, userId);
  if (!pair) throw new Error("No accountability partner link found.");
  await db.collection(PULSE_STRESS_PAIRS).updateOne(
    { _id: pair._id },
    { $set: { status: "ended", endedAt: now(), endedBy: userId } },
  );
}

/* ------------------------------------------------------------------ */
/* Our Stress Card                                                    */
/* ------------------------------------------------------------------ */

export type PulseStressCardDoc = {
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

export function pulseStressCardAgreed(card: PulseStressCardDoc | null): boolean {
  return Boolean(card?.shared?.checkin?.values?.length);
}

export async function syncPulseStressCard(
  db: Db,
  coupleId: string,
  season: string,
): Promise<PulseStressCardDoc | null> {
  const existing = (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId, artifactId: PULSE_STRESS_CARD })) as unknown as PulseStressCardDoc | null;

  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId, skill: PULSE_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const individual: Record<string, { A?: string[]; B?: string[] }> = {};
  const shared: Record<string, { values: string[]; lessonId: string; agreedAt: Date }> = {
    ...(existing?.shared || {}),
  };

  const config = await getPulseStressConfig(db);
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

  const doc: PulseStressCardDoc = {
    coupleId,
    skill: PULSE_STRESS_SKILL,
    season,
    artifactId: PULSE_STRESS_CARD,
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
    .replaceOne({ coupleId, artifactId: PULSE_STRESS_CARD }, doc as any, { upsert: true });
  return doc;
}

export async function buildPulseStressCardSections(
  db: Db,
  coupleId: string,
  season: string,
  iAmA: boolean,
): Promise<CardSection[]> {
  const config = await getPulseStressConfig(db);
  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId, skill: PULSE_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];
  return buildCardSections(config, states, iAmA);
}

/* ------------------------------------------------------------------ */
/* Private support nudge                                              */
/* ------------------------------------------------------------------ */

function monthKey(reference: Date = now()): string {
  return reference.toISOString().slice(0, 7);
}

/**
 * Private nudge after two high stress ratings. Shown only to the person
 * concerned, at most once a month, and never notifies the partner.
 */
export async function pulseStressNudgeFor(
  db: Db,
  coupleId: string,
  userId: string,
  iAmA: boolean,
  season: string,
): Promise<{ message: string } | null> {
  const rows = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId, skill: PULSE_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const ratings: { value: number; at: number }[] = [];
  for (const check of PULSE_STRESS_NUDGE.checks) {
    const row = rows.find((entry) => entry.lessonId === check.lessonId && entry.stepId === check.stepId);
    if (!row) continue;
    const data = (iAmA ? row.dataA : row.dataB) as any;
    const doneAt = iAmA ? row.doneAtA : row.doneAtB;
    const raw = Array.isArray(data?.[check.questionId]) ? data[check.questionId][0] : null;
    const value = Number(raw);
    if (!doneAt || !Number.isFinite(value)) continue;
    ratings.push({ value, at: new Date(doneAt).getTime() });
  }
  ratings.sort((a, b) => b.at - a.at);
  if (ratings.length < 2) return null;
  const [latest, previous] = ratings;
  if (latest.value < PULSE_STRESS_NUDGE.minRating || previous.value < PULSE_STRESS_NUDGE.minRating) {
    return null;
  }

  const key = monthKey();
  const record = await db.collection(PULSE_STRESS_NUDGE_COLLECTION).findOne({ coupleId, userId } as any);
  if ((record as any)?.lastShownMonth === key) return null;
  await db.collection(PULSE_STRESS_NUDGE_COLLECTION).updateOne(
    { coupleId, userId } as any,
    { $set: { lastShownMonth: key, updatedAt: now() }, $setOnInsert: { createdAt: now() } },
    { upsert: true },
  );
  return { message: PULSE_STRESS_NUDGE.message };
}

export { currentSeasonKey };
