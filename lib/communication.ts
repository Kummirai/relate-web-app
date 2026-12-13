/**
 * Spark Club: Communication skill — editable content and the reusable lesson
 * engine (Lessons 1–9).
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
export const MID_SEASON_SUMMARY = "communication_mid_season_summary";
export const SEASON_SUMMARY = "communication_season_summary";
const CONFIG_ID = "communication_skill_config";
const CONTENT_VERSION = 2;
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

export type CommSource = {
  reference: string;
  text: string;
  translation: string;
  /** Source-library fields. Present when the lesson cites library entries. */
  id?: string;
  title?: string;
  publisher?: string;
  year?: string;
  url?: string;
  kind?: "web" | "scripture";
  verse?: string;
  lastChecked?: string;
};

export type CommQuestion = {
  id: string;
  text: string;
  kind: "choice" | "rating" | "text" | "auto";
  listId?: string;
  max?: number;
  minRating?: number;
  maxRating?: number;
  maxLength?: number;
  optional?: boolean;
  /** Sensitive skills: a "Prefer not to answer now" option is offered. */
  skippable?: boolean;
};

export type CommAgreeField = { id: string; label: string; listId: string; max?: number };

export type CommScenario = { id: string; label: string; script?: string; options: CommOption[] };

export type CommBuilderField = { id: string; label: string; listId: string };

export type CommSortGroup = { id: string; label: string };

export type CommBalancerScenario = {
  id: string;
  label: string;
  thoughtListId: string;
  balancedListId: string;
  habitListId?: string;
  questionListId?: string;
};

export type CommStep =
  | { id: string; kind: "reading" }
  | { id: string; kind: "privateChoice"; title: string; questions: CommQuestion[] }
  | { id: string; kind: "agreement"; title: string; fields: CommAgreeField[] }
  | { id: string; kind: "exercise"; title: string; rounds: number; timerMinutes: number }
  | {
      id: string;
      kind: "breathing";
      title: string;
      minutes: number;
      safetyText: string;
      prompt?: string;
      /** Calm visual cue: breathe (circle grows and shrinks) or grounding (steady prompts). */
      mode?: "breathe" | "grounding";
    }
  | {
      id: string;
      kind: "sort";
      title: string;
      instructions?: string;
      /** Private-choice step whose picks supply the items (union of both spouses). */
      sourceStepId: string;
      sourceQuestionId?: string;
      maxItems?: number;
      groups: CommSortGroup[];
    }
  | {
      id: string;
      kind: "thoughtBalancer";
      title: string;
      instructions?: string;
      scenarios: CommBalancerScenario[];
    }
  | {
      id: string;
      kind: "reflection";
      title: string;
      intro: string;
      items: string[];
      supportText: string;
      /** Marks the item that opens the urgent-help screen immediately. */
      urgentItem: string;
    }
  | { id: string; kind: "scenario"; title: string; instructions?: string; scenarios: CommScenario[] }
  | {
      id: string;
      kind: "sentenceBuilder";
      title: string;
      instructions?: string;
      template: string;
      fields: CommBuilderField[];
      freeText?: { label: string; maxLength: number };
      situationStepId?: string;
      situationField?: string;
      responseListId?: string;
    }
  | { id: string; kind: "textExchange"; title: string; prompt: string; maxLength: number }
  | { id: string; kind: "trend"; title: string; summaryLessons?: string[] }
  | { id: string; kind: "dailyChallenge"; title: string; instruction: string; days: number }
  | { id: string; kind: "review"; title: string; instructions?: string }
  | { id: string; kind: "card" }
  | { id: string; kind: "task" }
  | { id: string; kind: "monthlyCheck" };

export type CommTask = {
  title: string;
  instruction: string;
  countOptions?: CommOption[];
};

export type CommCompletion = {
  choiceSteps?: string[];
  agreements?: string[];
  builders?: string[];
  exchanges?: string[];
  scenarios?: string[];
  /** Sort exercises that must be agreed by both spouses. */
  sorts?: string[];
  /** Thought-balancer exercises that both spouses must submit. */
  balancers?: string[];
  /** Guided exercises or breathing practices both spouses must finish. */
  exercises?: string[];
  /** Card-review steps both spouses must submit. */
  reviews?: string[];
  card?: boolean;
  task?: boolean;
  exercise?: boolean;
  ratings?: boolean;
};

export type CommCardSectionConfig = {
  stepId: string;
  title: string;
  questions?: string[];
};

export type CommLesson = {
  id: string;
  order: number;
  month: number;
  title: string;
  status: "published" | "coming_soon";
  reading?: { title: string; blocks: CommBlock[]; safetyNote?: string };
  sources?: CommSource[];
  /** Ids from the shared source library, resolved when the lesson is served. */
  sourceIds?: string[];
  steps?: CommStep[];
  task?: CommTask;
  monthlyCheck?: { questions: CommQuestion[] };
  completion?: CommCompletion;
  cardSections?: CommCardSectionConfig[];
  summary?: string;
  outputs?: string[];
};

export type CommLists = Record<string, CommOption[]>;

export type CommConfig = {
  skill: string;
  planYear: number;
  timerMinutes: number;
  /** Shown in lists instead of the skill name when set (e.g. "Connection"). */
  displayName?: string;
  /** Enforces no free text, skip options, generic notifications and discreet display. */
  sensitive?: boolean;
  lists: CommLists;
  help: { message: string; contacts: { label: string; detail: string }[] };
  lessons: CommLesson[];
};

/** Per-skill identifiers used by the shared completion and summary engine. */
export type SkillRuntime = {
  skill: string;
  cardId: string;
  cardAgreed: (card: any) => boolean;
  /** Summary whose save should record a new card version. */
  seasonSummaryId?: string;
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

  /* Lesson 3: Saying It Well */
  frictionSituations: [
    { id: "chores", label: "Sharing chores" },
    { id: "time_together", label: "Time together" },
    { id: "phone_use", label: "Phone use" },
    { id: "being_late", label: "Being late" },
    { id: "forgetting", label: "Forgetting things" },
    { id: "moods", label: "Tiredness and moods" },
    { id: "family_plans", label: "Plans with family" },
    { id: "tone", label: "Tone of voice" },
    { id: "small_spending", label: "Small spending decisions" },
  ],
  formulaFeelings: [
    { id: "overwhelmed", label: "Overwhelmed" },
    { id: "worried", label: "Worried" },
    { id: "left_out", label: "Left out" },
    { id: "tired", label: "Tired" },
    { id: "frustrated", label: "Frustrated" },
    { id: "hurt", label: "Hurt" },
    { id: "unappreciated", label: "Unappreciated" },
    { id: "anxious", label: "Anxious" },
  ],
  formulaWhens: [
    { id: "dishes_overnight", label: "The dishes are left overnight" },
    { id: "chores_alone", label: "I am doing chores alone" },
    { id: "no_time", label: "We have not had time together" },
    { id: "phone_talking", label: "You are on your phone while I talk" },
    { id: "plans_without_me", label: "Plans are made without me" },
    { id: "spoken_sharply", label: "I am spoken to sharply" },
    { id: "rushed_morning", label: "I am rushed in the morning" },
    { id: "ask_twice", label: "I have to ask more than once" },
    { id: "money_untalked", label: "Money is spent without talking" },
  ],
  formulaNeeds: [
    { id: "share_load", label: "To share the load" },
    { id: "heads_up", label: "A heads-up" },
    { id: "more_time", label: "More time together" },
    { id: "full_attention", label: "Your full attention" },
    { id: "calm_tone", label: "A calm tone" },
    { id: "specific_help", label: "Your help with a specific task" },
  ],
  concernStyles: [
    { id: "gently", label: "Gently" },
    { id: "privately", label: "Privately" },
    { id: "one_issue", label: "One issue at a time" },
    { id: "clear_request", label: "With a clear request" },
    { id: "agreed_time", label: "At the agreed time" },
    { id: "text_first", label: "By text first, then we talk" },
  ],
  formulaCounts: [
    { id: "none", label: "None" },
    { id: "once", label: "Once" },
    { id: "two_three", label: "2 to 3 times" },
    { id: "four_plus", label: "4 or more" },
  ],

  /* Lesson 4: Handling Disagreements */
  disagreementPatterns: [
    { id: "raised_voices", label: "Raised voices" },
    { id: "silence", label: "Silence" },
    { id: "interrupting", label: "Interrupting" },
    { id: "sarcasm", label: "Sarcasm" },
    { id: "old_past", label: "Bringing up the past" },
    { id: "walking_away", label: "Walking away" },
    { id: "circles", label: "Going in circles" },
    { id: "giving_up", label: "Giving up" },
    { id: "sort_well", label: "We usually sort it out well" },
  ],
  pauseSignals: [
    { id: "pause_word", label: "The word \u201cPause\u201d" },
    { id: "time_out", label: "\u201cTime out\u201d" },
    { id: "hand_signal", label: "A hand signal" },
    { id: "breathe", label: "\u201cLet\u2019s breathe\u201d" },
    { id: "prayer_word", label: "A short word of prayer" },
  ],
  pauseLengths: [
    { id: "min_20", label: "20 minutes" },
    { id: "min_30", label: "30 minutes" },
    { id: "min_60", label: "60 minutes" },
  ],
  returnRules: [
    { id: "hour", label: "We come back within 1 hour" },
    { id: "same_day", label: "We come back the same day" },
    { id: "within_24h", label: "We come back within 24 hours" },
  ],
  disagreementRules: [
    { id: "no_name_calling", label: "No name-calling" },
    { id: "no_old_issues", label: "No bringing up old issues" },
    { id: "no_phones", label: "No phones" },
    { id: "one_at_a_time", label: "One person speaks at a time" },
    { id: "no_silent_exit", label: "No leaving without saying when we will be back" },
    { id: "no_audience", label: "No discussing in front of others" },
  ],
  scenarioLate: [
    { id: "leave_earlier", label: "Leave earlier together" },
    { id: "message_when_late", label: "Send a message when running late" },
    { id: "talk_cause", label: "Talk about what causes the lateness" },
    { id: "plan_margins", label: "Plan with more time margin" },
  ],
  scenarioWeekend: [
    { id: "alternate", label: "Alternate weekend plans" },
    { id: "shared_plus_free", label: "One shared plan plus free time" },
    { id: "decide_sunday", label: "Decide together on Sunday evening" },
    { id: "ask_before", label: "Ask before committing us" },
  ],
  hardestParts: [
    { id: "choosing_time", label: "Choosing the time" },
    { id: "using_pause", label: "Using the pause" },
    { id: "one_issue", label: "Staying on one issue" },
    { id: "understanding", label: "Understanding first" },
    { id: "solution", label: "Working toward a solution" },
  ],
  pauseUsed: [
    { id: "not_needed", label: "Not needed" },
    { id: "yes", label: "Yes" },
    { id: "forgot", label: "We forgot" },
  ],

  /* Lesson 5: Mid-Season Check */
  skillsSoFar: [
    { id: "styles", label: "Our communication styles" },
    { id: "listening", label: "Listening to understand" },
    { id: "formula", label: "Saying it well" },
    { id: "disagreements", label: "Handling disagreements" },
  ],
  helpWithSkill: [
    { id: "more_practice", label: "More practice" },
    { id: "reminder", label: "A reminder" },
    { id: "leader_talk", label: "A talk with a leader or wise couple" },
    { id: "revisit", label: "Revisiting a lesson" },
    { id: "different_time", label: "A different time of day" },
  ],
  changeOptions: [
    { id: "weekly_checkin", label: "Hold a weekly 15-minute check-in" },
    { id: "pause_sooner", label: "Use our pause signal sooner" },
    { id: "lrc_three", label: "Practise Listen, Reflect, Check three times a week" },
    { id: "formula_small", label: "Use the formula for small things" },
    { id: "revisit_card", label: "Revisit Our Communication Card together" },
    { id: "phone_free_hour", label: "Set a phone-free hour each evening" },
  ],
  celebrations: [
    { id: "meal_home", label: "A meal at home" },
    { id: "walk", label: "A walk together" },
    { id: "note", label: "A thank-you note to each other" },
    { id: "prayer_thanks", label: "A prayer of thanks" },
    { id: "other", label: "Something else" },
  ],
  changePractised: [
    { id: "not_yet", label: "Not yet" },
    { id: "sometimes", label: "Sometimes" },
    { id: "most_weeks", label: "Most weeks" },
  ],

  /* Lesson 6: Repair and Forgiveness */
  helpsMakeUp: [
    { id: "sincere_apology", label: "A sincere apology" },
    { id: "time_before_talk", label: "Time before we talk" },
    { id: "hug", label: "A hug or touch" },
    { id: "hear_change", label: "Hearing what will change" },
    { id: "kind_done", label: "Something kind done for me" },
    { id: "prayer", label: "Praying together" },
    { id: "note", label: "A message or note" },
  ],
  harderForgive: [
    { id: "apology_but", label: "An apology with a \u201cbut\u201d" },
    { id: "no_apology", label: "No apology" },
    { id: "same_mistake", label: "The same mistake again" },
    { id: "rushed", label: "Being rushed" },
    { id: "silence", label: "Silence" },
    { id: "brought_up", label: "It being brought up later" },
  ],
  apologyMatters: [
    { id: "late_no_call", label: "I was late and did not call" },
    { id: "forgot_ask", label: "I forgot something you asked" },
    { id: "spoke_sharply", label: "I spoke sharply when I was tired" },
    { id: "phone_talking", label: "I was on my phone when you were talking" },
  ],
  apologyEffects: [
    { id: "hurt", label: "It hurt you" },
    { id: "unimportant", label: "It made you feel unimportant" },
    { id: "worry", label: "It made you worry" },
    { id: "extra_work", label: "It caused extra work for you" },
  ],
  apologyChanges: [
    { id: "call_when_late", label: "Call or message as soon as I know I am late" },
    { id: "write_it_down", label: "Write down what you ask me" },
    { id: "pause_when_tired", label: "Pause before speaking when I am tired" },
    { id: "phone_away", label: "Put my phone away when we talk" },
  ],
  apologyResponses: [
    { id: "thank_you", label: "Thank you for saying that" },
    { id: "need_time", label: "I need a little time" },
    { id: "what_would_help", label: "Here is what would help" },
  ],
  repaired: [
    { id: "nothing", label: "Nothing to repair" },
    { id: "yes", label: "Yes" },
    { id: "partly", label: "Partly" },
    { id: "no", label: "No" },
  ],

  /* Lesson 7: Appreciation and Encouragement */
  appreciationPrefs: [
    { id: "words", label: "I hear words of thanks" },
    { id: "time", label: "We spend time together" },
    { id: "practical", label: "You help me practically" },
    { id: "gift", label: "I receive a small gift" },
    { id: "touch", label: "I am hugged or touched" },
    { id: "noticed", label: "You notice me in front of others" },
    { id: "note", label: "I get a message or note" },
  ],
  qualities: [
    { id: "kind", label: "Kind" },
    { id: "hardworking", label: "Hardworking" },
    { id: "faithful", label: "Faithful" },
    { id: "funny", label: "Funny" },
    { id: "patient", label: "Patient" },
    { id: "generous", label: "Generous" },
    { id: "honest", label: "Honest" },
    { id: "supportive", label: "Supportive" },
    { id: "wise", label: "Wise" },
    { id: "caring", label: "Caring" },
    { id: "responsible", label: "Responsible" },
    { id: "prayerful", label: "Prayerful" },
  ],

  /* Lesson 8: Outside Voices */
  outsideFriction: [
    { id: "in_laws", label: "In-laws" },
    { id: "relatives", label: "Other relatives" },
    { id: "friends", label: "Friends" },
    { id: "work", label: "Work" },
    { id: "screens", label: "Phone or TV time" },
    { id: "social_media", label: "Social media" },
    { id: "money_requests", label: "Requests for money" },
    { id: "advice", label: "Advice we did not ask for" },
  ],
  defaultReplyOptions: [
    { id: "adopt", label: "Yes, we will use it" },
    { id: "not_now", label: "No, not now" },
  ],
  keepInside: [
    { id: "arguments", label: "Our arguments" },
    { id: "finances", label: "Details of our finances" },
    { id: "private", label: "Private matters" },
    { id: "struggles", label: "Each other's struggles" },
    { id: "decisions", label: "Decisions before we agree" },
  ],
  counselTypes: [
    { id: "pastor", label: "A pastor or leader" },
    { id: "mentor_couple", label: "A mentor couple" },
    { id: "older_relative", label: "An older relative we trust" },
    { id: "counsellor", label: "A counsellor" },
  ],
  phoneRules: [
    { id: "meals", label: "No phones at meals" },
    { id: "first_hour", label: "The first hour at home is phone-free" },
    { id: "bedtime", label: "Phones away at bedtime" },
    { id: "hard_talks", label: "Phones away for hard talks" },
  ],
  socialRules: [
    { id: "no_arguments", label: "No posting about arguments" },
    { id: "ask_first", label: "Ask before posting about each other" },
    { id: "no_private", label: "No private details online" },
    { id: "no_complaining", label: "No complaining online" },
  ],
  scenarioMoney: [
    { id: "default_reply", label: "Use our default reply, then decide together" },
    { id: "kind_no", label: "A kind no with a reason" },
    { id: "offer_alternative", label: "Offer what we can do instead" },
  ],
  scenarioParentAdvice: [
    { id: "thank_consider", label: "Thank them, then decide together" },
    { id: "gentle_boundary", label: "A gentle boundary: \u201cWe will decide as a couple\u201d" },
    { id: "ask_spouse", label: "Ask them to raise it with both of us" },
  ],
  scenarioFriendCriticism: [
    { id: "defend_privately", label: "Defend my spouse gently, and talk privately after" },
    { id: "ask_more", label: "Ask what happened before responding" },
    { id: "change_subject", label: "Change the subject and move on" },
  ],
  scenarioPhone: [
    { id: "pause_signal", label: "Use our pause signal and put the phone down" },
    { id: "phone_rule", label: "Apply our phone rule" },
    { id: "ask_time", label: "Ask for the phone to be put away" },
  ],
  handledTogether: [
    { id: "nothing", label: "Nothing came up" },
    { id: "yes", label: "Yes" },
    { id: "partly", label: "Partly" },
    { id: "no", label: "No" },
  ],

  /* Lesson 9: End-of-Season Check */
  proudMoments: [
    { id: "calm_disagreement", label: "A calm disagreement" },
    { id: "truly_heard", label: "Being truly heard" },
    { id: "sincere_apology", label: "A sincere apology" },
    { id: "good_appreciation", label: "A good appreciation" },
    { id: "united_family", label: "A united response to family" },
    { id: "hard_talk", label: "A hard talk we handled well" },
    { id: "other", label: "Something else" },
  ],
  allSkills: [
    { id: "styles", label: "Our communication styles" },
    { id: "listening", label: "Listening to understand" },
    { id: "formula", label: "Saying it well" },
    { id: "disagreements", label: "Handling disagreements" },
    { id: "check", label: "Keeping a monthly check" },
    { id: "repair", label: "Repair and forgiveness" },
    { id: "appreciation", label: "Appreciation and encouragement" },
    { id: "outside", label: "Outside voices" },
  ],
  nextSteps: [
    { id: "monthly_checkin", label: "Keep a monthly check-in" },
    { id: "weekly_talk", label: "Hold a weekly 15-minute talk" },
    { id: "revisit_card", label: "Revisit our card each March" },
    { id: "lrc_three", label: "Practise Listen, Reflect, Check three times a week" },
    { id: "revisit_lesson", label: "Revisit a lesson" },
    { id: "wise_couple", label: "Talk to a wise couple" },
  ],
  summerHabits: [
    { id: "weekly_checkin", label: "A weekly 15-minute check-in" },
    { id: "morning_blessing", label: "A morning blessing together" },
    { id: "phone_free_meal", label: "One phone-free meal a day" },
    { id: "gratitude_note", label: "A gratitude note each week" },
    { id: "pause_signal", label: "Using our pause signal" },
    { id: "monthly_walk", label: "A monthly walk and talk" },
  ],
  understoodVsStart: [
    { id: "less", label: "Less" },
    { id: "same", label: "The same" },
    { id: "more", label: "More" },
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

const LESSON_3: CommLesson = {
  id: "comm-3",
  order: 3,
  month: 5,
  title: "Saying It Well",
  status: "published",
  reading: {
    title: "Saying It Well",
    blocks: [
      {
        kind: "p",
        text: "The same message can open your spouse\u2019s heart or close it. \u201cYou never help around here\u201d and \u201cI feel overwhelmed when the housework piles up, and I need us to share it\u201d carry the same concern. The first starts a fight. The second starts a conversation.",
      },
      {
        kind: "p",
        text: "Words like \u201calways\u201d and \u201cnever,\u201d labels like \u201clazy\u201d or \u201cselfish,\u201d and sarcasm make your spouse defend themselves instead of listening. When someone is defending, they are not hearing you.",
      },
      { kind: "h", text: "A simple formula" },
      { kind: "quote", text: "\u201cI feel ___ when ___. What I need is ___.\u201d" },
      {
        kind: "bullets",
        items: [
          "I feel: name a real feeling (overwhelmed, worried, left out, tired, hurt, unappreciated). \u201cI feel that you are lazy\u201d is a judgment, not a feeling.",
          "When: describe the situation, not their character (\u201cwhen the dishes are left overnight,\u201d not \u201cwhen you are careless\u201d).",
          "What I need: make a clear, specific request, not a demand and not a hint.",
        ],
      },
      { kind: "h", text: "Four habits that help" },
      {
        kind: "bullets",
        items: [
          "One issue at a time. Do not stack complaints.",
          "Say what you want, not only what you don\u2019t want.",
          "Watch your timing. Do not raise something important when you are angry or exhausted. Use the best time on your Communication Card.",
          "Watch your tone. Gentle does not mean weak.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele is upset that Kagiso is often on his phone when she talks to him. She could say, \u201cYou are always on that phone and you never listen.\u201d Instead she says, \u201cI feel left out when you are on your phone while I am talking. What I need is a few minutes of your full attention in the evening.\u201d Kagiso can hear that, and he agrees.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Using the formula as a weapon, with a hidden insult inside it.",
          "Raising it only after months of silent frustration, when the feeling has grown too big.",
          "Expecting your spouse to read your mind.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: is there something small I have been holding in that I could say well today?",
      },
    ],
  },
  sources: [
    { reference: "Ephesians 4:15", text: "", translation: "" },
    { reference: "Proverbs 15:1", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "friction",
      kind: "privateChoice",
      title: "Pick 3 everyday situations",
      questions: [
        {
          id: "situations",
          text: "Pick 3 everyday situations that sometimes cause friction for us",
          kind: "choice",
          listId: "frictionSituations",
          max: 3,
        },
      ],
    },
    {
      id: "situations",
      kind: "agreement",
      title: "Agree 2 situations to practise",
      fields: [
        { id: "situation1", label: "Situation 1", listId: "frictionSituations" },
        { id: "situation2", label: "Situation 2", listId: "frictionSituations" },
      ],
    },
    {
      id: "formula",
      kind: "sentenceBuilder",
      title: "Build your message",
      instructions:
        "For each situation, build a message with \u201cI feel ___ when ___. What I need is ___.\u201d Your message stays private until you have both submitted.",
      template: "I feel {feeling} when {when}. What I need is {need}.",
      situationStepId: "situations",
      situationField: "situation1",
      fields: [
        { id: "feeling", label: "I feel", listId: "formulaFeelings" },
        { id: "when", label: "When", listId: "formulaWhens" },
        { id: "need", label: "What I need is", listId: "formulaNeeds" },
      ],
      freeText: { label: "Because... (optional)", maxLength: 100 },
    },
    {
      id: "ratings",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        { id: "ease", text: "How easy was it to say it this way?", kind: "rating", minRating: 1, maxRating: 5 },
        {
          id: "landed",
          text: "How did my spouse\u2019s message land with me?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
        {
          id: "concerns",
          text: "How I like concerns to be raised",
          kind: "choice",
          listId: "concernStyles",
          max: 2,
        },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use the formula at least twice this month",
    instruction:
      "Use the formula at least twice this month to raise something small, and notice how your spouse responds.",
    countOptions: LISTS.formulaCounts,
  },
  monthlyCheck: {
    questions: [
      {
        id: "formula_times",
        text: "How many times did we raise something using the formula?",
        kind: "choice",
        listId: "checkConversations",
        max: 1,
      },
      {
        id: "safe",
        text: "How safe did I feel raising concerns this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  cardSections: [{ stepId: "ratings", title: "How I like concerns to be raised", questions: ["concerns"] }],
  completion: { choiceSteps: ["friction", "ratings"], agreements: ["situations"], builders: ["formula"] },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_4: CommLesson = {
  id: "comm-4",
  order: 4,
  month: 6,
  title: "Handling Disagreements",
  status: "published",
  reading: {
    title: "Handling Disagreements",
    safetyNote:
      "If you ever feel afraid, threatened or controlled in your relationship, this is not an ordinary disagreement, and these tools are not enough.",
    blocks: [
      {
        kind: "p",
        text: "Every couple disagrees. Disagreement is not a sign that something is wrong with your marriage. What matters is whether you fight the problem together or fight each other.",
      },
      { kind: "h", text: "Five parts of a healthy disagreement" },
      {
        kind: "numbered",
        items: [
          "Choose the time and place. Not when you are exhausted, hungry, rushed, in public or in front of children or family. Use the best time on your Communication Card.",
          "Use a pause signal. Agree a word or gesture that either of you can use to stop and cool down for 20 to 30 minutes. A pause is not walking away, and it is not punishment. The one who calls the pause says when they will return, and they come back.",
          "One issue at a time, staying in today. Do not bring up old history.",
          "Understand first. Use Listen, Reflect, Check from Lesson 2 before you defend yourself.",
          "Work toward a solution you can both live with. Say your need (Lesson 3). Each suggest an option. Choose one to try. Set a time to review how it is working.",
        ],
      },
      {
        kind: "p",
        text: "Warning signs to pause right away: name-calling, raised voices that keep rising, threats, mocking, or one of you shutting down completely.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Mpho and Tendai disagree about how often to visit family at the weekend. They feel the temperature rising, and Mpho says their pause word. They agree to come back after 30 minutes. When they return, Tendai says, \u201cI hear that you want weekends to rest together. Did I get that right?\u201d They each suggest an option, choose one visit a month plus a call every week, and agree to review in two months.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Trying to win instead of trying to solve.",
          "Using silence as punishment.",
          "Calling a pause without saying when you will return.",
        ],
      },
    ],
  },
  sources: [
    { reference: "Proverbs 17:14", text: "", translation: "" },
    { reference: "Ephesians 4:26", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "patterns",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "patterns",
          text: "What tends to happen when we disagree?",
          kind: "choice",
          listId: "disagreementPatterns",
          max: 3,
        },
      ],
    },
    {
      id: "rules",
      kind: "agreement",
      title: "Our Pause Signal and Our Disagreement Rules",
      fields: [
        { id: "pauseSignal", label: "Our pause signal", listId: "pauseSignals" },
        { id: "pauseLength", label: "How long we pause", listId: "pauseLengths" },
        { id: "returnRule", label: "When we come back", listId: "returnRules" },
        { id: "rules", label: "Our 3 rules (pick 3)", listId: "disagreementRules", max: 3 },
      ],
    },
    {
      id: "scenario",
      kind: "scenario",
      title: "Scenario practice",
      instructions:
        "Choose one low-stakes scenario and walk through the five parts together. Each spouse calls a pause once and comes back, then you each suggest an option, choose one, and set a review time.",
      scenarios: [
        {
          id: "late",
          label: "One of you is often late",
          script:
            "Talk through the five parts: pick a calm time, use your pause signal if it heats up, understand first, say your need, then each suggest an option.",
          options: LISTS.scenarioLate,
        },
        {
          id: "weekend",
          label: "A disagreement about weekend plans",
          script:
            "Talk through the five parts: pick a calm time, use your pause signal if it heats up, understand first, say your need, then each suggest an option.",
          options: LISTS.scenarioWeekend,
        },
      ],
    },
    {
      id: "ratings",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "confidence",
          text: "How confident do I feel handling a disagreement now?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
        {
          id: "hardest",
          text: "Which part is hardest for me?",
          kind: "choice",
          listId: "hardestParts",
          max: 1,
        },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use your pause signal and the five parts",
    instruction:
      "The next time you disagree about something small, use your pause signal and the five parts. If nothing comes up, practise on a small everyday decision, such as where to eat or weekend plans.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "pause_used",
        text: "Did we use our pause signal when we needed it?",
        kind: "choice",
        listId: "pauseUsed",
        max: 1,
      },
      {
        id: "handled",
        text: "How well did we handle disagreements this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  cardSections: [{ stepId: "rules", title: "Our pause signal and disagreement rules" }],
  completion: { agreements: ["rules"], scenarios: ["scenario"], choiceSteps: ["ratings"] },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_5: CommLesson = {
  id: "comm-5",
  order: 5,
  month: 7,
  title: "Mid-Season Check",
  status: "published",
  summary: MID_SEASON_SUMMARY,
  reading: {
    title: "Mid-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You are about halfway through the season. This is a good moment to look at what is working, what is still hard, and make one small change.",
      },
      {
        kind: "p",
        text: "Progress in communication is rarely a straight line. Some months go well. Some don\u2019t. That is normal. What matters is that you look honestly and keep going.",
      },
      { kind: "p", text: "You have learned four things so far:" },
      {
        kind: "bullets",
        items: [
          "Our styles: how each of us reacts and what we need.",
          "Listening: Listen, Reflect, Check.",
          "Saying it well: I feel... when... What I need is...",
          "Handling disagreements: a pause signal and five parts.",
        ],
      },
      {
        kind: "p",
        text: "Today you will see how your own ratings have moved, choose the skill that is working best, name the one that is hardest, and agree on one change for the second half of the season. One change you actually make is worth more than five you only intend.",
      },
    ],
  },
  sources: [
    { reference: "Proverbs 14:15", text: "", translation: "" },
    { reference: "Lamentations 3:40", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    { id: "trend", kind: "trend", title: "How your ratings have moved" },
    {
      id: "reflect",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "best",
          text: "Which skill is working best for us?",
          kind: "choice",
          listId: "skillsSoFar",
          max: 1,
        },
        {
          id: "hardest",
          text: "Which skill is still hardest for us?",
          kind: "choice",
          listId: "skillsSoFar",
          max: 1,
        },
        {
          id: "help",
          text: "What would help most?",
          kind: "choice",
          listId: "helpWithSkill",
          max: 2,
        },
      ],
    },
    {
      id: "plan",
      kind: "agreement",
      title: "One change for the second half",
      fields: [
        { id: "change", label: "Our one change", listId: "changeOptions" },
        { id: "celebration", label: "How we will celebrate progress", listId: "celebrations" },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Put your one change into practice",
    instruction:
      "Put your one change into practice starting today. You will review it together at the End-of-Season Check in November.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "practised",
        text: "Did we practise our one change?",
        kind: "choice",
        listId: "changePractised",
        max: 1,
      },
      {
        id: "connected",
        text: "How connected did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  completion: { choiceSteps: ["reflect"], agreements: ["plan"] },
  outputs: [MID_SEASON_SUMMARY],
};

const LESSON_6: CommLesson = {
  id: "comm-6",
  order: 6,
  month: 8,
  title: "Repair and Forgiveness",
  status: "published",
  reading: {
    title: "Repair and Forgiveness",
    safetyNote:
      "Forgiveness is never a reason to stay in danger. If you are being hurt, frightened, threatened or controlled, an apology is not enough.",
    blocks: [
      {
        kind: "p",
        text: "Every couple hurts each other sometimes, often without meaning to. What decides the health of a marriage is not whether you hurt each other, but how quickly and how well you repair.",
      },
      { kind: "h", text: "A good apology has four parts" },
      {
        kind: "numbered",
        items: [
          "Name what you did, specifically (\u201cI spoke sharply to you in front of my friends\u201d).",
          "Acknowledge how it affected them (\u201cI can see it embarrassed you\u201d).",
          "Say sorry, without \u201cbut.\u201d \u201cI am sorry\u201d is complete. \u201cI am sorry, but you...\u201d takes it back.",
          "Say what you will do differently, and ask what would help make it right.",
        ],
      },
      {
        kind: "p",
        text: "Apologies that don\u2019t work: \u201cI\u2019m sorry you feel that way,\u201d \u201cI said sorry already,\u201d or the same apology repeated with no change.",
      },
      { kind: "h", text: "Receiving an apology" },
      {
        kind: "p",
        text: "You do not have to pretend it did not hurt. Forgiveness is a decision, and sometimes a process. It does not mean forgetting, and it does not mean accepting the same harm again and again. Trust rebuilds through small, consistent actions over time.",
      },
      {
        kind: "p",
        text: "Small repairs in the middle of an argument help too: a gentle touch, a smile, \u201cLet me try that again.\u201d When your spouse makes a repair attempt, accept it.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Thabo snapped at Naledi in front of his friends. Later he says, \u201cI am sorry for how I spoke to you in front of my friends. I can see it embarrassed you. I will not speak to you like that again. What would help make it right?\u201d Naledi says she needs a moment and then would like him to say something kind to her in front of them next time. Both feel the repair begin.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Rushing your spouse to forgive.",
          "Apologising only to end the conversation.",
          "Bringing the hurt up again later as a weapon after saying you forgave.",
        ],
      },
    ],
  },
  sources: [
    { reference: "Colossians 3:13", text: "", translation: "" },
    { reference: "Ephesians 4:32", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "helps",
          text: "What helps me most when we need to make up?",
          kind: "choice",
          listId: "helpsMakeUp",
          max: 2,
        },
        {
          id: "harder",
          text: "What makes it harder for me to forgive?",
          kind: "choice",
          listId: "harderForgive",
          max: 2,
        },
      ],
    },
    {
      id: "apology",
      kind: "sentenceBuilder",
      title: "Build your apology",
      instructions:
        "Practise with a small, everyday matter. Build the apology from the parts below. It stays private until you have both submitted.",
      template:
        "What I did: {matter}.\nHow it affected you: {effect}.\nI am sorry.\nWhat I will do differently: {change}.\nWhat would help make it right?",
      fields: [
        { id: "matter", label: "What I did", listId: "apologyMatters" },
        { id: "effect", label: "How it affected you", listId: "apologyEffects" },
        { id: "change", label: "What I will do differently", listId: "apologyChanges" },
      ],
      responseListId: "apologyResponses",
    },
    {
      id: "ratings",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "sincere",
          text: "How sincere did the apology feel?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
        {
          id: "felt",
          text: "How did it feel to apologise this way?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use the four parts when you say sorry",
    instruction:
      "This month, when you need to say sorry, use the four parts. Also notice a small repair attempt from your spouse and accept it.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "repaired",
        text: "Did we repair quickly after a hurt this month?",
        kind: "choice",
        listId: "repaired",
        max: 1,
      },
      {
        id: "make_up",
        text: "How well do we make up?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  cardSections: [{ stepId: "choices", title: "What helps me make up", questions: ["helps"] }],
  completion: { choiceSteps: ["ratings"], builders: ["apology"] },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_7: CommLesson = {
  id: "comm-7",
  order: 7,
  month: 9,
  title: "Appreciation and Encouragement",
  status: "published",
  reading: {
    title: "Appreciation and Encouragement",
    blocks: [
      {
        kind: "p",
        text: "Marriages are built in small moments. If we are not careful, we notice what is wrong far more than what is right. Over time, a couple who only talks about problems begins to feel like a team that only ever loses.",
      },
      { kind: "p", text: "Appreciation is the habit of noticing the good and saying it out loud." },
      { kind: "h", text: "Be specific" },
      {
        kind: "p",
        text: "\u201cThanks\u201d is nice. \u201cThank you for taking the kids to school today, it gave me an hour to finish my work, and I felt supported\u201d is powerful. A good appreciation names what they did, and what it meant to you.",
      },
      { kind: "h", text: "Appreciate three things" },
      {
        kind: "bullets",
        items: [
          "Who they are: their character (patient, faithful, hardworking, kind).",
          "What they did: a specific action.",
          "What it meant to you: how it made you feel or what it made possible.",
        ],
      },
      {
        kind: "p",
        text: "People feel appreciated in different ways. Some love to hear it, some to be helped, some to spend time together, some to receive a small gift, some to be touched. Find out what your spouse values, and tell them yours.",
      },
      {
        kind: "p",
        text: "Encourage each other\u2019s dreams. When your spouse shares a goal or a worry, respond with support first. \u201cI believe you can do this\u201d is a gift.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Palesa notices Farai has been working late to build up his business. Instead of complaining about the late nights, she says, \u201cI see how hard you are working for us, and I am proud of you. Thank you.\u201d Farai, who was feeling unseen, relaxes. The next day he does something kind for her.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Following a thank-you with a complaint (\u201cThanks, but you could also...\u201d).",
          "Saving appreciation for big occasions only.",
          "Flattery that is not true or specific.",
        ],
      },
      { kind: "p", text: "This month you will do a seven-day appreciation challenge." },
    ],
  },
  sources: [
    { reference: "1 Thessalonians 5:11", text: "", translation: "" },
    { reference: "Proverbs 16:24", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "appreciated_when",
          text: "I feel most appreciated when...",
          kind: "choice",
          listId: "appreciationPrefs",
          max: 2,
        },
        {
          id: "qualities",
          text: "Three things I appreciate about my spouse",
          kind: "choice",
          listId: "qualities",
          max: 3,
        },
      ],
    },
    {
      id: "exchange",
      kind: "textExchange",
      title: "One specific thank-you",
      prompt: "What they did, and what it meant to me",
      maxLength: 200,
    },
    {
      id: "challenge",
      kind: "dailyChallenge",
      title: "7-day appreciation challenge",
      instruction:
        "Each day for seven days, tell or message your spouse one specific appreciation. Tap Done today to keep your streak.",
      days: 7,
    },
    { id: "check", kind: "monthlyCheck" },
  ],
  monthlyCheck: {
    questions: [
      {
        id: "challenge_days",
        text: "How many days of the challenge did I complete?",
        kind: "auto",
      },
      {
        id: "appreciated",
        text: "How appreciated did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  cardSections: [
    { stepId: "choices", title: "I feel appreciated when...", questions: ["appreciated_when"] },
  ],
  completion: { exchanges: ["exchange"] },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_8: CommLesson = {
  id: "comm-8",
  order: 8,
  month: 10,
  title: "Outside Voices",
  status: "published",
  reading: {
    title: "Outside Voices",
    safetyNote:
      "If family or friends pressure you to accept harm, or to hide it, this is not a communication problem.",
    blocks: [
      {
        kind: "p",
        text: "Your marriage does not happen in a bubble. Parents, brothers and sisters, friends, colleagues, phones and social media all have a voice in your life. Many of those voices are loving. Some are not helpful. All of them need healthy boundaries.",
      },
      {
        kind: "p",
        text: "In our communities, respect for elders and extended family is a real strength. The goal is not distance. The goal is unity: the two of you deciding together, and then standing together.",
      },
      { kind: "h", text: "Five habits that protect a marriage" },
      {
        kind: "numbered",
        items: [
          "Talk to each other first. Before you agree to a request from family, or share a problem with a friend, speak with your spouse.",
          "Have a default reply. \u201cLet us talk about it and get back to you\u201d gives you time to decide together. It works for money requests, visits and advice you did not ask for.",
          "Be careful what you share. Your spouse\u2019s struggles and your arguments are not for everyone. Choose one or two wise, trusted people, such as a leader, a mature couple or a counsellor.",
          "Agree on phones. Choose times when phones go away: meals, the first hour at home, hard conversations, bedtime.",
          "Agree on social media. Decide what you share about your marriage and about each other. Do not post arguments, and ask before you post something about your spouse.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "A relative asks Nomsa for money again. Before, she would say yes to avoid conflict, and then argue with Blessing. Now she says, \u201cLet us talk about it and I will call you back.\u201d She and Blessing decide together what they can do, and she gives the answer as a team.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Complaining to family about your spouse, which turns them against each other.",
          "Letting phones quietly replace conversation.",
          "Treating a boundary as disrespect instead of an agreement you made together.",
        ],
      },
    ],
  },
  sources: [
    { reference: "Genesis 2:24", text: "", translation: "" },
    { reference: "Proverbs 11:13", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "friction",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "outside",
          text: "Where do outside voices cause us the most friction?",
          kind: "choice",
          listId: "outsideFriction",
          max: 2,
        },
        {
          id: "comfort",
          text: "How comfortable am I saying no to a request from family?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
      ],
    },
    {
      id: "outside",
      kind: "agreement",
      title: "Our Outside Voices Agreement",
      fields: [
        { id: "defaultReply", label: "Our default reply to requests", listId: "defaultReplyOptions" },
        { id: "keep", label: "What we keep inside our marriage (up to 3)", listId: "keepInside", max: 3 },
        { id: "counsel", label: "Who we can go to for wise counsel (up to 2)", listId: "counselTypes", max: 2 },
        { id: "phone", label: "Our phone rule", listId: "phoneRules" },
        { id: "social", label: "Our social media rules (up to 2)", listId: "socialRules", max: 2 },
      ],
    },
    {
      id: "scenario",
      kind: "scenario",
      title: "Scenario practice",
      instructions:
        "Choose one scenario. Read the sample script aloud, adapt it in your own words, then swap roles.",
      scenarios: [
        {
          id: "money",
          label: "A relative asks for money",
          script:
            "Sample: \u201cLet us talk about it and get back to you.\u201d Then decide together and answer as a team.",
          options: LISTS.scenarioMoney,
        },
        {
          id: "advice",
          label: "A parent gives advice you did not ask for",
          script:
            "Sample: \u201cThank you, we will think about it and decide together.\u201d",
          options: LISTS.scenarioParentAdvice,
        },
        {
          id: "friend",
          label: "A friend criticises your spouse",
          script:
            "Sample: \u201cI hear you, but I will talk to my spouse about it.\u201d",
          options: LISTS.scenarioFriendCriticism,
        },
        {
          id: "phone",
          label: "One of you is on the phone during a conversation",
          script: "Sample: \u201cPause \u2014 can we put the phones away for a few minutes?\u201d",
          options: LISTS.scenarioPhone,
        },
      ],
    },
    {
      id: "unity",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "united",
          text: "How united did I feel in this exercise?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
        },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use your agreement at least once",
    instruction:
      "This month, use your agreement at least once, for example a request from family, a phone moment, or a social media post.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "handled_together",
        text: "Did we handle outside requests and pressures together this month?",
        kind: "choice",
        listId: "handledTogether",
        max: 1,
      },
      {
        id: "protected",
        text: "How protected did our marriage feel from outside pressure?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  cardSections: [{ stepId: "outside", title: "Our Outside Voices Agreement" }],
  completion: { choiceSteps: ["unity"], agreements: ["outside"], scenarios: ["scenario"] },
  outputs: [COMMUNICATION_CARD],
};

const LESSON_9: CommLesson = {
  id: "comm-9",
  order: 9,
  month: 11,
  title: "End-of-Season Check",
  status: "published",
  summary: SEASON_SUMMARY,
  reading: {
    title: "End-of-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You have come to the end of the season. Look back at what you have learned about each other, how you listen, speak, disagree, repair, appreciate and protect your marriage.",
      },
      {
        kind: "p",
        text: "Take a moment to celebrate how far you have come. The couples who grow are not those who never struggle, but those who keep practising.",
      },
      {
        kind: "p",
        text: "Then look ahead. The program pauses over the summer, but your marriage does not. Choose one small habit to keep through the summer break, and begin the next season with a fresh review.",
      },
      {
        kind: "p",
        text: "Today you will see your progress over the season, name your proudest moment and your next step, and review Our Communication Card together.",
      },
    ],
  },
  sources: [
    { reference: "Philippians 3:13-14", text: "", translation: "" },
    { reference: "Galatians 6:9", text: "", translation: "" },
  ],
  steps: [
    { id: "reading", kind: "reading" },
    { id: "trend", kind: "trend", title: "Your season at a glance", summaryLessons: ["comm-5"] },
    {
      id: "reflect",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "proud",
          text: "My proudest communication moment this season",
          kind: "choice",
          listId: "proudMoments",
          max: 1,
        },
        {
          id: "helped",
          text: "The skill that helped us most",
          kind: "choice",
          listId: "allSkills",
          max: 1,
        },
        {
          id: "work_on",
          text: "The skill we still need to work on",
          kind: "choice",
          listId: "allSkills",
          max: 1,
        },
        {
          id: "grateful",
          text: "One thing I am grateful to my spouse for this season",
          kind: "choice",
          listId: "qualities",
          max: 1,
        },
        {
          id: "grateful_note",
          text: "A short note (optional)",
          kind: "text",
          maxLength: 200,
          optional: true,
        },
      ],
    },
    { id: "cardReview", kind: "review", title: "Review Our Communication Card" },
    {
      id: "nextStep",
      kind: "agreement",
      title: "Our next step",
      fields: [
        { id: "nextStep", label: "First step for next season", listId: "nextSteps" },
        { id: "summerHabit", label: "Habit to keep over the summer break", listId: "summerHabits" },
      ],
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Keep your summer habit",
    instruction:
      "Keep your summer habit. In March you will start the next season with a Welcome Back review.",
  },
  monthlyCheck: {
    questions: [
      {
        id: "understood_now",
        text: "Compared to March, how understood do I feel?",
        kind: "choice",
        listId: "understoodVsStart",
        max: 1,
      },
      {
        id: "confidence",
        text: "How confident am I in handling disagreements?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
      },
    ],
  },
  completion: { choiceSteps: ["reflect", "cardReview"], agreements: ["nextStep"] },
  outputs: [SEASON_SUMMARY, COMMUNICATION_CARD],
};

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

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensureCommunicationDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    const collection = db.collection(COMMUNICATION_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...COMMUNICATION_CONFIG,
        contentVersion: CONTENT_VERSION,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      // Upgrade old seeds: keep admin-edited lessons that already have content,
      // refresh untouched "coming soon" placeholders with the new lessons.
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = COMMUNICATION_CONFIG.lessons.map((defaults) => {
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
            lessons,
            lists: { ...COMMUNICATION_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...COMMUNICATION_CONFIG.help, ...(doc.help || {}) },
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

export async function getCommunicationConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(COMMUNICATION_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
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
  extraA?: any;
  extraB?: any;
  doneA?: boolean;
  doneB?: boolean;
  doneAtA?: Date | null;
  doneAtB?: Date | null;
  shared?: { values: Record<string, string[]>; proposedBy: "A" | "B" } | null;
  agreedByA?: boolean;
  agreedByB?: boolean;
  startedAt?: Date | null;
  remindedOn?: string[];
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

/**
 * Reveal view for choice questions with skip support. If either spouse
 * skipped a question, neither answer is sent for that question, so the device
 * cannot tell who skipped or what the other answered.
 */
export function visibleChoiceView(questions: CommQuestion[], state: LessonStateDoc | null, iAmA: boolean) {
  const view = stepView(state, iAmA);
  if (!view.revealed) return view;
  const mine = { ...((view.myData || {}) as Record<string, unknown>) };
  const theirs = { ...((view.theirData || {}) as Record<string, unknown>) };
  for (const question of questions) {
    const my = Array.isArray(mine[question.id]) && (mine[question.id] as unknown[]).length > 0;
    const their = Array.isArray(theirs[question.id]) && (theirs[question.id] as unknown[]).length > 0;
    if (!my || !their) {
      delete mine[question.id];
      delete theirs[question.id];
    }
  }
  return { ...view, myData: mine, theirData: theirs };
}

/** Confirmed by both, or by one spouse and 7 days have passed since. */
export function taskDone(state: LessonStateDoc | null): boolean {
  if (!state) return false;
  if (state.doneA && state.doneB) return true;
  const first = state.doneAtA || state.doneAtB;
  if (!first) return false;
  return Date.now() - new Date(first).getTime() >= SEVEN_DAYS_MS;
}

export function normalizeAgreementValues(values: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!values || typeof values !== "object") return out;
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    if (typeof value === "string") out[key] = [value];
    else if (Array.isArray(value)) out[key] = value.map(String);
  }
  return out;
}

export function agreementView(state: LessonStateDoc | null, iAmA: boolean) {
  if (!state?.shared) {
    return { values: null, agreedByMe: false, agreedBySpouse: false, agreed: false };
  }
  return {
    values: normalizeAgreementValues(state.shared.values),
    agreedByMe: Boolean(iAmA ? state.agreedByA : state.agreedByB),
    agreedBySpouse: Boolean(iAmA ? state.agreedByB : state.agreedByA),
    agreed: Boolean(state.agreedByA && state.agreedByB),
  };
}

/** Items for a sort step: the union of both spouses' picks in the source step. */
export function sortItems(
  step: Extract<CommStep, { kind: "sort" }>,
  states: LessonStateDoc[],
  lists: CommLists,
): CommOption[] {
  const source = (step.sourceStepId ? findState(states, step.sourceStepId) : null) as any;
  if (!source?.doneA || !source?.doneB) return [];
  const questionId = step.sourceQuestionId;
  const collect = (data: any): string[] => {
    if (!data) return [];
    if (questionId) return Array.isArray(data[questionId]) ? data[questionId].map(String) : [];
    return Object.values(data).flatMap((value) =>
      Array.isArray(value) ? value.map(String) : [],
    );
  };
  const ids = Array.from(new Set([...collect(source.dataA), ...collect(source.dataB)]));
  const limited = ids.slice(0, step.maxItems ?? 6);
  return limited.map((id) => {
    const match = Object.values(lists).find((list) => list.some((option) => option.id === id));
    return { id, label: optionLabel(match, id) || id };
  });
}

export function sortView(
  step: Extract<CommStep, { kind: "sort" }>,
  state: LessonStateDoc | null,
  states: LessonStateDoc[],
  lists: CommLists,
  iAmA: boolean,
) {
  const mySide = iAmA ? "A" : "B";
  return {
    items: sortItems(step, states, lists),
    values: state?.shared ? normalizeAgreementValues(state.shared.values) : null,
    proposedByMe: Boolean(state?.shared && state.shared.proposedBy === mySide),
    agreedByMe: Boolean(iAmA ? state?.agreedByA : state?.agreedByB),
    agreedBySpouse: Boolean(iAmA ? state?.agreedByB : state?.agreedByA),
    agreed: Boolean(state?.agreedByA && state?.agreedByB),
  };
}

/** Validate a sort proposal: every item assigned to one of the step's groups. */
export function cleanSort(
  groups: CommOption[],
  items: CommOption[],
  input: unknown,
): Record<string, string[]> | null {
  if (!input || typeof input !== "object" || !items.length) return null;
  const raw = input as Record<string, unknown>;
  const validGroups = new Set(groups.map((group) => group.id));
  const values: Record<string, string[]> = {};
  for (const item of items) {
    const group =
      typeof raw[item.id] === "string"
        ? String(raw[item.id])
        : Array.isArray(raw[item.id])
          ? String((raw[item.id] as unknown[])[0] ?? "")
          : "";
    if (!validGroups.has(group)) return null;
    values[item.id] = [group];
  }
  return values;
}

/** Validate a thought-balancer submission against its scenarios and lists. */
export function cleanBalancer(
  step: Extract<CommStep, { kind: "thoughtBalancer" }>,
  lists: CommLists,
  input: unknown,
): { chains: Record<string, string>[] } | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as { chains?: unknown };
  if (!Array.isArray(raw.chains)) return null;
  const byScenario = new Map(step.scenarios.map((scenario) => [scenario.id, scenario]));
  const chains: Record<string, string>[] = [];
  for (const entry of raw.chains) {
    if (!entry || typeof entry !== "object") return null;
    const chain = entry as Record<string, unknown>;
    const scenario = byScenario.get(String(chain.scenarioId));
    if (!scenario) return null;
    const valid = (listId: string | undefined, value: unknown) =>
      Boolean(
        (lists[listId || ""] || []).some((option) => option.id === String(value ?? "")),
      );
    const thought = valid(scenario.thoughtListId, chain.thought) ? String(chain.thought) : null;
    const balanced = valid(scenario.balancedListId, chain.balanced) ? String(chain.balanced) : null;
    const habit = scenario.habitListId
      ? valid(scenario.habitListId, chain.habit)
        ? String(chain.habit)
        : null
      : null;
    const question = scenario.questionListId
      ? valid(scenario.questionListId, chain.question)
        ? String(chain.question)
        : null
      : null;
    if (!thought || !balanced || (scenario.habitListId && !habit) || (scenario.questionListId && !question)) {
      return null;
    }
    chains.push({
      scenarioId: scenario.id,
      thought,
      balanced,
      ...(habit ? { habit } : {}),
      ...(question ? { question } : {}),
    });
  }
  if (chains.length !== step.scenarios.length) return null;
  return { chains };
}

/** Validate a private-choice submission against its question definitions. */
export function cleanChoices(
  questions: CommQuestion[],
  lists: CommLists,
  input: unknown,
  autoValues: Record<string, string> = {},
): Record<string, string[]> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const answers: Record<string, string[]> = {};
  for (const question of questions) {
    if (question.kind === "auto") {
      answers[question.id] = [String(autoValues[question.id] ?? "0")];
      continue;
    }
    if (question.kind === "text") {
      const value = typeof raw[question.id] === "string" ? String(raw[question.id]).trim() : "";
      if (!value && !question.optional) return null;
      if (value.length > (question.maxLength ?? 200)) return null;
      answers[question.id] = value ? [value] : [];
      continue;
    }
    if (question.kind === "rating") {
      const rawValue = Array.isArray(raw[question.id])
        ? (raw[question.id] as unknown[])[0]
        : raw[question.id];
      if ((rawValue == null || rawValue === "") && question.skippable) continue;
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
    if (!unique.length && question.skippable) continue;
    if (unique.length < 1 || unique.length > limit) return null;
    if (limit === 1 && unique.length !== 1) return null;
    answers[question.id] = unique;
  }
  return answers;
}

/** Validate agreement field values against their lists. */
export function cleanAgreement(
  fields: CommAgreeField[],
  lists: CommLists,
  input: unknown,
): Record<string, string[]> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const values: Record<string, string[]> = {};
  for (const field of fields) {
    const valid = new Set((lists[field.listId] || []).map((entry) => entry.id));
    const incoming = raw[field.id];
    const picked = Array.isArray(incoming)
      ? incoming.map(String)
      : typeof incoming === "string"
        ? [incoming]
        : [];
    const unique = Array.from(new Set(picked.filter((value) => valid.has(value))));
    const max = field.max ?? 1;
    if (unique.length < 1 || unique.length > max) return null;
    values[field.id] = unique;
  }
  // Fields that share a list must not pick the same option.
  const used = new Map<string, Set<string>>();
  for (const field of fields) {
    const seen = used.get(field.listId) || new Set<string>();
    for (const id of values[field.id]) {
      if (seen.has(id)) return null;
      seen.add(id);
    }
    used.set(field.listId, seen);
  }
  return values;
}

/** Validate a sentence-builder submission. `situations` is the agreed keys. */
export function cleanBuilder(
  step: Extract<CommStep, { kind: "sentenceBuilder" }>,
  lists: CommLists,
  situations: string[],
  input: unknown,
): Record<string, { values: Record<string, string>; because?: string }> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, any>;
  const keys = situations.length ? situations : ["single"];
  const out: Record<string, { values: Record<string, string>; because?: string }> = {};
  for (const key of keys) {
    const entry = raw[key];
    if (!entry || typeof entry !== "object") return null;
    const values: Record<string, string> = {};
    for (const field of step.fields) {
      const value = typeof entry[field.id] === "string" ? String(entry[field.id]) : "";
      const valid = new Set((lists[field.listId] || []).map((option) => option.id));
      if (!valid.has(value)) return null;
      values[field.id] = value;
    }
    let because: string | undefined;
    if (step.freeText) {
      const text = typeof entry.because === "string" ? entry.because.trim() : "";
      if (text.length > step.freeText.maxLength) return null;
      because = text || undefined;
    }
    out[key] = { values, because };
  }
  return out;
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

export const COMMUNICATION_RUNTIME: SkillRuntime = {
  skill: COMMUNICATION_SKILL,
  cardId: COMMUNICATION_CARD,
  cardAgreed: (card: any) => cardAgreed(card as CommCardDoc | null),
};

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
/* Card sections, trend view and summaries                            */
/* ------------------------------------------------------------------ */

export type CardSectionRow = {
  id: string;
  label: string;
  mine?: string[];
  theirs?: string[];
  shared?: string[];
};

export type CardSection = {
  key: string;
  title: string;
  kind: "individual" | "shared";
  rows: CardSectionRow[];
};

function labelsFor(question: CommQuestion, data: any, lists: CommLists): string[] {
  const values = Array.isArray(data?.[question.id]) ? (data[question.id] as string[]) : [];
  return values
    .map((value) =>
      question.kind === "rating"
        ? `${value} / ${question.maxRating ?? 5}`
        : optionLabel(lists[question.listId || ""], value),
    )
    .filter((label): label is string => Boolean(label));
}

/** Card additions that come from later lessons, built from revealed answers. */
export function buildCardSections(
  config: CommConfig,
  states: LessonStateDoc[],
  iAmA: boolean,
): CardSection[] {
  const byKey = new Map(states.map((state) => [`${state.lessonId}:${state.stepId}`, state]));
  const sections: CardSection[] = [];
  for (const lesson of config.lessons) {
    for (const entry of lesson.cardSections || []) {
      const step = (lesson.steps || []).find((candidate) => candidate.id === entry.stepId);
      const state = byKey.get(`${lesson.id}:${entry.stepId}`);
      if (!step || !state) continue;
      if (step.kind === "privateChoice") {
        if (!state.doneA || !state.doneB) continue;
        const questions = entry.questions?.length
          ? step.questions.filter((question) => entry.questions!.includes(question.id))
          : step.questions;
        const rows = questions
          .map((question) => ({
            id: question.id,
            label: question.text,
            mine: labelsFor(question, iAmA ? state.dataA : state.dataB, config.lists),
            theirs: labelsFor(question, iAmA ? state.dataB : state.dataA, config.lists),
          }))
          .filter((row) => row.mine?.length && row.theirs?.length);
        if (rows.length) {
          sections.push({ key: `${lesson.id}:${entry.stepId}`, title: entry.title, kind: "individual", rows });
        }
      } else if (step.kind === "agreement") {
        if (!state.agreedByA || !state.agreedByB) continue;
        const values = normalizeAgreementValues(state.shared?.values);
        const rows = step.fields.map((field) => ({
          id: field.id,
          label: field.label,
          shared: (values[field.id] || [])
            .map((id) => optionLabel(config.lists[field.listId], id))
            .filter((label): label is string => Boolean(label)),
        }));
        sections.push({ key: `${lesson.id}:${entry.stepId}`, title: entry.title, kind: "shared", rows });
      } else if (step.kind === "sort") {
        if (!state.agreedByA || !state.agreedByB) continue;
        const values = normalizeAgreementValues(state.shared?.values);
        // Step ids repeat across lessons ("choices" in nearly every one), so the
        // source answers have to come from this lesson's own row.
        const items = sortItems(
          step,
          states.filter((row) => row.lessonId === lesson.id),
          config.lists,
        );
        const rows = step.groups
          .map((group) => ({
            id: `${entry.stepId}:${group.id}`,
            label: group.label,
            shared: items
              .filter((item) => (values[item.id] || [])[0] === group.id)
              .map((item) => item.label),
          }))
          .filter((row) => row.shared.length);
        if (rows.length) {
          sections.push({ key: `${lesson.id}:${entry.stepId}`, title: entry.title, kind: "shared", rows });
        }
      }
    }
  }
  return sections;
}

export type TrendCheck = {
  text: string;
  kind: CommQuestion["kind"];
  listId?: string;
  maxRating?: number;
  mine: string[];
  theirs: string[];
};

export type TrendEntry = {
  lessonId: string;
  title: string;
  order: number;
  month: number;
  checks: TrendCheck[];
};

export type TrendSummaryRow = {
  label: string;
  mine?: string[];
  theirs?: string[];
  shared?: string[];
};

export type TrendSummary = {
  lessonId: string;
  title: string;
  rows: TrendSummaryRow[];
};

export function buildTrend(
  config: CommConfig,
  states: LessonStateDoc[],
  iAmA: boolean,
  summaryLessons: string[] = [],
): { entries: TrendEntry[]; summaries: TrendSummary[] } {
  const entries: TrendEntry[] = [];
  for (const lesson of [...config.lessons].sort((a, b) => a.order - b.order)) {
    const checkStep = (lesson.steps || []).find((step) => step.kind === "monthlyCheck");
    if (!checkStep || !lesson.monthlyCheck) continue;
    const state = findState(
      states.filter((row) => row.lessonId === lesson.id),
      checkStep.id,
    );
    if (!state?.doneA || !state?.doneB) continue;
    const checks = lesson.monthlyCheck.questions
      .map((question) => ({
        text: question.text,
        kind: question.kind,
        listId: question.listId,
        maxRating: question.maxRating,
        mine: labelsFor(question, iAmA ? state.dataA : state.dataB, config.lists),
        theirs: labelsFor(question, iAmA ? state.dataB : state.dataA, config.lists),
      }))
      .filter((check) => check.mine.length && check.theirs.length);
    if (!checks.length) continue;
    entries.push({
      lessonId: lesson.id,
      title: lesson.title,
      order: lesson.order,
      month: lesson.month,
      checks,
    });
  }

  const summaries: TrendSummary[] = [];
  for (const lessonId of summaryLessons) {
    const lesson = getLesson(config, lessonId);
    if (!lesson?.steps) continue;
    const lessonStates = states.filter((row) => row.lessonId === lesson.id);
    const rows: TrendSummaryRow[] = [];
    for (const step of lesson.steps) {
      const state = findState(lessonStates, step.id);
      if (!state) continue;
      if (step.kind === "privateChoice" && state.doneA && state.doneB) {
        for (const question of step.questions) {
          if (question.kind === "text") continue;
          const mine = labelsFor(question, iAmA ? state.dataA : state.dataB, config.lists);
          const theirs = labelsFor(question, iAmA ? state.dataB : state.dataA, config.lists);
          if (!mine.length || !theirs.length) continue;
          rows.push({ label: question.text, mine, theirs });
        }
      } else if (step.kind === "agreement" && state.agreedByA && state.agreedByB) {
        const values = normalizeAgreementValues(state.shared?.values);
        for (const field of step.fields) {
          rows.push({
            label: field.label,
            shared: (values[field.id] || [])
              .map((id) => optionLabel(config.lists[field.listId], id))
              .filter((label): label is string => Boolean(label)),
          });
        }
      }
    }
    if (rows.length) summaries.push({ lessonId: lesson.id, title: lesson.title, rows });
  }
  return { entries, summaries };
}

/** Resolve the agreed situations a sentence builder works from. */
export function resolveBuilderSituations(
  step: Extract<CommStep, { kind: "sentenceBuilder" }>,
  states: LessonStateDoc[],
  lists: CommLists,
): CommOption[] {
  if (!step.situationStepId) return [];
  const state = findState(states, step.situationStepId);
  if (!state?.shared || !state.agreedByA || !state.agreedByB) return [];
  const values = normalizeAgreementValues(state.shared.values);
  const ids = Array.from(
    new Set(Object.values(values).flatMap((ids) => ids)),
  );
  return ids.map((id) => {
    const match = Object.values(lists).find((list) => list.some((option) => option.id === id));
    return { id, label: optionLabel(match, id) || id };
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
  runtime: SkillRuntime = COMMUNICATION_RUNTIME,
): Promise<boolean> {
  const rules = lesson.completion;
  if (!rules) return false;
  const [states, card, progress] = await Promise.all([
    db
      .collection<LessonStateDoc>(LESSON_STATE_COLLECTION)
      .find({ coupleId, skill: runtime.skill, season, lessonId: lesson.id })
      .toArray(),
    db.collection(SKILL_ARTIFACTS_COLLECTION).findOne({ coupleId, artifactId: runtime.cardId }),
    db.collection(LESSON_PROGRESS_COLLECTION).findOne({ coupleId, lessonId: lesson.id, season }),
  ]);
  if (progress?.status === LESSON_STATUS.COMPLETED) return true;

  const byStep = new Map(states.map((state) => [state.stepId, state]));
  const bothSubmitted = (steps: string[]) =>
    steps.every((stepId) => {
      const step = byStep.get(stepId);
      return Boolean(step?.doneA && step?.doneB);
    });
  const bothAgreed = (steps: string[]) =>
    steps.every((stepId) => {
      const step = byStep.get(stepId);
      return Boolean(step?.agreedByA && step?.agreedByB);
    });
  const bothResponded = (steps: string[]) =>
    steps.every((stepId) => {
      const step = byStep.get(stepId);
      return Boolean(step?.doneA && step?.doneB && step.extraA && step.extraB);
    });

  let complete = true;
  if (rules.choiceSteps?.length && !bothSubmitted(rules.choiceSteps)) complete = false;
  if (rules.agreements?.length && !bothAgreed(rules.agreements)) complete = false;
  if (rules.builders?.length && !bothResponded(rules.builders)) complete = false;
  if (rules.exchanges?.length && !bothResponded(rules.exchanges)) complete = false;
  if (rules.scenarios?.length && !bothSubmitted(rules.scenarios)) complete = false;
  if (rules.sorts?.length && !bothAgreed(rules.sorts)) complete = false;
  if (rules.balancers?.length && !bothSubmitted(rules.balancers)) complete = false;
  if (rules.reviews?.length && !bothSubmitted(rules.reviews)) complete = false;
  if (rules.exercises?.length) {
    for (const stepId of rules.exercises) {
      const row = byStep.get(stepId);
      if (!row?.doneA || !row?.doneB) complete = false;
    }
  }
  if (rules.card && !runtime.cardAgreed(card)) complete = false;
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

/** Persist a Mid-Season or Season summary and return it. */
export async function saveLessonSummary(
  db: Db,
  coupleId: string,
  season: string,
  config: CommConfig,
  lesson: CommLesson,
  allStates: LessonStateDoc[],
  iAmA: boolean,
  runtime: SkillRuntime = COMMUNICATION_RUNTIME,
): Promise<void> {
  if (!lesson.summary) return;
  const trendStep = (lesson.steps || []).find((step) => step.kind === "trend");
  const summaryLessons = trendStep?.kind === "trend" ? trendStep.summaryLessons || [] : [];
  const trend = buildTrend(config, allStates, iAmA, summaryLessons);
  const lessonStates = allStates.filter((state) => state.lessonId === lesson.id);

  const reflections: TrendSummaryRow[] = [];
  for (const step of lesson.steps || []) {
    const state = findState(lessonStates, step.id);
    if (!state) continue;
    if (step.kind === "privateChoice" && state.doneA && state.doneB) {
      for (const question of step.questions) {
        const mine = labelsFor(question, iAmA ? state.dataA : state.dataB, config.lists);
        const theirs = labelsFor(question, iAmA ? state.dataB : state.dataA, config.lists);
        if (!mine.length || !theirs.length) continue;
        reflections.push({ label: question.text, mine, theirs });
      }
    } else if (step.kind === "agreement" && state.agreedByA && state.agreedByB) {
      const values = normalizeAgreementValues(state.shared?.values);
      for (const field of step.fields) {
        reflections.push({
          label: field.label,
          shared: (values[field.id] || [])
            .map((id) => optionLabel(config.lists[field.listId], id))
            .filter((label): label is string => Boolean(label)),
        });
      }
    }
  }

  const payload = {
    coupleId,
    skill: runtime.skill,
    season,
    artifactId: lesson.summary,
    lessonId: lesson.id,
    title: lesson.title,
    trend,
    reflections,
    savedAt: now(),
  };
  await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .replaceOne({ coupleId, artifactId: lesson.summary }, payload, { upsert: true });

  if (lesson.summary === SEASON_SUMMARY || lesson.summary === runtime.seasonSummaryId) {
    const card = (await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .findOne({ coupleId, artifactId: runtime.cardId })) as unknown as CommCardDoc | null;
    const next: any = {
      ...(card || {}),
      coupleId,
      artifactId: runtime.cardId,
      skill: runtime.skill,
      season: card?.season || season,
      version: (card?.version || 1) + 1,
    };
    delete next._id;
    next.createdAt = card?.createdAt || now();
    next.updatedAt = now();
    next.history = [
      ...(card?.history || []).slice(-19),
      { version: next.version, savedAt: now(), reason: "season_review" },
    ];
    await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .replaceOne({ coupleId, artifactId: runtime.cardId }, next, { upsert: true });
  }
}
