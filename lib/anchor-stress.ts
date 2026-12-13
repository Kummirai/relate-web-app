/**
 * Anchor Club: Stress and Emotional Wellbeing (single parents).
 *
 * Same shared lesson engine, source library and monthly-check pattern as Pulse,
 * with one difference: an Anchor member works entirely alone. There is no
 * accountability pair, so the lesson engine records each answer on both sides of
 * a member's own state row (`solo` in the skill context) and the partner side is
 * stripped from every payload. Nothing is ever shared with another member, and
 * notifications are not sent at all.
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
import { currentSeasonKey, now, resolveUserDoc } from "./couple";
import { ensureSourceDefaults } from "./sources";
import { getLatestMembership } from "./club-join";
import { resolveSession } from "./community-auth";
import { getDb } from "./mongodb";
import { scrubSolo } from "./skill-lessons";
import { errorJson } from "./spark-routine";

export const ANCHOR_STRESS_SKILL = "anchor_stress";
export const ANCHOR_STRESS_CARD = "anchor_stress_card";
export const ANCHOR_STRESS_CONFIG_COLLECTION = "anchor_stress_config";
export const ANCHOR_STRESS_NUDGE_COLLECTION = "anchor_stress_nudge";
export const ANCHOR_STRESS_MID_SEASON_SUMMARY = "anchor_stress_mid_season_summary";
export const ANCHOR_STRESS_SEASON_SUMMARY = "anchor_stress_season_summary";

const CONFIG_ID = "anchor_stress_config";
const CONTENT_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Option lists                                                       */
/* ------------------------------------------------------------------ */

const LISTS: CommConfig["lists"] = {
  /* Lesson 1 */
  bodySigns: [
    { id: "headaches", label: "Headaches" },
    { id: "muscle_tension", label: "Muscle tension" },
    { id: "stomach", label: "Stomach problems" },
    { id: "heartbeat", label: "A faster heartbeat" },
    { id: "tiredness", label: "Tiredness that does not lift" },
    { id: "sleep_trouble", label: "Trouble sleeping" },
  ],
  mindSigns: [
    { id: "concentrating", label: "Trouble concentrating" },
    { id: "forgetfulness", label: "Forgetfulness" },
    { id: "overwhelmed", label: "Feeling overwhelmed" },
    { id: "constant_worry", label: "Constant worry" },
    { id: "short_temper", label: "A shorter temper than usual" },
    { id: "negative", label: "Negative thoughts about myself" },
  ],
  behaviorSigns: [
    { id: "snap_children", label: "I snap at my children" },
    { id: "snap_loved_ones", label: "I snap at the people I love" },
    { id: "sleep_changes", label: "Sleeping too much or too little" },
    { id: "eat_changes", label: "Eating too much or too little" },
    { id: "withdrawing", label: "Withdrawing from people" },
    { id: "staying_busy", label: "Staying too busy to feel anything" },
  ],
  whatHelps: [
    { id: "listening_ear", label: "A listening ear" },
    { id: "children_help", label: "Practical help with the children" },
    { id: "time_alone", label: "Time alone" },
    { id: "reassurance", label: "Reassurance" },
    { id: "rest_reminder", label: "A reminder to rest" },
    { id: "quiet_time", label: "Prayer or quiet time" },
  ],
  leanOn: [
    { id: "family", label: "A family member" },
    { id: "friend", label: "A friend" },
    { id: "neighbour", label: "A neighbour" },
    { id: "community", label: "Someone at church or in the community" },
    { id: "co_parent", label: "My co-parent" },
    { id: "nobody", label: "Nobody right now" },
  ],
  checkInWords: [
    { id: "stress_number", label: "How is your stress today, 1 to 5?" },
    { id: "listen_help_space", label: "Do you need a listen, some help, or some space?" },
    { id: "one_thing", label: "What is the one thing on your mind today?" },
    { id: "rest_nudge", label: "Have you eaten and rested today?" },
    { id: "no_strength", label: "You do not have to be strong with me today." },
  ],
  shareStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "once", label: "Once" },
    { id: "more", label: "More than once" },
  ],

  /* Lesson 2 */
  stressSources: [
    { id: "money", label: "Money" },
    { id: "time_work", label: "Time and work" },
    { id: "childcare", label: "Childcare" },
    { id: "only_decisions", label: "Being the only decision-maker" },
    { id: "children_needs", label: "My children's needs" },
    { id: "co_parent", label: "My co-parent or former partner" },
    { id: "loneliness", label: "Loneliness or judgment" },
    { id: "housing", label: "Housing" },
    { id: "health", label: "Health, mine or my child's" },
    { id: "family_expectations", label: "Family expectations" },
    { id: "grief", label: "Grief or loss" },
    { id: "future", label: "Uncertainty about the future" },
  ],
  sourceGroups: [
    { id: "change", label: "I can change it" },
    { id: "cope", label: "I can cope with it" },
    { id: "share", label: "I can share it" },
  ],
  firstSteps: [
    { id: "one_favour", label: "Ask a trusted person for one specific favour" },
    { id: "swap_runs", label: "Swap school runs with another parent" },
    { id: "flexible_hours", label: "Ask my employer about flexible hours" },
    { id: "support_partner", label: "Talk to a support partner" },
    { id: "parent_group", label: "Find a single-parent group" },
    { id: "professional", label: "Speak to a professional" },
  ],
  stepTaken: [
    { id: "not_yet", label: "Not yet" },
    { id: "started", label: "Started" },
    { id: "done", label: "Done" },
  ],

  /* Lesson 3 */
  resetParts: [
    { id: "slow_breathing", label: "Slow breathing" },
    { id: "grounding", label: "Grounding: see, hear, touch" },
    { id: "short_walk", label: "A short walk" },
    { id: "stretching", label: "Stretching" },
    { id: "quiet_prayer", label: "Quiet prayer or stillness" },
  ],
  resetWhen: [
    { id: "after_waking", label: "After waking" },
    { id: "in_car", label: "In the car, before I go in" },
    { id: "at_lunch", label: "At lunch" },
    { id: "after_children", label: "After the children sleep" },
    { id: "before_bed", label: "Before bed" },
  ],
  resetCues: [
    { id: "voice_rising", label: "When I feel my voice rising" },
    { id: "before_door", label: "Before I walk through the door" },
    { id: "meltdown", label: "When a child melts down" },
    { id: "money_thoughts", label: "When money worries start spinning" },
    { id: "school_meeting", label: "Before a school meeting" },
    { id: "alone_evening", label: "On the quiet evenings that feel heavy" },
  ],

  /* Lesson 4 */
  thinkingHabits: [
    { id: "catastrophising", label: "Catastrophising: jumping to the worst" },
    { id: "mind_reading", label: "Mind reading: assuming I know what others think" },
    { id: "fortune_telling", label: "Fortune telling: predicting it will go badly" },
    { id: "all_or_nothing", label: "All-or-nothing: completely good or completely bad" },
    { id: "shoulds", label: "Shoulds and musts: strict rules for myself" },
    { id: "labelling", label: "Labelling myself: 'I am a bad parent'" },
  ],
  guiltTriggers: [
    { id: "time_children", label: "Time with my children" },
    { id: "work_hours", label: "Work hours" },
    { id: "other_parent", label: "My children's other parent not being around" },
    { id: "afford", label: "What I can afford" },
    { id: "screen_time", label: "Screen time" },
    { id: "tired_snapping", label: "Being tired and short-tempered" },
    { id: "comparing", label: "Comparing myself with other parents" },
    { id: "being_judged", label: "Being judged by others" },
  ],
  guiltKind: [
    { id: "value", label: "A value I want to live by" },
    { id: "standard", label: "An unrealistic standard" },
    { id: "unsure", label: "Not sure yet" },
  ],
  guiltResponses: [
    { id: "bedtime_present", label: "Be present at bedtime, even for ten minutes" },
    { id: "say_sorry", label: "Say sorry and explain what happened" },
    { id: "capture_event", label: "Capture the next school event and watch it together" },
    { id: "weekly_treat", label: "Plan one small thing each week that costs little" },
    { id: "phone_away", label: "Put my phone away when we are together" },
    { id: "ask_weekly_help", label: "Ask for help with one task each week" },
    { id: "let_go", label: "Let it go: this is an unrealistic standard" },
  ],
  eventThoughts: [
    { id: "failed", label: "I failed my daughter." },
    { id: "bad_mother", label: "I am a bad mother." },
    { id: "remembers", label: "She will always remember that I was not there." },
  ],
  eventBalanced: [
    { id: "could_not", label: "I could not be there, and I can still show her she matters." },
    { id: "one_event", label: "Missing one event is not the same as missing her childhood." },
    { id: "make_plan", label: "I cannot change that evening, but I can plan what happens next." },
  ],
  snapThoughts: [
    { id: "bad_parent", label: "I snapped, so I am a bad parent." },
    { id: "damaged", label: "My children are being damaged by this." },
    { id: "cannot", label: "I cannot do this on my own." },
  ],
  snapBalanced: [
    { id: "tired_repair", label: "I was tired and I snapped. I can say sorry and try again tomorrow." },
    { id: "one_evening", label: "One rough evening is not the whole week." },
    { id: "ask_support", label: "Needing support does not mean I am failing." },
  ],
  myBalanced: [
    { id: "could_not", label: "I could not be there, and I can still show her she matters." },
    { id: "one_event", label: "Missing one event is not the same as missing her childhood." },
    { id: "make_plan", label: "I cannot change that evening, but I can plan what happens next." },
    { id: "tired_repair", label: "I was tired and I snapped. I can say sorry and try again tomorrow." },
    { id: "one_evening", label: "One rough evening is not the whole week." },
    { id: "ask_support", label: "Needing support does not mean I am failing." },
  ],
  balanceQuestions: [
    { id: "evidence", label: "What is the evidence for this thought, and what is against it?" },
    { id: "friend", label: "What would I tell a friend who had this thought?" },
    { id: "likely", label: "What is most likely to actually happen?" },
    { id: "assuming", label: "Am I assuming I know what someone else thinks?" },
  ],
  goodEnough: [
    { id: "loved_fed_safe", label: "My children are loved, fed and safe." },
    { id: "present_matters", label: "I am present when it matters." },
    { id: "repair", label: "I say sorry and try again." },
    { id: "ask_help", label: "I ask for help." },
    { id: "care_self", label: "I take care of myself so I can care for them." },
    { id: "enough", label: "Doing my best is enough." },
  ],
  catchCounts: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2" },
    { id: "three_plus", label: "3 or more" },
  ],

  /* Lesson 5 */
  midTools: [
    { id: "slow_breathing", label: "Slow breathing" },
    { id: "five_reset", label: "My 5-minute reset" },
    { id: "two_reset", label: "My 2-minute emergency reset" },
    { id: "balanced_thinking", label: "Balanced thinking" },
    { id: "check_in_words", label: "My check-in words" },
    { id: "sharing", label: "Sharing a stress with someone" },
  ],
  helpWould: [
    { id: "more_practice", label: "More practice" },
    { id: "reminder", label: "A reminder" },
    { id: "talk_leader", label: "A talk with a support person or leader" },
    { id: "revisit", label: "Revisiting a lesson" },
    { id: "different_time", label: "A different time of day" },
  ],
  oneChanges: [
    { id: "reset_three", label: "Do my reset three times a week" },
    { id: "emergency_rush", label: "Use my emergency reset before the evening rush" },
    { id: "protect_evening", label: "Protect an evening for rest" },
    { id: "ask_weekly", label: "Ask for help with one task each week" },
    { id: "balance_weekly", label: "Practise balancing one thought a week" },
  ],
  celebrations: [
    { id: "treat", label: "A treat for me" },
    { id: "walk", label: "A walk on my own" },
    { id: "movie", label: "A family movie night" },
    { id: "thank_someone", label: "A thank-you to someone who helped" },
    { id: "give_thanks", label: "A moment of thanks" },
  ],
  practiceStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "sometimes", label: "Sometimes" },
    { id: "most_weeks", label: "Most weeks" },
  ],

  /* Lesson 6 */
  supportRoles: [
    { id: "family", label: "Family" },
    { id: "friends", label: "Friends" },
    { id: "neighbours", label: "Neighbours" },
    { id: "other_parents", label: "Other parents" },
    { id: "community", label: "People at church or in the community" },
    { id: "colleagues", label: "Colleagues" },
    { id: "teachers", label: "Teachers and school staff" },
    { id: "co_parent", label: "My co-parent" },
    { id: "club", label: "Anchor Club members" },
    { id: "nobody", label: "Nobody right now" },
  ],
  supportKinds: [
    { id: "practical", label: "Practical help" },
    { id: "emotional", label: "Emotional support" },
    { id: "information", label: "Information and advice" },
  ],
  supportGaps: [
    { id: "weeknights", label: "No practical help on weekday afternoons" },
    { id: "evening_talk", label: "No one to talk to in the evening" },
    { id: "advice", label: "No one to advise me about school or health" },
    { id: "money_worry", label: "No one to think through money with" },
    { id: "weekends", label: "No company at weekends" },
    { id: "small_favour", label: "No one I feel able to ask for a favour" },
  ],
  asks: [
    { id: "school_lift", label: "A lift to school once a week" },
    { id: "saturday_childcare", label: "An hour of childcare on a Saturday" },
    { id: "sunday_call", label: "A listening call on Sunday evenings" },
    { id: "school_advice", label: "Advice about my child's school" },
    { id: "work_help", label: "Help with a work application" },
    { id: "meal_swap", label: "A meal swap" },
  ],
  groups: [
    { id: "single_parent_group", label: "A single-parent group" },
    { id: "faith_group", label: "A church or faith group" },
    { id: "community_centre", label: "A community centre" },
    { id: "online_group", label: "An online group" },
    { id: "club_gathering", label: "An Anchor Club gathering" },
  ],
  partnerCount: [
    { id: "one", label: "One person, checked in once a month" },
    { id: "two", label: "Two people, checked in once a month" },
    { id: "not_ready", label: "Not ready for this yet" },
  ],
  partnerRoles: [
    { id: "family", label: "A family member" },
    { id: "friend", label: "A friend" },
    { id: "neighbour", label: "A neighbour" },
    { id: "club_member", label: "Another Anchor member I trust" },
    { id: "leader", label: "A leader at church or in the community" },
  ],
  askCounts: [
    { id: "no", label: "No" },
    { id: "once", label: "Once" },
    { id: "more", label: "More than once" },
  ],

  /* Lesson 7 */
  drains: [
    { id: "work", label: "Work" },
    { id: "commuting", label: "Commuting" },
    { id: "household", label: "Household tasks" },
    { id: "schedules", label: "My children's schedules" },
    { id: "helping_family", label: "Helping my family" },
    { id: "commitments", label: "Church or community commitments" },
    { id: "phone", label: "My phone" },
    { id: "sick_relative", label: "Caring for a sick relative" },
  ],
  recharges: [
    { id: "sleep", label: "Sleep" },
    { id: "walk", label: "A walk" },
    { id: "exercise", label: "Exercise" },
    { id: "quiet_time", label: "Prayer or quiet time" },
    { id: "friends", label: "Time with friends" },
    { id: "hobby", label: "A hobby" },
    { id: "children_time", label: "Unhurried time with my children" },
    { id: "other_parents", label: "Time with other parents" },
  ],
  restSlots: [
    { id: "wed_evening", label: "Wednesday evening after 8pm" },
    { id: "weekday_evening", label: "One weekday evening after the children sleep" },
    { id: "saturday_morning", label: "Saturday morning" },
    { id: "sunday_after", label: "Sunday after church" },
    { id: "early_morning", label: "Early morning, before they wake" },
    { id: "lunch_block", label: "My lunch break, once a week" },
  ],
  dailyPockets: [
    { id: "after_children", label: "Ten minutes after the children are in bed" },
    { id: "before_waking", label: "A quiet cup of tea before they wake" },
    { id: "lunch_break", label: "Ten minutes at my lunch break" },
    { id: "car_park", label: "Two minutes in the car before I go in" },
  ],
  reduceHow: [
    { id: "reduce", label: "Reduce it" },
    { id: "share", label: "Share it" },
    { id: "keep", label: "Keep it for now" },
  ],
  bedtimes: [
    { id: "2100", label: "9:00pm" },
    { id: "2130", label: "9:30pm" },
    { id: "2200", label: "10:00pm" },
    { id: "2230", label: "10:30pm" },
    { id: "asap", label: "As early as I can on school nights" },
  ],
  noSentences: [
    { id: "cannot_now", label: "I would love to, but I cannot take that on right now." },
    { id: "take_break", label: "I need to take a break from this for a season." },
    { id: "come_back", label: "Let me check and come back to you." },
    { id: "not_week", label: "I cannot this week, but I can next week." },
    { id: "not_term", label: "Thank you for thinking of me — not this term." },
  ],
  restWeeks: [
    { id: "none", label: "None" },
    { id: "one_two", label: "1 to 2" },
    { id: "three_plus", label: "3 or more" },
  ],

  /* Lesson 8 */
  supportWho: [
    { id: "doctor", label: "A doctor or clinic" },
    { id: "counsellor", label: "A counsellor" },
    { id: "leader", label: "A trusted leader" },
    { id: "mentor", label: "A mentor" },
    { id: "family", label: "A family member" },
    { id: "friend", label: "A friend" },
  ],
  tellPhrases: [
    { id: "not_myself", label: "I have not been myself lately." },
    { id: "extra_support", label: "I need some extra support." },
    { id: "really_doing", label: "Can we talk about how I am really doing?" },
    { id: "hard_season", label: "This season is heavier than I expected." },
  ],
  caregivers: [
    { id: "mother", label: "My mother" },
    { id: "father", label: "My father" },
    { id: "sister", label: "My sister" },
    { id: "brother", label: "My brother" },
    { id: "aunt_uncle", label: "An aunt or uncle" },
    { id: "close_friend", label: "A close friend" },
    { id: "neighbour", label: "A neighbour" },
    { id: "church_member", label: "Someone at church" },
  ],
  planParts: [
    { id: "information", label: "Their essential information" },
    { id: "caregivers", label: "Who would care for them" },
    { id: "contacts", label: "Emergency contacts" },
    { id: "routine", label: "The usual routine" },
    { id: "papers", label: "Where the important papers are kept" },
    { id: "told_people", label: "The people on the plan know they are on it" },
  ],
  planStatus: [
    { id: "not_started", label: "Not started" },
    { id: "partly", label: "Partly done" },
    { id: "complete", label: "Complete and shared" },
  ],

  /* Lesson 9 */
  proudMoments: [
    { id: "calm_pressure", label: "A calm moment under pressure" },
    { id: "asked_help", label: "Asking for help" },
    { id: "protected_rest", label: "Protecting my rest" },
    { id: "balanced_guilt", label: "Balancing a guilty thought" },
    { id: "built_support", label: "Building my support" },
    { id: "finished_plan", label: "Finishing my Plan for My Children" },
    { id: "other", label: "Something else" },
  ],
  gratefulFor: [
    { id: "person", label: "A person who helped me" },
    { id: "small_win", label: "A small win" },
    { id: "children", label: "My children" },
    { id: "faith", label: "My faith" },
    { id: "other", label: "Something else" },
  ],
  seasonTools: [
    { id: "noticing_signs", label: "Noticing my signs" },
    { id: "sorting_sources", label: "Sorting what I can change, cope with, share" },
    { id: "five_reset", label: "My 5-minute reset" },
    { id: "two_reset", label: "My 2-minute emergency reset" },
    { id: "balanced_thinking", label: "Balancing thoughts" },
    { id: "good_enough", label: "My good-enough standard" },
    { id: "check_in_words", label: "My check-in words" },
    { id: "support_map", label: "My support map" },
    { id: "asking_help", label: "Asking for help" },
    { id: "rest_block", label: "My rest block" },
    { id: "saying_no", label: "Saying no kindly" },
    { id: "support_plan", label: "My support plan" },
    { id: "children_plan", label: "My Plan for My Children" },
  ],
  nextSteps: [
    { id: "keep_reset", label: "Keep my reset daily" },
    { id: "check_in_weekly", label: "Use my check-in words each week" },
    { id: "protect_block", label: "Protect my rest block" },
    { id: "join_group", label: "Join a group" },
    { id: "review_plan", label: "Review my Plan for My Children each year" },
    { id: "revisit_lesson", label: "Revisit a lesson that helped" },
  ],
  summerHabits: [
    { id: "ten_minute_walk", label: "A ten-minute walk after the children are asleep" },
    { id: "keep_reset", label: "Keep my reset, even in a looser routine" },
    { id: "keep_block", label: "Keep my weekly rest block" },
    { id: "weekly_call", label: "One weekly call with a support person" },
    { id: "plan_childcare", label: "Arrange holiday childcare early" },
  ],
  summerContacts: [
    { id: "family", label: "A family member" },
    { id: "friend", label: "A friend" },
    { id: "neighbour", label: "A neighbour" },
    { id: "leader", label: "A church or community leader" },
    { id: "club_member", label: "Another Anchor member" },
  ],
  thankYouMessages: [
    { id: "listened", label: "Thank you for listening when things were hard." },
    { id: "practical", label: "Thank you for the practical help. It gave me time with my children." },
    { id: "checked_in", label: "Thank you for checking on me. It mattered more than you know." },
    { id: "prayers", label: "Thank you for praying for me and my children." },
  ],
  handleCompare: [
    { id: "less_well", label: "Less well" },
    { id: "same", label: "About the same" },
    { id: "better", label: "Better" },
  ],

  /* Shared */
  taskWent: [
    { id: "not_yet", label: "Not yet" },
    { id: "tried", label: "I tried it" },
    { id: "done", label: "I did it" },
  ],
};

/* ------------------------------------------------------------------ */
/* Lessons                                                            */
/* ------------------------------------------------------------------ */

const LESSON_1: CommLesson = {
  id: "anchor-str-1",
  order: 1,
  month: 3,
  title: "Understanding Stress",
  status: "published",
  reading: {
    title: "You carry a lot",
    blocks: [
      {
        kind: "p",
        text: "When you parent alone, you may be the earner, cook, driver, helper and comforter, all in one day. It is no surprise that you feel tired. Stress is a normal response to a heavy load, and it does not mean you are failing.",
      },
      {
        kind: "p",
        text: "Stress is the body's reaction to feeling under pressure. It comes with change and challenges: money worries, work problems, difficult relationships. Single parents often meet all three at once, with no one to hand the load to at the end of the day.",
      },
      { kind: "h", text: "Why it can feel heavier" },
      {
        kind: "p",
        text: "Research suggests this is not in your head. Single parents have been shown to experience higher levels of chronic stress, loneliness and depression, and they often manage several pressures together, including stigma, work and money. One review of the research makes a point worth remembering: the main strain comes not from being a parent, but from handling the household and its decisions alone. It is the load, not the love.",
      },
      {
        kind: "p",
        text: "A caution: much of this research focuses on single mothers, and links their poorer health mainly to chronic economic and social stressors. Single fathers face the same pressures, and this lesson is for every parent.",
      },
      { kind: "h", text: "There is good news too" },
      {
        kind: "p",
        text: "Many single parents cope well, drawing on their faith and their support networks. One study found that how supported a person felt had a strong negative association with psychological distress, even after other factors were taken into account. Support matters, and you will build more of it in this skill.",
      },
      { kind: "h", text: "Stress is not always bad" },
      {
        kind: "p",
        text: "A little stress can be brief and even motivating. The problem is stress that goes on for a long time, which wears on both mind and body.",
      },
      { kind: "h", text: "Stress shows up in three places" },
      {
        kind: "bullets",
        items: [
          "Body: headaches, muscle tension, stomach problems, a faster heartbeat, tiredness.",
          "Mind: trouble concentrating, forgetfulness, feeling overwhelmed, constant worry.",
          "Behavior: snapping at the people you love, sleeping or eating too much or too little, withdrawing, or staying too busy to feel anything.",
        ],
      },
      {
        kind: "p",
        text: "Sometimes stress builds up gradually, and you do not notice until it is too late. That is why noticing your own early signs is the first skill.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: 'Mpho is a single mother of two. For weeks she has been sleeping badly, snapping at her children over homework, and then feeling guilty. She thinks she is a bad mother. When she looks at the three places stress shows up, she realises these are signs of stress, not of failure. She tells her friend Zanele, "I think I am carrying too much." Zanele offers to take the children once a week.',
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Notice your own signs of stress in body, mind and behavior.",
          'Name it: "I think I am stressed because..."',
          "Share your signs with someone you trust.",
        ],
      },
      { kind: "h", text: "Bring it to God" },
      {
        kind: "p",
        text: "Scripture invites us to cast our cares on the Lord, who will sustain us (Psalm 55:22). Jesus invites the weary and burdened to come to him for rest (Matthew 11:28). The Lord is close to the brokenhearted (Psalm 34:18). Naming your stress is the first step to bringing it to him.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Believing you must do it all alone.",
          'Hiding your stress "for the children\'s sake."',
          "Blaming yourself, or your children, for how you feel.",
          "Comparing yourself with two-parent households.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what are my first three signs of stress, and does anyone know them?",
      },
      {
        kind: "quote",
        text: "If you chose \"Nobody right now\", you are not alone in that feeling. Lesson 6 will help you build your support.",
      },
    ],
    safetyNote:
      "This skill is about everyday coping, not treatment. The practical skills here take only a few minutes a day. If stress feels too heavy, please talk to a doctor, counsellor or trusted leader. If you are afraid of anyone in your home, or of a former partner, please use the Need help? link on any screen.",
  },
  sourceIds: ["S1", "S2", "S3", "S5", "A1", "A2", "A3", "A4", "SC4", "AN1", "SC14", "AN2", "SC1"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        { id: "body_signs", text: "Signs in my body", kind: "choice", listId: "bodySigns", max: 3, skippable: true },
        { id: "mind_signs", text: "Signs in my mind", kind: "choice", listId: "mindSigns", max: 3, skippable: true },
        {
          id: "behavior_signs",
          text: "Signs in how I behave",
          kind: "choice",
          listId: "behaviorSigns",
          max: 3,
          skippable: true,
        },
        {
          id: "stress_level",
          text: "How stressed have I felt in the past month?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "what_helps",
          text: "What helps me most when I am stressed?",
          kind: "choice",
          listId: "whatHelps",
          max: 3,
          skippable: true,
        },
        {
          id: "who_lean_on",
          text: "Who do I lean on right now?",
          kind: "choice",
          listId: "leanOn",
          max: 3,
          skippable: true,
        },
      ],
    },
    {
      id: "checkin_agree",
      kind: "agreement",
      title: "My check-in words",
      fields: [
        {
          id: "checkin",
          label: "Words I would like a trusted person to use with me",
          listId: "checkInWords",
          max: 2,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Tell one trusted person",
    instruction:
      "Talk for 10 minutes with one trusted person. Share your top three signs and what helps, and ask them to use your check-in words.",
    countOptions: LISTS.taskWent,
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
        id: "shared_signs",
        text: "Did I share my signs with someone I trust?",
        kind: "choice",
        listId: "shareStatus",
        max: 1,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["checkin_agree"] },
  cardSections: [
    {
      stepId: "choices",
      title: "My signs and what helps",
      questions: ["body_signs", "mind_signs", "behavior_signs", "what_helps", "who_lean_on"],
    },
    { stepId: "checkin_agree", title: "My check-in words" },
  ],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_2: CommLesson = {
  id: "anchor-str-2",
  order: 2,
  month: 4,
  title: "My Stress Sources",
  status: "published",
  reading: {
    title: "Where is it coming from?",
    blocks: [
      {
        kind: "p",
        text: "Last month you learned to notice the signs of stress. This month you will look at where it comes from. If you know what is causing your stress, it becomes easier to find ways to manage it.",
      },
      { kind: "h", text: "Common sources for single parents" },
      {
        kind: "bullets",
        items: [
          "Money: one income, rising costs, irregular pay, or support from a former partner that arrives late or not at all.",
          "Time and work: one adult covering work, school runs, meals and bedtime. Research comparing single and partnered mothers found higher financial hardship and work-family conflict among single mothers.",
          "Childcare: who looks after the children when you work, or when you are ill.",
          "Being the only decision-maker: every choice lands on you.",
          "Your children's needs: school, health, behavior, big feelings.",
          "A co-parent or former partner: having the other parent in the picture can bring benefits, and it can also add a layer of stress.",
          "Loneliness and judgment: single parents can feel stigma, and often feel isolated.",
          "Unexpected events: research on single parents and money found that these pressures do not fade with time, and get worse when something unexpected happens.",
        ],
      },
      {
        kind: "p",
        text: "Stress tends to build when we feel we do not have the resources to handle what we face. So the goal is not to remove all stress. It is to understand it, and to decide what to do about each part.",
      },
      { kind: "h", text: "Sort each source into one of three groups" },
      {
        kind: "bullets",
        items: [
          "I can change it. Example: an overloaded schedule. Look at your commitments, decide what matters most, and let go of what is not essential.",
          "I can cope with it. Example: a long commute or a child's health condition. You cannot remove it, so you work on how you respond.",
          "I can share it. Example: school pick-ups, childcare, or a worry you have been carrying alone. This does not mean giving up your role. It means that someone else carries part of the load.",
        ],
      },
      {
        kind: "p",
        text: "Talking to someone can help you find a solution, even when it feels hard to explain how you feel.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: 'Thabo is a single father of a seven-year-old. His sources: irregular income, long shifts, school pick-ups, and loneliness. He sorts them. "Irregular income" he can partly change by asking about regular hours. "Long shifts" he must cope with. "School pick-ups" he can share. He chooses to ask a neighbour to cover Tuesdays and Thursdays.',
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Treating all stress as one big lump.",
          "Spending energy on what cannot be changed.",
          "Refusing help out of pride, or assuming nobody would help.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which stress am I carrying alone that someone could help carry?",
      },
    ],
  },
  sourceIds: ["S2", "S3", "S5", "A1", "A2", "A5", "SC3", "SC10"],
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
      title: "Sort my sources",
      instructions: "Put each stress you named into one of the three groups.",
      sourceStepId: "choices",
      sourceQuestionId: "sources",
      maxItems: 3,
      groups: LISTS.sourceGroups,
    },
    {
      id: "share",
      kind: "agreement",
      title: "What I share first, and my first step",
      fields: [
        { id: "share_first", label: "The one stress I will share first", listId: "stressSources", max: 1 },
        { id: "first_step", label: "My first small step", listId: "firstSteps", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Take the step",
    instruction: "Take your first small step this month. Tell someone what you asked for.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "step_taken",
        text: "Did I take my first step?",
        kind: "choice",
        listId: "stepTaken",
        max: 1,
        skippable: true,
      },
      {
        id: "stress_rating",
        text: "How much did my chosen stress weigh on me this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], sorts: ["sort"], agreements: ["share"] },
  cardSections: [
    { stepId: "sort", title: "My sources by group" },
    { stepId: "share", title: "The one I share first" },
  ],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_3: CommLesson = {
  id: "anchor-str-3",
  order: 3,
  month: 5,
  title: "Calming the Body",
  status: "published",
  reading: {
    title: "When your body is the first to feel it",
    blocks: [
      {
        kind: "p",
        text: "Much of the stress response happens in the body: a faster heartbeat, tense muscles, shallow breathing. So one of the quickest ways to feel calmer is to calm the body first. You do not need much time. A few minutes a day is enough to practise these skills.",
      },
      { kind: "h", text: "Tool 1: Slow breathing" },
      {
        kind: "p",
        text: "It is a calming technique that takes only a few minutes and can be done anywhere. Breathe in gently through your nose and out through your mouth. Some people find it helpful to count steadily from 1 to 5 on the way in. You may not reach 5 at first, and that is fine. It works best when it is part of your daily routine, and it is easiest to learn when you start while you are calm.",
      },
      { kind: "h", text: "Tool 2: Grounding" },
      {
        kind: "p",
        text: "Grounding means bringing your attention to the present, to your surroundings and what you are doing, instead of getting caught in worries. A simple way: notice 3 things you can see, 3 things you can hear and 3 things you can touch.",
      },
      { kind: "h", text: "Tool 3: Movement" },
      {
        kind: "p",
        text: "A short walk is a small step that can make a big difference. Exercise raises your body's natural mood boosters, and relaxation exercises can reduce stress too.",
      },
      { kind: "h", text: "My 5-minute reset" },
      {
        kind: "numbered",
        items: [
          "2 minutes: slow breathing.",
          "1 minute: grounding (see, hear, touch).",
          "2 minutes: gentle movement, such as stretching or a short walk.",
        ],
      },
      { kind: "p", text: "If it is meaningful to you, add a moment of quiet prayer or stillness." },
      { kind: "h", text: "The 2-minute emergency reset" },
      {
        kind: "p",
        text: "For the moment you feel yourself about to snap: pause. Take five slow breaths. Name three things you can see. Then speak. Many parents find that those two minutes change the whole evening.",
      },
      { kind: "h", text: "Finding the time" },
      {
        kind: "p",
        text: "Try attaching your reset to something you already do: in the car before you walk through the door, after the children are asleep, or while the kettle boils. Children can join if they like. Keep it playful. There is no pressure for them to do it perfectly.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato does her reset in the car before she goes in, because the moment she walks through the door, the children need her at once. Two minutes of breathing and three things she can see make her calmer when she opens the door.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Waiting until you are overwhelmed before you try a tool for the first time.",
          "Expecting instant results instead of practising a little each day.",
          "Forcing the breath instead of letting it flow gently.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: when in my day could I find two minutes just for me?",
      },
    ],
    safetyNote:
      "If you have breathing problems or another medical condition, talk to a doctor before trying breathing exercises. If an exercise makes you dizzy or uncomfortable, stop. You can always try another tool.",
  },
  sourceIds: ["S1", "S11", "S12", "S13", "S4", "S5", "A2", "SC5", "SC6"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "breathe",
      kind: "breathing",
      title: "Slow breathing (2 minutes)",
      minutes: 2,
      mode: "breathe",
      prompt:
        "Breathe in gently through your nose, and out through your mouth. Count steadily to 5 on the way in.",
      safetyText:
        "If you have breathing problems or another medical condition, talk to a doctor first. If you feel dizzy or uncomfortable, stop and rest. You can stop at any time.",
    },
    {
      id: "ground",
      kind: "breathing",
      title: "Grounding (1 minute)",
      minutes: 1,
      mode: "grounding",
      prompt: "Notice 3 things you can see, 3 things you can hear and 3 things you can touch.",
      safetyText: "Stay sitting or standing where you are safe. You can stop at any time.",
    },
    {
      id: "calm",
      kind: "privateChoice",
      title: "How calm do I feel?",
      questions: [
        {
          id: "calm_before",
          text: "Before the practice, how calm was I?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "calm_after",
          text: "After the practice, how calm am I now?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
      ],
    },
    {
      id: "reset_agree",
      kind: "agreement",
      title: "My reset",
      fields: [
        { id: "reset_parts", label: "My 5-minute reset: the parts I like", listId: "resetParts", max: 3 },
        { id: "reset_when", label: "When I will do it", listId: "resetWhen", max: 2 },
        { id: "emergency_cue", label: "My 2-minute emergency reset: my cue", listId: "resetCues", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    {
      id: "challenge",
      kind: "dailyChallenge",
      title: "7-Day Reset Challenge",
      instruction:
        "Do your 5-minute reset on as many of the next 7 days as you can. Tap Done today each time. One reminder a day.",
      days: 7,
    },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use it for real",
    instruction:
      "Do your reset in the place you chose, and use your 2-minute emergency reset once before you speak.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      { id: "reset_days", text: "How many days did I do my reset?", kind: "auto", skippable: true },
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
  completion: { exercises: ["breathe", "ground"], choiceSteps: ["calm"], agreements: ["reset_agree"] },
  cardSections: [{ stepId: "reset_agree", title: "My reset and my emergency reset" }],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_4: CommLesson = {
  id: "anchor-str-4",
  order: 4,
  month: 6,
  title: "Healthy Thinking and Parent Guilt",
  status: "published",
  reading: {
    title: "What you think changes what you feel",
    blocks: [
      {
        kind: "p",
        text: "What we think about a situation affects how we feel and what we do. When we are stressed, our thoughts get louder and less fair. Everyone has worrying thoughts. It is a normal part of having a human mind. The skill is to notice them and not simply believe them.",
      },
      { kind: "h", text: "Common unhelpful thinking habits" },
      {
        kind: "bullets",
        items: [
          'Catastrophising: jumping straight to the worst outcome. "If I miss this meeting, I will lose my job."',
          'Mind reading: assuming you know what someone else is thinking. "The other parents think I cannot cope."',
          "Fortune telling: predicting that something bad will happen.",
          'All-or-nothing thinking: seeing things as completely good or completely bad. "I snapped tonight, so I am a terrible parent."',
          'Shoulds and musts: strict rules for yourself. "A good parent never gets tired."',
        ],
      },
      {
        kind: "p",
        text: "These thoughts can feel convincing, but they are habits, and habits can change with practice. Trying to push a thought away usually makes it stronger. What helps is gently noticing it, questioning how accurate it is, and practising a more balanced thought.",
      },
      { kind: "h", text: "A way to step back" },
      {
        kind: "p",
        text: 'Try saying, "I am having the thought that..." in front of the thought. It creates a little distance. Then ask:',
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
        kind: "quote",
        text: 'A balanced thought is not forced positivity. It is a fairer, more accurate thought: "I am tired and I snapped. I can say sorry and try again tomorrow."',
      },
      { kind: "h", text: "Parent guilt" },
      {
        kind: "p",
        text: "At some point, every parent feels guilty: about time, about work, about money, about screens, about whether they are doing enough. Parental guilt is a normal part of raising children, and it affects fathers as well as mothers. For single parents it can be heavier, because you cannot hand part of the job to someone else, and the standard you compare yourself with may belong to a two-parent household.",
      },
      {
        kind: "p",
        text: "Guilt can sometimes be useful, because it points to something you value. So ask: is this guilt pointing to a value I want to live by, or to an unrealistic standard?",
      },
      {
        kind: "bullets",
        items: [
          'If it points to a value (for example, "I want to be present at bedtime"), choose one small change.',
          'If it points to an unrealistic standard (for example, "I must never be tired"), let it go, or reshape what "a good parent" means to you.',
        ],
      },
      {
        kind: "p",
        text: "Experts describe a good-enough parent: one who is doing the best they can, who gets things wrong sometimes, and who repairs and keeps trying. Comparison makes it worse. You see other families doing so much, and you do not see what happens behind the scenes. Support from other people is one of the most helpful buffers against stress and guilt.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: 'Lerato missed her daughter\'s school concert because of a late shift, and she feels like a failure. She asks, "Is this a value or an unrealistic standard?" Her value: "My children know I care." Her small change: she films the next event on a friend\'s phone and watches it with her daughter that evening, and she says sorry for missing it. Her balanced thought: "I could not be there, and I can still show her she matters."',
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Trying to stop having the thought.",
          "Replacing a worried thought with a false, over-positive one.",
          'Using "I feel guilty" as proof that you did something wrong.',
        ],
      },
      {
        kind: "p",
        text: "A reminder: these are everyday skills, not treatment. If distressing thoughts stay with you and are hard to cope with, please talk to a doctor or counsellor.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is the guilt I carry most, and is it a value or a standard?",
      },
    ],
  },
  sourceIds: ["S1", "S14", "S15", "S16", "A6", "A7", "A8", "A9", "SC7", "SC8", "AN4"],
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
        {
          id: "guilt_triggers",
          text: "My guilt triggers",
          kind: "choice",
          listId: "guiltTriggers",
          max: 3,
          skippable: true,
        },
        {
          id: "guilt_kind",
          text: "My biggest guilt is pointing to...",
          kind: "choice",
          listId: "guiltKind",
          max: 1,
          skippable: true,
        },
        {
          id: "guilt_response",
          text: "So my one small change is... (or let it go)",
          kind: "choice",
          listId: "guiltResponses",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "balance",
      kind: "thoughtBalancer",
      title: "Balance a thought",
      instructions:
        "For each day, choose the stressful thought, the thinking habit it shows, a question to ask yourself, and a more balanced thought.",
      scenarios: [
        {
          id: "event",
          label: "I missed my child's school event because of work",
          thoughtListId: "eventThoughts",
          balancedListId: "eventBalanced",
          habitListId: "thinkingHabits",
          questionListId: "balanceQuestions",
        },
        {
          id: "snap",
          label: "I snapped at my children after a long day",
          thoughtListId: "snapThoughts",
          balancedListId: "snapBalanced",
          habitListId: "thinkingHabits",
          questionListId: "balanceQuestions",
        },
      ],
    },
    {
      id: "thinking",
      kind: "agreement",
      title: "What I keep with me",
      fields: [
        { id: "habit_watch", label: "My thinking habit to watch", listId: "thinkingHabits", max: 1 },
        { id: "balanced_thought", label: "My balanced thought", listId: "myBalanced", max: 1 },
        { id: "good_enough", label: "My good-enough standard", listId: "goodEnough", max: 3 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Catch one guilt thought",
    instruction:
      'Notice one guilt thought this month. Say "I am having the thought that...", find a balanced thought, and tell a trusted person about it once.',
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "caught_thoughts",
        text: "How many times did I catch an unhelpful thought and balance it?",
        kind: "choice",
        listId: "catchCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "guilt_rating",
        text: "How much did guilt weigh on me this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { balancers: ["balance"], agreements: ["thinking"] },
  cardSections: [{ stepId: "thinking", title: "My thinking habit, balanced thought and standard" }],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_5: CommLesson = {
  id: "anchor-str-5",
  order: 5,
  month: 7,
  title: "Mid-Season Check",
  status: "published",
  reading: {
    title: "You are about halfway",
    blocks: [
      {
        kind: "p",
        text: "This is a good time to look at what is helping and what is not. Small, regular practice is what works, and a few minutes a day is enough for the skills you have learned. Reducing your stress also does more than help you feel better today. It may protect your health over the long term.",
      },
      { kind: "h", text: "So far you have learned" },
      {
        kind: "bullets",
        items: [
          "Understanding stress: your signs and what helps.",
          "My stress sources: what you can change, cope with, or share.",
          "Calming the body: breathing, grounding, movement.",
          "Healthy thinking and parent guilt: balancing thoughts and shaping a good-enough standard.",
        ],
      },
      {
        kind: "p",
        text: "Progress in coping is rarely a straight line. Some months go better than others, and that is normal. Today you will look at how things have moved, choose the tool that helps most, name the one that is hardest, and agree one change for the second half of the season. One change you actually make is worth more than five you only plan.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Thabo sees that his stress rating dropped in May after he started his reset, but rose in June when his shifts changed. He chooses one change: to use his 2-minute emergency reset before every pick-up.",
      },
    ],
  },
  sourceIds: ["S1", "S5", "A2", "SC9", "AN3"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "How my season has moved",
      summaryLessons: ["anchor-str-1", "anchor-str-2", "anchor-str-3", "anchor-str-4"],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "best_tool",
          text: "Which tool helps me most?",
          kind: "choice",
          listId: "midTools",
          max: 1,
          skippable: true,
        },
        {
          id: "hardest_tool",
          text: "Which is hardest for me?",
          kind: "choice",
          listId: "midTools",
          max: 1,
          skippable: true,
        },
        {
          id: "help_most",
          text: "What would help most?",
          kind: "choice",
          listId: "helpWould",
          max: 2,
          skippable: true,
        },
      ],
    },
    {
      id: "change",
      kind: "agreement",
      title: "My one change",
      fields: [
        { id: "one_change", label: "One change for the second half of the season", listId: "oneChanges", max: 1 },
        { id: "celebration", label: "My small celebration", listId: "celebrations", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Start today",
    instruction: "Put your one change into practice starting today. We will look at it again at the End-of-Season Check.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "practised",
        text: "Did I practise my one change?",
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
  summary: ANCHOR_STRESS_MID_SEASON_SUMMARY,
  cardSections: [{ stepId: "change", title: "My one change and my celebration" }],
  outputs: [ANCHOR_STRESS_MID_SEASON_SUMMARY, ANCHOR_STRESS_CARD],
};

const LESSON_6: CommLesson = {
  id: "anchor-str-6",
  order: 6,
  month: 8,
  title: "Building My Support",
  status: "published",
  reading: {
    title: "You were never meant to do it alone",
    blocks: [
      {
        kind: "p",
        text: "Single parents often say that the hardest part is not the work. It is the loneliness, and having no backup. This month is about building your support, one small step at a time.",
      },
      { kind: "h", text: "What the research says" },
      {
        kind: "p",
        text: "Single parent families often face lower income, more stress, more depression and fewer social ties. But support makes a difference: parents who feel supported show less psychological distress. One parent health library reports that studies show spending even 90 minutes a week with a group of other single parents can improve your quality of life. Peer support groups give a sense of understanding and belonging, and can reduce loneliness and isolation.",
      },
      { kind: "h", text: "Three kinds of support" },
      {
        kind: "bullets",
        items: [
          "Practical help: a lift, childcare, a meal, help with an errand.",
          "Emotional support: someone who listens and cares, and who boosts your confidence.",
          "Information and advice: help with decisions about school, health, work or money.",
        ],
      },
      {
        kind: "p",
        text: "Most parents, single or not, need all three. It is fine to have a few close people or a large circle, as long as you feel you are getting the support you need.",
      },
      { kind: "h", text: "Map your support" },
      {
        kind: "p",
        text: "Think of the people around you: family, friends, neighbours, other parents, people at church or in the community, colleagues, teachers, and your club. For each, ask: what kind of support could they give? Then look for gaps. Is there no one for practical help on weeknights? No one to talk to on Sunday evenings?",
      },
      { kind: "h", text: "How to ask well" },
      {
        kind: "bullets",
        items: [
          'Be specific. "Could you collect Sipho from school on Thursdays?" is easier to say yes to than "I need help."',
          "Make it small and clear. One task, one time.",
          'Offer something back where you can: a meal, a school run, a listening ear. Many single parents build a small "village" by swapping.',
          "Say thank you.",
        ],
      },
      { kind: "h", text: "Where to look" },
      {
        kind: "bullets",
        items: [
          "Single-parent and peer groups. Try a group once or twice, and see if it is a good match. Ask whether childcare is offered.",
          "Places of worship, community centers and schools. Single parents, more than partnered parents, often rely on community support, and these places often run programs or know where help is.",
          "Your Anchor Club community.",
        ],
      },
      {
        kind: "quote",
        text: "A warning: in a hard season, it can be tempting to accept help from anyone. Choose people who respect you and your children.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Zanele maps her support and sees that she has plenty of emotional support but no practical help on weekday afternoons. She asks a neighbour to walk her son home on Tuesdays and Thursdays, and offers to cook a meal for the neighbour's family on Sundays. Within a month, she has two hours back every week.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Waiting for people to offer.",
          "Asking in vague terms.",
          "Feeling you must repay every favor straight away.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is one specific thing I could ask for this week?",
      },
    ],
  },
  sourceIds: ["A10", "A11", "A12", "A2", "A3", "A4", "SC10", "SC1", "AN2"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Who is around me?",
      questions: [
        {
          id: "roles",
          text: "The kinds of people in my life right now",
          kind: "choice",
          listId: "supportRoles",
          max: 6,
          skippable: true,
        },
      ],
    },
    {
      id: "sort",
      kind: "sort",
      title: "My Support Map",
      instructions: "Sort each kind of person into the support they could give. The app will show where the gaps are.",
      sourceStepId: "choices",
      sourceQuestionId: "roles",
      maxItems: 6,
      groups: LISTS.supportKinds,
    },
    {
      id: "ask_agree",
      kind: "agreement",
      title: "My gap and my ask",
      fields: [
        { id: "gap", label: "One gap I will fill this season", listId: "supportGaps", max: 1 },
        { id: "ask", label: "One specific ask", listId: "asks", max: 1 },
      ],
    },
    {
      id: "circle_agree",
      kind: "agreement",
      title: "My group and my check-ins",
      fields: [
        { id: "group", label: "One group I will try", listId: "groups", max: 1 },
        { id: "partner_count", label: "Support partners who check on me monthly (optional)", listId: "partnerCount", max: 1 },
        { id: "partner_who", label: "Who that could be", listId: "partnerRoles", max: 2 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Ask, and try the group",
    instruction:
      "Make your ask this month. Try your chosen group once, and decide whether it fits. Choose people who respect you and your children.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "asked_help",
        text: "Did I ask for help this month?",
        kind: "choice",
        listId: "askCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "supported_rating",
        text: "How supported did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { sorts: ["sort"], agreements: ["ask_agree"] },
  cardSections: [
    { stepId: "sort", title: "My Support Map" },
    { stepId: "ask_agree", title: "My gap and my ask" },
    { stepId: "circle_agree", title: "My group and my check-ins" },
  ],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_7: CommLesson = {
  id: "anchor-str-7",
  order: 7,
  month: 9,
  title: "Rest, Boundaries and Time for Me",
  status: "published",
  reading: {
    title: "Rest is not selfish",
    blocks: [
      {
        kind: "p",
        text: "Rest is not a reward for finishing everything. For a parent who is the only adult in the house, it is maintenance. Researchers who study parental burnout describe it as the result of a long-lasting imbalance, in which the demands on a parent outweigh their resources. The resources that protect parents include self-compassion, time for leisure, support from others and positive co-parenting where possible. In other words, rest and support are not extras. They are part of what keeps you well enough to parent.",
      },
      { kind: "h", text: "Look at your commitments" },
      {
        kind: "p",
        text: "One simple way to lower stress is to list all your commitments, rate your priorities, and let go of tasks that are not essential. Time-management habits and setting aside time for yourself also help. Parents often find that allowing themselves time alone to relax makes them better able to manage their stress and energy.",
      },
      { kind: "h", text: "Protect three kinds of rest" },
      {
        kind: "bullets",
        items: [
          "Body rest: enough sleep, regular meals and some movement. Regular exercise can improve mood and help sleep.",
          "Mind rest: moments without screens or problems to solve. Even a short quiet time helps.",
          "Heart rest: time with people and things that fill you up: friends, a hobby, worship, prayer.",
        ],
      },
      {
        kind: "p",
        text: "Rest in small pockets. You may not have a free afternoon, so look for small pockets: ten minutes after the children are in bed, a quiet cup of tea before they wake, a short walk. A weekly block, even an hour, that is yours, is worth fighting for.",
      },
      { kind: "h", text: "Saying no kindly" },
      {
        kind: "p",
        text: 'Boundaries protect your children and your health. You can say, "I would love to, but I cannot take that on right now," and mean it. Ask for flexibility at work where you can. Decide your limits before you are asked.',
      },
      { kind: "h", text: "Watch how you cope" },
      {
        kind: "p",
        text: "When people are stressed, some turn to habits that bring more problems. Try not to use alcohol, cigarettes, gambling or drugs to deal with stress. Choose coping that leaves you better off the next day.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: 'Nomvula realises that every evening is full: work, homework, cooking, church tasks. She decides to protect Wednesday from 8pm as her own, and to step back from one committee for a season. She says, "I need to take a break from the committee this term." Nobody objects, and she feels the difference within weeks.',
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Treating rest as laziness.",
          "Saying yes first and regretting it later.",
          'Planning rest only "when things calm down."',
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is the one thing I could say no to this season, and what rest would I protect instead?",
      },
    ],
  },
  sourceIds: ["S5", "S2", "S3", "S17", "A2", "A13", "SC12", "SC13"],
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
      ],
    },
    {
      id: "rest_agree",
      kind: "agreement",
      title: "My Rest Plan",
      fields: [
        { id: "weekly_block", label: "My weekly rest block", listId: "restSlots", max: 1 },
        { id: "daily_pocket", label: "My daily pocket", listId: "dailyPockets", max: 1 },
        { id: "bedtime", label: "My bedtime target", listId: "bedtimes", max: 1 },
      ],
    },
    {
      id: "boundary_agree",
      kind: "agreement",
      title: "My boundaries",
      fields: [
        { id: "reduce_item", label: "One commitment to reduce or share", listId: "drains", max: 1 },
        { id: "reduce_how", label: "What I will do with it", listId: "reduceHow", max: 1 },
        { id: "no_sentence", label: 'My "no" sentence', listId: "noSentences", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Protect the block",
    instruction:
      "Protect your weekly rest block for 3 of the next 4 weeks, and use your daily pocket as often as you can.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "rest_weeks",
        text: "How many weeks did I protect my rest block?",
        kind: "choice",
        listId: "restWeeks",
        max: 1,
        skippable: true,
      },
      {
        id: "rested_rating",
        text: "How rested did I feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { agreements: ["rest_agree", "boundary_agree"] },
  cardSections: [
    { stepId: "rest_agree", title: "My Rest Plan" },
    { stepId: "boundary_agree", title: "My boundaries" },
  ],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_8: CommLesson = {
  id: "anchor-str-8",
  order: 8,
  month: 10,
  title: "When It Is More Than Stress",
  status: "published",
  reading: {
    title: "Most stress passes, but sometimes it grows",
    blocks: [
      {
        kind: "p",
        text: "Most stress eases when you use the tools you have learned. But sometimes stress grows into something heavier. Knowing the difference, and asking for help early, is a sign of strength and of love for your children.",
      },
      { kind: "h", text: "Parental burnout" },
      {
        kind: "p",
        text: "Researchers have described a pattern called parental burnout. It comes from enduring, chronic stress in the parenting role, and it has three main signs:",
      },
      {
        kind: "bullets",
        items: [
          "Overwhelming exhaustion in your role as a parent.",
          "Emotional distancing from your children: you do what is needed, but feel less connected.",
          'Losing fulfilment: you feel fed up with parenting, and may no longer enjoy being with your children. Some parents say, "I love my children, but I cannot stand this anymore."',
        ],
      },
      {
        kind: "p",
        text: "Parental burnout builds when the demands on a parent outweigh their resources for a long time. Studies find that single parents have higher levels of parental burnout on average, and that the risk grows when several pressures combine. It is not a character flaw. It is what happens when the load is too heavy for too long, with too little support. Exhausted parents can become short-tempered or distant, and then feel shame, which makes it worse. Reaching out early breaks that cycle.",
      },
      { kind: "h", text: "Low mood and anxiety" },
      {
        kind: "p",
        text: "A low mood often improves after a few days or weeks. A low mood that lasts two weeks or more could be a sign of depression. Other signs can include not enjoying things you used to enjoy, feeling hopeless, and not being able to concentrate. Anxiety, such as worry, dread or fear that is hard to control, can also grow beyond everyday stress. You cannot tell exactly what is happening by yourself. A doctor or counsellor can help.",
      },
      { kind: "h", text: "It is time to get help if" },
      {
        kind: "bullets",
        items: [
          "you are struggling to cope with stress, low mood or anxiety,",
          "the things you are trying yourself are not helping, or",
          "it is affecting your daily life or your children.",
        ],
      },
      {
        kind: "quote",
        text: "If you ever fear you might harm yourself, or lose control and hurt your child, please get help right now. Tell someone you trust, and contact emergency services or a crisis line. A mental health emergency should be taken as seriously as a physical emergency. Asking for help is a sign of love, not failure.",
      },
      { kind: "h", text: "A Plan for My Children" },
      {
        kind: "p",
        text: "Having a plan means that if you were suddenly ill, in hospital or in crisis, your children would be safe and cared for. It also lets you rest a little easier, because you know what would happen. A good plan includes:",
      },
      {
        kind: "numbered",
        items: [
          "Your children's essential information: names, ages, school, doctor or clinic, allergies, medication, and any conditions.",
          "Who would care for them: a first choice and a backup.",
          "Emergency contacts, and the people who should be called.",
          "The usual routine: school times, pick-ups, activities, bedtimes.",
          "Where important papers are kept: birth certificates, clinic cards, ID copies.",
          "Telling the people on the plan. A plan only works if your caregivers know they are on it and what they need to do.",
        ],
      },
      {
        kind: "p",
        text: "Fill the details in on a private note that stays on your device, or print them. The app only keeps which parts you have completed and the caregiver roles you chose.",
      },
      {
        kind: "quote",
        text: "A note on legal matters: who may care for your children, and who may consent to their medical care, depends on the law in your country. Speak to a legal adviser or your local legal aid office about what you need. This lesson is not legal advice.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Nomvula has been exhausted and distant for weeks. She notices she no longer enjoys her children the way she did, and that frightens her. She tells her club leader, who helps her book a visit to the clinic. At the same time, she completes her Plan for My Children and shares it with her sister and a neighbour. The plan gives her peace of mind, and the clinic visit gives her real support.",
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Waiting until it is a crisis.",
          "Hiding it to protect your image or your children.",
          "Believing that prayer and professional help cannot go together. They can.",
        ],
      },
      {
        kind: "p",
        text: "This skill teaches everyday coping, not treatment. If you are worried about yourself, please speak to a doctor, counsellor or trusted leader.",
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if I were struggling, would I know who to tell, and if I were suddenly unwell, who would care for my children?",
      },
    ],
    safetyNote:
      "This lesson never diagnoses and never scores. If you are thinking about harming yourself, or you are afraid for your children, use the Need help? link on any screen and get help right now.",
  },
  sourceIds: ["A14", "A13", "A15", "S17", "S18", "S2", "S9", "A16", "A17", "SC14", "SC15"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "reflect",
      kind: "reflection",
      title: "A private check-in",
      intro:
        "This is only for you. Nothing here is saved, scored or shared. Tick anything you have noticed for two weeks or more.",
      items: [
        "I feel exhausted by parenting all the time",
        "I feel distant from my children",
        "I no longer enjoy being with them",
        "I feel low or hopeless",
        "I worry constantly and cannot stop",
        "I have trouble sleeping",
        "I feel cut off from people",
        "I am thinking about harming myself",
      ],
      urgentItem: "I am thinking about harming myself",
      supportText:
        "If several of these have lasted two weeks or more, or you are struggling to cope, please talk to a doctor, counsellor or trusted leader.",
    },
    {
      id: "support_plan",
      kind: "agreement",
      title: "My Support Plan",
      fields: [
        { id: "who_help", label: "Who I would go to for help", listId: "supportWho", max: 3 },
        { id: "tell_phrase", label: "How I will tell someone I am struggling", listId: "tellPhrases", max: 1 },
      ],
    },
    {
      id: "children_plan",
      kind: "agreement",
      title: "My Plan for My Children",
      fields: [
        { id: "care_first", label: "First-choice caregiver", listId: "caregivers", max: 1 },
        { id: "care_backup", label: "Backup caregiver", listId: "caregivers", max: 1 },
        { id: "parts_done", label: "Parts of my plan that are done", listId: "planParts", max: 6 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Put the plan in place",
    instruction:
      "Complete your Plan for My Children and tell the people on it. Save one support contact (a clinic, counsellor or leader) in your phone, and have a 10-minute conversation with someone you trust about how you are really doing.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "plan_status",
        text: "How complete is my Plan for My Children?",
        kind: "choice",
        listId: "planStatus",
        max: 1,
        skippable: true,
      },
      {
        id: "comfort_rating",
        text: "How comfortable would I feel telling someone I was struggling?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { agreements: ["support_plan", "children_plan"] },
  cardSections: [{ stepId: "support_plan", title: "My Support Plan" }],
  outputs: [ANCHOR_STRESS_CARD],
};

const LESSON_9: CommLesson = {
  id: "anchor-str-9",
  order: 9,
  month: 11,
  title: "End-of-Season Check",
  status: "published",
  reading: {
    title: "Look back, celebrate, look ahead",
    blocks: [
      {
        kind: "p",
        text: "You have come to the end of the season. Look back at what you have learned about stress: how it shows up, where it comes from, how to calm the body and the mind, how to ease guilt, how to build support, how to rest, and when to ask for help.",
      },
      {
        kind: "p",
        text: "Celebrate how far you have come. A few minutes a day, practised over months, makes a real difference. Reducing your stress helps you feel better now, and may protect your health in the long run.",
      },
      { kind: "h", text: "The summer break and school holidays" },
      {
        kind: "p",
        text: "The program pauses over the summer, but stress does not take a break. For a single parent, the school holidays can add pressure: the children are home, childcare is harder, and money may be tighter. So plan ahead:",
      },
      {
        kind: "bullets",
        items: [
          "Arrange childcare early, and share it with other parents where you can.",
          "Keep your reset and your weekly rest block, even in a looser routine.",
          "Keep one or two support contacts you can call.",
          "Choose one small habit to keep through the holidays.",
        ],
      },
      { kind: "p", text: "Then start the next season with a fresh review." },
      { kind: "h", text: "Three questions for today" },
      {
        kind: "numbered",
        items: [
          "How did I do? How have my stress and calm ratings changed since March?",
          "What helped most? And what is still hard?",
          "What is my first step for next season?",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Thabo sees that his stress rating dropped from 5 to 3 over the season. What helped most: his reset and his Tuesday and Thursday pick-up swap. What is still hard: loneliness. His first step for next season: to join a single-fathers' group. His summer habit: a ten-minute walk after the children are asleep.",
      },
    ],
  },
  sourceIds: ["S1", "S5", "A2", "SC16", "SC17"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "My whole season",
      summaryLessons: ["anchor-str-5"],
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
          id: "helped_most",
          text: "The tool that helped me most",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "still_practise",
          text: "The tool I still need to practise",
          kind: "choice",
          listId: "seasonTools",
          max: 1,
          skippable: true,
        },
        {
          id: "grateful",
          text: "One thing I am grateful for this season",
          kind: "choice",
          listId: "gratefulFor",
          max: 1,
          skippable: true,
        },
        {
          id: "thank_you",
          text: "My thank-you message to send",
          kind: "choice",
          listId: "thankYouMessages",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "review",
      kind: "review",
      title: "Review My Stress Card",
      instructions: "Flag up to 2 items on your card as still true or change, then update them.",
    },
    {
      id: "next",
      kind: "agreement",
      title: "My next season and my summer",
      fields: [
        { id: "next_step", label: "My first step for next season", listId: "nextSteps", max: 1 },
        { id: "summer_habit", label: "One habit I will keep through the holidays", listId: "summerHabits", max: 1 },
        { id: "summer_contact", label: "One support contact I will rely on", listId: "summerContacts", max: 1 },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Keep it going",
    instruction:
      "Keep your summer habit, send your thank-you message, and in March start the next season with a Welcome Back review.",
    countOptions: LISTS.taskWent,
  },
  monthlyCheck: {
    questions: [
      {
        id: "handle_change",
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
  summary: ANCHOR_STRESS_SEASON_SUMMARY,
  cardSections: [{ stepId: "next", title: "My next step and my summer plan" }],
  outputs: [ANCHOR_STRESS_SEASON_SUMMARY, ANCHOR_STRESS_CARD],
};

/* ------------------------------------------------------------------ */
/* Config                                                             */
/* ------------------------------------------------------------------ */

export const ANCHOR_STRESS_CONFIG: CommConfig = {
  skill: ANCHOR_STRESS_SKILL,
  planYear: 1,
  timerMinutes: 5,
  displayName: "Stress & Wellbeing",
  sensitive: true,
  lists: LISTS,
  help: {
    message:
      "If stress feels too heavy, or if you are thinking about harming yourself, please get help right away. Contact emergency services or a crisis line, or talk to a doctor, counsellor or trusted leader. If you are afraid of anyone in your home or of a former partner, please get help too.",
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
 * Private nudge after two high self-rated stress months. Only the member sees
 * it; it is never shared and never sent as a notification.
 */
export const ANCHOR_STRESS_NUDGE = {
  message:
    "Feeling very stressed for a while? It may help to talk to a doctor, counsellor or trusted leader.",
  minRating: 4,
  checks: [
    { lessonId: "anchor-str-1", stepId: "check", questionId: "stress_rating" },
    { lessonId: "anchor-str-5", stepId: "check", questionId: "stress_rating" },
    { lessonId: "anchor-str-9", stepId: "check", questionId: "stress_rating" },
  ],
};

/* ------------------------------------------------------------------ */
/* Seeding / reading                                                  */
/* ------------------------------------------------------------------ */

let ensured = false;

export async function ensureAnchorStressDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    await ensureSourceDefaults(db);
    await db
      .collection(ANCHOR_STRESS_NUDGE_COLLECTION)
      .createIndex({ coupleId: 1, userId: 1 }, { unique: true })
      .catch(() => undefined);
    const collection = db.collection(ANCHOR_STRESS_CONFIG_COLLECTION);
    const doc = (await collection.findOne({ _id: CONFIG_ID as any })) as any;
    if (!doc) {
      await collection.insertOne({
        _id: CONFIG_ID as any,
        ...ANCHOR_STRESS_CONFIG,
        sensitive: true,
        contentVersion: CONTENT_VERSION,
        createdAt: now(),
      });
    } else if (doc.contentVersion !== CONTENT_VERSION) {
      const storedById = new Map<string, any>((doc.lessons || []).map((lesson: any) => [lesson.id, lesson]));
      const lessons = ANCHOR_STRESS_CONFIG.lessons.map((defaults) => {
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
            lists: { ...ANCHOR_STRESS_CONFIG.lists, ...(doc.lists || {}) },
            help: { ...ANCHOR_STRESS_CONFIG.help, ...(doc.help || {}) },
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

export async function getAnchorStressConfig(db: Db): Promise<CommConfig> {
  try {
    const doc = await db.collection(ANCHOR_STRESS_CONFIG_COLLECTION).findOne({ _id: CONFIG_ID as any });
    if (doc) {
      const { _id, createdAt, contentVersion, ...rest } = doc as any;
      return {
        ...ANCHOR_STRESS_CONFIG,
        ...rest,
        sensitive: true,
        lists: { ...ANCHOR_STRESS_CONFIG.lists, ...(rest.lists || {}) },
        help: { ...ANCHOR_STRESS_CONFIG.help, ...(rest.help || {}) },
      };
    }
  } catch {
    // fall through to defaults
  }
  return ANCHOR_STRESS_CONFIG;
}

/* ------------------------------------------------------------------ */
/* Membership guard                                                   */
/* ------------------------------------------------------------------ */

export type AnchorStressUser = { db: Db; user: any };

/** Anchor members work alone, so this skill needs a membership, not a pair. */
export async function requireAnchorStressUser(
  request: NextRequest,
): Promise<AnchorStressUser | { response: Response }> {
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };
  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== "anchor") {
    return { response: errorJson("This skill is for active Anchor Club members.", 403) };
  }
  await ensureAnchorStressDefaults(db);
  return { db, user };
}

/**
 * The lesson engine is two-sided, so a solo member is their own pair: the state
 * row is keyed by their user id, they always sit on side A, and the engine
 * mirrors each answer onto side B (`solo` in the skill context). `spouseId` is
 * never notified, because Anchor sends no partner notifications at all.
 */
export async function resolveAnchorStressSelf(request: NextRequest) {
  const base = await requireAnchorStressUser(request);
  if ("response" in base) return null;
  const me = base.user._id.toString();
  return { db: base.db, user: base.user, me, iAmA: true, spouseId: me, coupleId: me };
}

/* ------------------------------------------------------------------ */
/* My Stress Card                                                     */
/* ------------------------------------------------------------------ */

export type AnchorStressCardDoc = {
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

/** The card counts as saved once the Lesson 1 check-in words exist. */
export function anchorStressCardAgreed(card: AnchorStressCardDoc | null): boolean {
  return Boolean(card?.shared?.checkin?.values?.length);
}

export async function syncAnchorStressCard(
  db: Db,
  memberId: string,
  season: string,
): Promise<AnchorStressCardDoc | null> {
  const existing = (await db
    .collection(SKILL_ARTIFACTS_COLLECTION)
    .findOne({ coupleId: memberId, artifactId: ANCHOR_STRESS_CARD })) as unknown as AnchorStressCardDoc | null;

  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const individual: Record<string, { A?: string[]; B?: string[] }> = {};
  const shared: Record<string, { values: string[]; lessonId: string; agreedAt: Date }> = {
    ...(existing?.shared || {}),
  };

  const config = await getAnchorStressConfig(db);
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

  const doc: AnchorStressCardDoc = {
    coupleId: memberId,
    skill: ANCHOR_STRESS_SKILL,
    season,
    artifactId: ANCHOR_STRESS_CARD,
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
    .replaceOne({ coupleId: memberId, artifactId: ANCHOR_STRESS_CARD }, doc as any, { upsert: true });
  return doc;
}

export async function buildAnchorStressCardSections(
  db: Db,
  memberId: string,
  season: string,
): Promise<CardSection[]> {
  const config = await getAnchorStressConfig(db);
  const states = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];
  // A solo member's state row carries their answers on both sides so the shared
  // two-sided engine can drive it. Drop the partner side before it leaves here,
  // otherwise the card screen renders their own answers again as "your partner".
  return scrubSolo(buildCardSections(config, states, true), true);
}

/* ------------------------------------------------------------------ */
/* Private support nudge                                              */
/* ------------------------------------------------------------------ */

function monthKey(reference: Date = now()): string {
  return reference.toISOString().slice(0, 7);
}

/**
 * Two high stress ratings in a row (most recent first) surface a private card
 * to the member, at most once a month. Anchor has no partner, so nothing here
 * is ever sent anywhere else.
 */
export async function anchorStressNudgeFor(
  db: Db,
  memberId: string,
  season: string,
): Promise<{ message: string } | null> {
  const rows = (await db
    .collection(LESSON_STATE_COLLECTION)
    .find({ coupleId: memberId, skill: ANCHOR_STRESS_SKILL, season })
    .toArray()) as unknown as LessonStateDoc[];

  const ratings: { value: number; at: number }[] = [];
  for (const check of ANCHOR_STRESS_NUDGE.checks) {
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
  if (latest.value < ANCHOR_STRESS_NUDGE.minRating || previous.value < ANCHOR_STRESS_NUDGE.minRating) {
    return null;
  }

  const key = monthKey();
  const record = await db
    .collection(ANCHOR_STRESS_NUDGE_COLLECTION)
    .findOne({ coupleId: memberId, userId: memberId } as any);
  if ((record as any)?.lastShownMonth === key) return null;
  await db.collection(ANCHOR_STRESS_NUDGE_COLLECTION).updateOne(
    { coupleId: memberId, userId: memberId } as any,
    { $set: { lastShownMonth: key, updatedAt: now() }, $setOnInsert: { createdAt: now() } },
    { upsert: true },
  );
  return { message: ANCHOR_STRESS_NUDGE.message };
}

/** Anchor runs one lesson flow per season, keyed by year like every club. */
export async function getAnchorStressHelp(db: Db) {
  const config = await getAnchorStressConfig(db);
  return { message: config.help.message, contacts: config.help.contacts || [] };
}

export { currentSeasonKey };
