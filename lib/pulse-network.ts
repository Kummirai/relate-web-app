/**
 * Pulse Club: Networking.
 *
 * Reuses the shared two-sided lesson engine, source library, reveal rules,
 * confirmation rule and monthly-check pattern, and the club-wide Pulse
 * accountability pair from lib/pulse-partners — the partner a member links for
 * Stress & Wellbeing is the same partner here.
 *
 * The season runs March to November: lesson 1 opens in March and each lesson
 * unlocks in its own month. Lessons 5 and 9 save a mid-season and end-of-season
 * summary for the pair, and every lesson adds to the one shared card.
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
  type PartnerClub,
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
const CONTENT_VERSION = 2;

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

  /* Lesson 2 — building and organizing the list */
  contextGaps: [
    { id: "where_met", label: "Where or how we met" },
    { id: "what_they_do", label: "What they actually do or specialise in" },
    { id: "last_topic", label: "What we talked about last time" },
    { id: "last_checkin", label: "When we last checked in" },
    { id: "how_i_help", label: "How I might be helpful to them" },
  ],
  hygieneHabits: [
    { id: "month_end_tidy", label: "Spend 15 minutes at month-end tidying and tagging contacts" },
    { id: "note_after_meeting", label: "Add context notes right after every new meeting or event" },
    { id: "quarterly_review", label: "Back up and review key contacts each quarter" },
  ],
  organizeStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "started", label: "Started" },
    { id: "done", label: "Done" },
  ],

  /* Lesson 3 — a clear introduction and the value I bring */
  introFocus: [
    { id: "building_experience", label: "Building experience in my field or trade" },
    { id: "growing_business", label: "Growing my business or venture" },
    { id: "studying_shift", label: "Studying or moving into a new area" },
    { id: "technical_practical", label: "Combining technical and practical skills" },
  ],
  introStrengths: [
    { id: "problem_solving", label: "Solving practical problems" },
    { id: "staying_organised", label: "Staying organised and reliable" },
    { id: "learning_fast", label: "Learning fast and adapting" },
    { id: "connecting_people", label: "Connecting people and ideas" },
    { id: "clear_communication", label: "Clear communication" },
  ],
  introOpeners: [
    { id: "working_on", label: "\u201cWhat are you working on at the moment?\u201d" },
    { id: "how_started", label: "\u201cHow did you get into your field?\u201d" },
    { id: "learned_late", label: "\u201cWhat would you have loved to learn earlier in your career?\u201d" },
    { id: "shared_interest", label: "Asking about something we both care about" },
  ],
  introBlocks: [
    { id: "sounds_like_boasting", label: "Worrying I sound like I am bragging" },
    { id: "explain_shift", label: "Not knowing how to explain a career or goal shift" },
    { id: "unsure_strengths", label: "Feeling unsure of my strengths" },
    { id: "senior_people", label: "Talking to senior or unfamiliar people" },
    { id: "rushing", label: "Rushing or rambling" },
  ],
  practiceHabits: [
    { id: "aloud_at_checkin", label: "Practise our introductions aloud at our next check-in" },
    { id: "clarity_feedback", label: "Give each other gentle, practical feedback on clarity" },
    { id: "weekly_win", label: "Share one real conversation win each week" },
  ],

  /* Lesson 4 — expanding the circle */
  missingCircles: [
    { id: "target_role", label: "People working in my target role or industry" },
    { id: "practitioners", label: "Mentors or experienced practitioners" },
    { id: "outside_peers", label: "Peers outside my current workplace or school" },
    { id: "collaborators", label: "Business or project collaborators" },
    { id: "local_leaders", label: "Community or local leaders" },
  ],
  expansionSteps: [
    { id: "linkedin", label: "Creating or updating my LinkedIn profile" },
    { id: "warm_intro", label: "Asking a trusted contact for a warm introduction" },
    { id: "event", label: "Attending an event, workshop or meetup" },
    { id: "group", label: "Taking part in a relevant online or professional group" },
    { id: "weak_tie", label: "Reconnecting with an acquaintance or weak tie" },
    { id: "project", label: "Joining a project or volunteer activity" },
  ],
  expandPrompts: [
    {
      id: "share_step",
      label: "Share one new contact, profile step or warm introduction we pursued each check-in",
    },
    { id: "debrief", label: "Debrief what we learned after talking to someone new" },
    { id: "pre_encourage", label: "Encourage each other before stepping into a new space" },
  ],
  stepCounts: [
    { id: "no", label: "No" },
    { id: "one", label: "1 step" },
    { id: "two_plus", label: "2 or more steps" },
  ],

  /* Lesson 5 — mid-season check */
  seasonHabits: [
    { id: "view_shift", label: "Shifting how I view networking" },
    { id: "organising", label: "Organising and tagging my professional contacts" },
    { id: "introduction", label: "Refining my introduction" },
    { id: "expanding", label: "Expanding into new circles, profiles and warm introductions" },
    { id: "partner_checkin", label: "Checking in with my accountability partner" },
  ],
  supportOptions: [
    { id: "reminders", label: "Gentle reminders on my commitments" },
    { id: "practise_together", label: "Practising outreach or introductions together" },
    { id: "ideas", label: "Sharing ideas and perspectives" },
    { id: "celebrate", label: "Celebrating small wins" },
    { id: "brief_steady", label: "Keeping check-ins brief and steady" },
  ],
  midSeasonAdjustments: [
    { id: "fixed_slot", label: "Schedule a fixed 15-minute contact or outreach slot each week" },
    {
      id: "warm_over_cold",
      label: "Focus on warm introductions and reconnecting rather than cold outreach",
    },
    { id: "keep_notes", label: "Keep contact notes updated right after conversations" },
    { id: "one_goal", label: "Check in on one specific contact goal each month" },
  ],
  adjustStatus: [
    { id: "not_yet", label: "Not yet" },
    { id: "started", label: "Started" },
    { id: "regularly", label: "Doing it regularly" },
  ],

  /* Lesson 6 — giving first */
  valueMethods: [
    { id: "encouragement", label: "A sincere note of encouragement or recognition" },
    { id: "resource", label: "A helpful resource, article or opportunity" },
    { id: "advice", label: "Practical advice or a skill tip" },
    { id: "introduction", label: "A helpful introduction or referral" },
    { id: "event_info", label: "Event or learning information" },
  ],
  valueBlockers: [
    { id: "overthinking", label: "Overthinking what to write" },
    { id: "forgetting", label: "Forgetting to follow up when I spot something useful" },
    { id: "looks_random", label: "Worrying it looks random" },
    { id: "no_time", label: "Being short on time" },
  ],
  valueScenChallenge: [
    { id: "ask_then_offer", label: "Ask a question about it, then offer one resource that genuinely fits" },
    { id: "pitch_service", label: "Tell them you can solve it for a fee" },
    { id: "list_faults", label: "Send a long list of everything they are doing wrong" },
  ],
  valueScenMilestone: [
    { id: "warm_congrats", label: "Send a short, sincere congratulations and ask how they are doing" },
    { id: "ask_referral", label: "Congratulate them, then immediately ask for a referral" },
    { id: "one_word", label: "Leave a one-word reaction and move on" },
  ],
  valueScenResource: [
    { id: "pass_along", label: "Send it with no strings attached: \u201csaw this and thought of your work\u201d" },
    { id: "hold_back", label: "Keep it for later, when you might need a favor" },
    { id: "broadcast", label: "Post it to every contact on your list at once" },
  ],
  valueHabits: [
    {
      id: "two_no_ask",
      label: "Each of us sends at least 2 no-ask value or encouragement messages a month",
    },
    { id: "share_leads", label: "Share helpful leads and resources with each other at check-ins" },
    { id: "after_milestone", label: "Check in after a contact's big milestone or transition" },
  ],

  /* Lesson 7 — following up */
  followUpBlocks: [
    { id: "forgetting", label: "Forgetting after a busy week" },
    { id: "awkward_after_time", label: "Feeling awkward because too much time has passed" },
    { id: "no_words", label: "Not knowing what to say" },
    { id: "wait_for_news", label: "Putting it off until you have big news" },
    { id: "no_reminder", label: "Not recording a reminder" },
  ],
  followUpRhythms: [
    { id: "few_days", label: "A brief follow-up within a few days of new contacts" },
    { id: "monthly_pair", label: "Checking in with priority contacts every 1 to 2 months" },
    { id: "quarterly", label: "Quarterly check-ins with wider contacts" },
    { id: "monthly_review", label: "A monthly review of contacts to reconnect with" },
  ],
  followUpStyles: [
    { id: "how_are_things", label: "A short, warm \u201chow are things going?\u201d note" },
    { id: "recall_chat", label: "Referencing something specific you discussed" },
    { id: "update_link", label: "Sharing a quick update or a helpful link" },
    { id: "seasonal", label: "A brief check-in around a season or milestone" },
  ],
  followAccountability: [
    { id: "name_two", label: "Each of us names 2 people to follow up with at our check-in" },
    { id: "keep_it_short", label: "Keep each other honest on sending short, low-pressure notes" },
    { id: "review_reconnects", label: "Review who we reconnected with each month" },
  ],

  /* Lesson 8 — asking well */
  askTypes: [
    { id: "advice_chat", label: "Asking for 15 minutes of career or industry advice" },
    { id: "intro_ask", label: "Asking for a warm introduction" },
    { id: "feedback_ask", label: "Asking for honest feedback or guidance" },
    { id: "lead_ask", label: "Asking about an opportunity or lead" },
    { id: "one_question", label: "Asking a mentor one focused question" },
  ],
  askBlockers: [
    { id: "fear_of_no", label: "Fear of being a burden or hearing no" },
    { id: "phrasing", label: "Not knowing how to phrase it briefly" },
    { id: "not_close", label: "Feeling awkward asking people you don't know closely" },
    { id: "not_ready", label: "Waiting until you feel more ready" },
  ],
  askScenAdvice: [
    {
      id: "bounded",
      label: "Ask for 15 minutes in the next two weeks, say why you thought of them, add that it is fine if they are busy",
    },
    { id: "vague_help", label: "Ask if they can \u201chelp you out with a job sometime\u201d" },
    { id: "no_request", label: "Send a long message with no clear request at all" },
  ],
  askScenIntro: [
    { id: "one_person", label: "Name the field and ask whether they know one person you could learn from" },
    { id: "anyone", label: "Ask them to introduce you to anyone important they know" },
    { id: "guess", label: "Say you are \u201clooking for opportunities\u201d and let them guess what you mean" },
  ],
  askScenFeedback: [
    { id: "one_part", label: "Share the plan and ask for feedback on one specific part of it" },
    { id: "open_what", label: "Ask \u201cwhat do you think?\u201d with no context" },
    { id: "skip", label: "Skip asking in case the feedback is negative" },
  ],
  askAgreements: [
    { id: "run_past", label: "Run any important ask past each other first for clarity" },
    { id: "easy_to_decline", label: "Keep asks specific, time-bound and easy to decline" },
    { id: "no_is_normal", label: "Remind each other that \u201cno\u201d or silence is normal, not failure" },
  ],
  askCounts: [
    { id: "no", label: "No" },
    { id: "one", label: "1 ask" },
    { id: "two_plus", label: "2 or more asks" },
  ],

  /* Lesson 9 — end of season */
  seasonWins: [
    { id: "organised_list", label: "Organising my professional contacts clearly" },
    { id: "clear_intro", label: "Speaking up with a clearer introduction" },
    { id: "new_circle", label: "Expanding into a new circle, profile or warm introduction" },
    { id: "gave_value", label: "Giving helpful value to others" },
    { id: "followed_up", label: "Following up more consistently" },
    { id: "asked_well", label: "Making a clear ask or handling a no well" },
  ],
  partnerQualities: [
    { id: "encouragement", label: "Steady encouragement and check-ins" },
    { id: "honest_feedback", label: "Honest and practical feedback" },
    { id: "light_accountability", label: "Keeping me accountable without pressure" },
    { id: "perspective", label: "Shared perspective and growth" },
  ],
  networkSummerHabits: [
    { id: "warm_messages", label: "Sending 1 to 2 warm check-in or gratitude messages a month" },
    { id: "quick_review", label: "Doing a quick monthly review of my contact list" },
    { id: "keep_fresh", label: "Keeping my introduction, profile and notes fresh" },
    { id: "partner_monthly", label: "Checking in briefly with my accountability partner once a month" },
  ],
  manageCompare: [
    { id: "less_well", label: "Less well" },
    { id: "about_same", label: "About the same" },
    { id: "better", label: "Better" },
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
 * Lessons 2 to 9 are calendar-shaped: each one unlocks in its own month, and the
 * mid-season and end-of-season lessons save a summary artifact for the pair.
 */

const LESSON_2: CommLesson = {
  id: "pulse-net-2",
  order: 2,
  month: 4,
  title: "Building & Organizing Your Contact List",
  status: "published",
  reading: {
    title: "Building & Organizing Your Contact List",
    blocks: [
      {
        kind: "p",
        text: "Last month focused on why relationships and a real professional contact list matter. This month is about turning scattered names in your phone or chats into an organised professional contact list you can actually use.",
      },
      { kind: "h", text: "Why organization makes a difference" },
      {
        kind: "p",
        text: "When your contacts are mixed together with random delivery numbers, one-off chats and forgotten acquaintances, it is hard to see who is in your professional orbit. Organising your list helps you spot who works in your field, who has skills you respect, and who sits in circles different from your own — including helpful weak ties outside your closest circle.",
      },
      { kind: "h", text: "Useful ways to group professional contacts" },
      {
        kind: "bullets",
        items: [
          "Mentors and advisors: experienced people whose judgment or industry insight you value.",
          "Peers and colleagues: people at a similar stage in work, study, business or trade.",
          "Clients, collaborators and leads: people you work with, serve, or may collaborate with ethically.",
          "Connectors and community members: people who know many others, run groups, or stay active in your wider network.",
        ],
      },
      { kind: "h", text: "Helpful context to remember" },
      {
        kind: "p",
        text: "A strong professional contact list captures simple context: where you met, what the person does, what topics or interests you share, and when you last connected. Keep this in your own private notes. Other people's details are theirs to share — never pass on someone's private contact information carelessly.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Lerato has over 400 numbers saved on her phone, but most have no last name or context. Over a weekend she groups her professional contacts into clear categories — peers, mentors, industry contacts, community — and notes where she met key people in her own private list. Within minutes she sees two former classmates in her target industry she had forgotten.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Group your professional contacts into clear, meaningful categories rather than leaving them in one big pile.",
          "Record simple context in your own list or notes: how you know them, what they do, and when you last spoke.",
          "Keep your contact data safe, clean and backed up responsibly.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Leaving professional contacts buried in unlabelled chats or random phone entries.",
          "Trying to organize a thousand contacts in one sitting and giving up.",
          "Treating contact management as collecting people rather than caring for relationships.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which contact category is currently most messy or missing from my professional list?",
      },
    ],
  },
  sourceIds: ["N2", "N3", "N4", "NC5"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "categories_full",
          text: "Which professional contact categories do I currently have the most contacts in?",
          kind: "choice",
          listId: "networkCircles",
          max: 2,
          skippable: true,
        },
        {
          id: "thinnest",
          text: "Which category feels thinnest or least organized right now?",
          kind: "choice",
          listId: "networkCircles",
          max: 1,
          skippable: true,
        },
        {
          id: "context_gap",
          text: "What context detail do I most forget to note about a professional contact?",
          kind: "choice",
          listId: "contextGaps",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "hygiene",
      kind: "agreement",
      title: "Our contact-hygiene habit",
      fields: [
        {
          id: "hygiene_habit",
          label: "How we will keep our contact lists tidy",
          listId: "hygieneHabits",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Organize your list",
    instruction:
      "Organize or tag at least 15 professional contacts in your own list or notes by category, and add clear context notes — where you met, what they do, when you last checked in — to at least 5 of them.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "started", label: "Started" },
      { id: "done", label: "Done" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "organized",
        text: "Did I organize at least 15 professional contacts and add context notes to at least 5?",
        kind: "choice",
        listId: "organizeStatus",
        max: 1,
        skippable: true,
      },
      {
        id: "clarity_rating",
        text: "How clear and easy to find does my professional contact list feel now?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["hygiene"] },
  cardSections: [
    {
      stepId: "choices",
      title: "My contact categories and focus gap",
      questions: ["categories_full", "thinnest"],
    },
    { stepId: "choices", title: "What context I will track", questions: ["context_gap"] },
    { stepId: "hygiene", title: "Our contact-hygiene habit" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_3: CommLesson = {
  id: "pulse-net-3",
  order: 3,
  month: 5,
  title: "Your Clear Introduction & Value",
  status: "published",
  reading: {
    title: "Your Clear Introduction & Value",
    blocks: [
      {
        kind: "p",
        text: "When someone asks what you do or what you are working on, many people freeze, ramble, or give a stiff job title that tells the other person very little. A clear, natural introduction helps others understand who you are, what you focus on, and how you can be useful — without sounding rehearsed or boastful.",
      },
      { kind: "h", text: "Three parts of a grounded introduction" },
      {
        kind: "numbered",
        items: [
          "Who you are and your focus: the field, trade, study or goal you are building toward right now.",
          "What you bring or care about: practical strengths, skills, or problems you enjoy helping solve.",
          "A natural bridge: something relatable or open-ended that invites conversation rather than a sales pitch.",
        ],
      },
      { kind: "h", text: "Confidence grows through practice, not perfection" },
      {
        kind: "p",
        text: "Research on networking confidence shows that people feel far more natural when they focus on learning and genuine curiosity rather than trying to impress. Even if you are early in your career, changing fields, or building something new, you still bring real strengths — reliability, willingness to learn, practical skills, or perspective.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Instead of saying \u201cI am just looking for work right now\u201d or giving a ten-minute life story, Sipho practises: \u201cI am Sipho — I work in electrical and technical operations and I am growing my skills in project coordination and practical problem-solving. I really enjoy helping teams get complex tasks organized.\u201d It is clear, honest, and easy for someone to respond to.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Shape a short, plain-language introduction that fits how you actually talk.",
          "Name at least two practical strengths or ways you can add value to others.",
          "Practise saying it aloud until it feels natural rather than scripted.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Giving a vague answer like \u201cI do a bit of everything\u201d or \u201cwhatever comes up\u201d.",
          "Memorizing a robotic speech that sounds unnatural in real conversation.",
          "Thinking you have nothing to offer until you reach a senior title.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if a helpful contact asked what I do and how I can help, what would I say in 20 to 30 seconds?",
      },
    ],
  },
  sourceIds: ["N1", "N3", "N4", "N7", "NC6"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "pitch",
      kind: "sentenceBuilder",
      title: "Build your introduction",
      instructions:
        "Choose the words that fit how you actually talk. Your introduction stays private until you have both submitted, then you can practise it aloud together.",
      template: "I am {focus}. I bring {strength_a} and {strength_b}. Then I ask: {opener}",
      fields: [
        { id: "focus", label: "What I am building", listId: "introFocus" },
        { id: "strength_a", label: "A strength I bring", listId: "introStrengths" },
        { id: "strength_b", label: "Another strength", listId: "introStrengths" },
        { id: "opener", label: "What I turn back to them", listId: "introOpeners" },
      ],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "comfort",
          text: "How comfortable do I feel explaining what I do and what value I bring?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
        {
          id: "hardest",
          text: "What makes introducing myself feel hardest right now?",
          kind: "choice",
          listId: "introBlocks",
          max: 2,
          skippable: true,
        },
        {
          id: "highlight",
          text: "Which strength do I want to highlight most in my introduction this season?",
          kind: "choice",
          listId: "introStrengths",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "practice",
      kind: "agreement",
      title: "Our practice & feedback habit",
      fields: [
        {
          id: "practice_habit",
          label: "How we will practise and give feedback",
          listId: "practiceHabits",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Use it in real conversations",
    instruction:
      "Practise your introduction with your accountability partner, then use a clear version of it in at least 2 real conversations or check-ins this month.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "Once" },
      { id: "two_plus", label: "2 or more times" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "used_intro",
        text: "How many times did I use my clear introduction in a real conversation this month?",
        kind: "choice",
        listId: "reconnectCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "natural_rating",
        text: "How natural did sharing my introduction feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { builders: ["pitch"], choiceSteps: ["choices"], agreements: ["practice"] },
  cardSections: [
    { stepId: "choices", title: "My introduction and key strengths", questions: ["highlight"] },
    { stepId: "practice", title: "Our practice and feedback habit" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_4: CommLesson = {
  id: "pulse-net-4",
  order: 4,
  month: 6,
  title: "Expanding Your Circle Intentionally",
  status: "published",
  reading: {
    title: "Expanding Your Circle Intentionally",
    blocks: [
      {
        kind: "p",
        text: "Staying only inside the same tight group of friends or coworkers is comfortable, but it can limit what you see and learn. People in the same circle often hear about the same opportunities and share the same assumptions. Expanding your circle intentionally means stepping into new spaces and connecting with people beyond your immediate bubble — at a pace that fits you.",
      },
      { kind: "h", text: "The power of weak ties and warm bridges" },
      {
        kind: "p",
        text: "Research consistently shows that acquaintances, former colleagues, industry peers and people met through shared activities often connect you to opportunities outside your closest circle. Even better than walking cold into a room is a warm introduction — when someone who already knows and trusts you introduces you to a relevant contact.",
      },
      { kind: "h", text: "Practical ways to expand your circle" },
      {
        kind: "bullets",
        items: [
          "Creating or updating a LinkedIn profile: where helpful for your career, study or business, a clear profile gives peers, colleagues and clients one place to see what you focus on and remember how they know you. Keep the headline plain, describe what you are building honestly, use a clear photo if you are comfortable, and connect with people you actually know or meet — while still using phone lists, chats and in-person groups wherever they suit your work best.",
          "Industry, trade or skill groups: workshops, local meetups, professional associations, or project teams.",
          "Alumni, training and club networks: former classmates, course mates, or community and club members.",
          "Warm introductions through trusted contacts: asking someone who knows your work ethic whether they know one person in a specific field you can learn from.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Neo wants to learn more about operations roles in logistics, but nobody in his immediate family works in that sector. He creates a clear LinkedIn profile with a plain headline and a summary of his operations goals, checks his professional contact list, spots a former colleague who moved into supply chain, and asks for a brief 15-minute chat or a warm introduction. Having a clear profile makes it easy for that contact to see his background and connect.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Spot one or two circles or fields missing from your current professional contact list.",
          "Choose realistic steps — creating or updating a profile where it helps, attending a relevant session or group, or requesting a warm introduction.",
          "Show up with curiosity and respect rather than rushing to ask for a favor.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Trying to join every group or platform at once and burning out after one week.",
          "Creating a profile and leaving it empty or vague — or forcing a platform when another channel fits your trade better.",
          "Asking a contact for a broad introduction without explaining who you are or why you are curious.",
          "Treating new contacts like transactions instead of people you can learn from and respect.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: which circle outside my current routine would add the most helpful perspective this season — and what one realistic step could get me there?",
      },
    ],
  },
  sourceIds: ["N2", "N3", "N5", "N7"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "missing",
          text: "Which type of connection or circle is most missing from my professional network right now?",
          kind: "choice",
          listId: "missingCircles",
          max: 2,
          skippable: true,
        },
        {
          id: "expansion",
          text: "Which way of expanding my circle feels most realistic for me this month?",
          kind: "choice",
          listId: "expansionSteps",
          max: 2,
          skippable: true,
        },
        {
          id: "confidence",
          text: "How confident do I feel reaching out to someone new or asking for an introduction?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
      ],
    },
    {
      id: "prompt",
      kind: "agreement",
      title: "Our new-connection check-in prompt",
      fields: [
        {
          id: "expand_prompt",
          label: "What we will bring to each check-in about new connections",
          listId: "expandPrompts",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Take one concrete step",
    instruction:
      "Take at least 1 concrete step to expand your circle this month — create or update a profile, attend a relevant session or event, join an active group, or ask one trusted contact for a warm introduction.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "1 step" },
      { id: "two_plus", label: "2 or more steps" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "steps",
        text: "Did I take a step to expand my circle, set up or update my profile, or request a warm introduction this month?",
        kind: "choice",
        listId: "stepCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "comfort_rating",
        text: "How comfortable did connecting beyond my usual circle feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["prompt"] },
  cardSections: [
    { stepId: "choices", title: "My target circle gaps", questions: ["missing"] },
    { stepId: "choices", title: "My chosen expansion step", questions: ["expansion"] },
    { stepId: "prompt", title: "Our new-connection check-in prompt" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_5: CommLesson = {
  id: "pulse-net-5",
  order: 5,
  month: 7,
  title: "Mid-Season Check",
  status: "published",
  reading: {
    title: "Mid-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You are now halfway through the March to November season. Over the past four months you have explored why professional relationships and contact lists matter, started organising your contacts, shaped a clearer introduction, and looked at expanding your circle.",
      },
      { kind: "h", text: "Steady growth beats bursts of intensity" },
      {
        kind: "p",
        text: "Career adaptability and strong professional networks are built through consistent, manageable habits rather than occasional sprees of activity. Looking back at what has worked — and what has felt stuck — helps you focus your energy where it counts most in the second half of the season.",
      },
      { kind: "h", text: "How to use this mid-season pause" },
      {
        kind: "bullets",
        items: [
          "Celebrate what is working: notice any habit, category, or check-in that has helped you feel more organised or confident.",
          "Spot friction without blame: if your contact list is still half-done or reaching out still feels awkward, treat that as useful information, not failure.",
          "Pick one focused adjustment: choose one practical shift for the months ahead rather than trying to overhaul everything at once.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Halfway through the season, Tumi sees that she organized 25 contacts in April but has not reached out to anyone new in June because her work schedule got tight. With her accountability partner she decides on one simple adjustment: one 15-minute outreach or follow-up block every second Wednesday.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Review your progress and Our Network Card honestly with your accountability partner.",
          "Identify your strongest habit so far and your biggest bottleneck.",
          "Commit to one realistic adjustment for the second half of the season.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Judging yourself harshly if progress has been uneven during a busy season.",
          "Trying to change five habits at once instead of picking one clear priority.",
          "Skipping reflection and repeating the exact same bottleneck until November.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: what is one networking or contact habit I want to keep, and what is one adjustment that would help me most from August to November?",
      },
    ],
  },
  sourceIds: ["N6", "N8", "NC2", "NC5"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "How the season is going",
      summaryLessons: ["pulse-net-1", "pulse-net-2", "pulse-net-3", "pulse-net-4"],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "helped_most",
          text: "Which habit from March to June has helped me most so far?",
          kind: "choice",
          listId: "seasonHabits",
          max: 1,
          skippable: true,
        },
        {
          id: "hardest",
          text: "Which part has felt hardest or most inconsistent?",
          kind: "choice",
          listId: "seasonHabits",
          max: 1,
          skippable: true,
        },
        {
          id: "support",
          text: "What kind of support from my accountability partner would help me most in the second half?",
          kind: "choice",
          listId: "supportOptions",
          max: 2,
          skippable: true,
        },
      ],
    },
    {
      id: "adjust",
      kind: "agreement",
      title: "Our mid-season adjustment",
      fields: [
        {
          id: "adjustment",
          label: "The one adjustment we will make for the second half",
          listId: "midSeasonAdjustments",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Hold your mid-season review",
    instruction:
      "Have a 15 to 20-minute mid-season review with your accountability partner: look over your progress, share one encouragement, and start your mid-season adjustment.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "started", label: "We started" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "adjustment_practice",
        text: "Have I started putting our mid-season adjustment into practice?",
        kind: "choice",
        listId: "adjustStatus",
        max: 1,
        skippable: true,
      },
      {
        id: "confidence_rating",
        text: "How confident do I feel about my professional networking and contact list right now?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["adjust"] },
  cardSections: [{ stepId: "adjust", title: "Our mid-season adjustment" }],
  summary: PULSE_NETWORK_MID_SEASON_SUMMARY,
  outputs: [PULSE_NETWORK_MID_SEASON_SUMMARY],
};

const LESSON_6: CommLesson = {
  id: "pulse-net-6",
  order: 6,
  month: 8,
  title: "Giving First & Adding Value",
  status: "published",
  reading: {
    title: "Giving First & Adding Value",
    blocks: [
      {
        kind: "p",
        text: "Many people hesitate to stay in touch with contacts because they feel awkward asking for something — or because they assume they have nothing big to offer. Giving value in a professional network does not require deep pockets, a high title, or grand favors. Small, thoughtful, genuine gestures build trust long before you ever need help yourself.",
      },
      { kind: "h", text: "Everyday ways to add value" },
      {
        kind: "bullets",
        items: [
          "Share useful information or resources: a helpful article, course, event, tip, or learning resource that matches what your contact cares about.",
          "Make a thoughtful connection or referral: introducing two people who could genuinely help each other, or recommending someone reliable when a need comes up — with permission.",
          "Offer encouragement or recognition: noticing a milestone, a good piece of work, or a tough season and sending a brief, sincere note.",
          "Share practical insight or feedback: a helpful perspective from your own experience or skills, when asked or genuinely relevant.",
        ],
      },
      { kind: "h", text: "Giving without strings attached" },
      {
        kind: "p",
        text: "When you reach out to give value without immediately demanding a favor in return, the relationship feels human and trustworthy. Over time, mutual generosity creates a healthy network where people are glad to hear from you.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Kagiso sees a training workshop and a project lead that fit a former colleague's exact skills. He sends a short message: \u201cHi Thandi, saw this and thought of your background — no need to reply right away, just wanted to pass it along and see how you are doing.\u201d Even when nothing immediate comes of it, Thandi remembers his thoughtfulness.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Look at your professional contacts with an eye for what might help them, not just what you need.",
          "Offer small, honest, low-pressure value — encouragement, a helpful resource, or a relevant lead.",
          "Stay genuine; never force flattery or pushy pitches.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Only contacting people when you want a favor, discount, or opportunity.",
          "Sending spammy or irrelevant messages just to stay visible.",
          "Waiting until you feel successful enough to be helpful to others.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: who on my professional contact list could benefit from a thoughtful note, helpful resource, or encouragement this week?",
      },
    ],
  },
  sourceIds: ["N1", "NC3", "NC4"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "practice",
      kind: "scenario",
      title: "Spot the value-first response",
      instructions:
        "Pick the situation you want to talk through together and read the options aloud. Then record your own picks privately in the next step, so you can compare them.",
      scenarios: [
        {
          id: "their_challenge",
          label: "A contact shares a challenge in your area of strength",
          script:
            "You have real experience with this problem. Choose the reply that helps without turning the conversation into a deal.",
          options: LISTS.valueScenChallenge,
        },
        {
          id: "their_milestone",
          label: "A former peer posts a milestone or a new role",
          script:
            "You saw the post and you mean it. Choose the reply that celebrates them first.",
          options: LISTS.valueScenMilestone,
        },
        {
          id: "useful_lead",
          label: "You spot an opportunity or resource relevant to a contact",
          script:
            "It fits their work well. Choose the way to pass it along that asks nothing back.",
          options: LISTS.valueScenResource,
        },
      ],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "pick_challenge",
          text: "A contact shares a challenge in your area of strength. Which reply feels most thoughtful and low-pressure to you?",
          kind: "choice",
          listId: "valueScenChallenge",
          max: 1,
          skippable: true,
        },
        {
          id: "pick_milestone",
          text: "A former peer posts a milestone or a new role. What would you send?",
          kind: "choice",
          listId: "valueScenMilestone",
          max: 1,
          skippable: true,
        },
        {
          id: "pick_lead",
          text: "You spot an opportunity or resource relevant to a contact. How do you pass it along?",
          kind: "choice",
          listId: "valueScenResource",
          max: 1,
          skippable: true,
        },
        {
          id: "ways",
          text: "Which way of adding value feels most natural and realistic for me right now?",
          kind: "choice",
          listId: "valueMethods",
          max: 2,
          skippable: true,
        },
        {
          id: "blocker",
          text: "What usually stops me from reaching out just to be helpful?",
          kind: "choice",
          listId: "valueBlockers",
          max: 1,
          skippable: true,
        },
        {
          id: "meaning_rating",
          text: "How meaningful does giving first feel to how I view networking?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
      ],
    },
    {
      id: "habit",
      kind: "agreement",
      title: "Our value-first habit",
      fields: [
        {
          id: "value_habit",
          label: "How we will practise giving first",
          listId: "valueHabits",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Send two no-ask messages",
    instruction:
      "Send at least 2 thoughtful, low-pressure value or encouragement messages to people on your professional contact list this month — with no request attached.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "One of them" },
      { id: "two_plus", label: "2 or more of them" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "value_messages",
        text: "How many no-ask value or encouragement messages did I send this month?",
        kind: "choice",
        listId: "reconnectCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "giving_rating",
        text: "How good did it feel to reach out to help or encourage first?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: {
    choiceSteps: ["choices"],
    scenarios: ["practice"],
    agreements: ["habit"],
  },
  cardSections: [
    { stepId: "choices", title: "My go-to ways to add value", questions: ["ways"] },
    { stepId: "habit", title: "Our value-first habit" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_7: CommLesson = {
  id: "pulse-net-7",
  order: 7,
  month: 9,
  title: "The Art of the Follow-Up & Staying Top of Mind",
  status: "published",
  reading: {
    title: "The Art of the Follow-Up & Staying Top of Mind",
    blocks: [
      {
        kind: "p",
        text: "Many promising connections go cold not because people disliked each other, but because nobody followed up. After a good conversation, a workshop, or a helpful chat, life quickly gets busy — and a connection you meant to nurture slips out of mind for months.",
      },
      { kind: "h", text: "Why simple follow-ups work" },
      {
        kind: "p",
        text: "A short, timely follow-up keeps the relationship warm and shows reliability. It does not need to be long or formal. A brief note referencing what you talked about, thanking them for their time, or checking in a few months later is often all it takes to stay on each other's radar naturally.",
      },
      { kind: "h", text: "Building a rhythm you can actually keep" },
      {
        kind: "bullets",
        items: [
          "Soon after connecting: send a brief thank-you or recap note within a few days, while the conversation is still fresh.",
          "Periodic check-ins: pick a simple cadence, such as checking in with key contacts every few months, rather than trying to message everyone every week.",
          "Note the next step: jot down a simple reminder for yourself about when or why to check back in later.",
        ],
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "After meeting a helpful contact at a community session, Neo sends a two-sentence message two days later: \u201cHi Dineo, great meeting you on Thursday and hearing your thoughts on project planning. Wishing you a great week ahead.\u201d Two months later, when he sees something relevant, reaching back out feels natural rather than out of the blue.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Follow up promptly after meaningful conversations or introductions, while the context is fresh.",
          "Set a realistic check-in rhythm for the contacts you want to stay connected with over time.",
          "Keep follow-up messages short, warm and easy to answer.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Disappearing completely after a great first conversation and feeling embarrassed months later.",
          "Writing long, heavy messages that feel like homework to send or to reply to.",
          "Trying to maintain an overly complicated system you stop using after two weeks.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: who did I meet or speak with recently — or who went quiet months ago — that deserves a simple follow-up?",
      },
    ],
  },
  sourceIds: ["N2", "N4", "N5", "N6"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "blocks",
          text: "When a contact goes quiet, what usually gets in the way of my follow-up?",
          kind: "choice",
          listId: "followUpBlocks",
          max: 2,
          skippable: true,
        },
        {
          id: "rhythm",
          text: "Which follow-up rhythm feels most realistic for me to sustain?",
          kind: "choice",
          listId: "followUpRhythms",
          max: 1,
          skippable: true,
        },
        {
          id: "style",
          text: "Which style of check-in message feels most natural to me?",
          kind: "choice",
          listId: "followUpStyles",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "account",
      kind: "agreement",
      title: "Our follow-up accountability check",
      fields: [
        {
          id: "follow_check",
          label: "How we will keep each other on track with follow-ups",
          listId: "followAccountability",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Follow up with two contacts",
    instruction:
      "Follow up with at least 2 contacts this month — either someone you connected with recently or a contact you have not checked in with for a while.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "One of them" },
      { id: "two_plus", label: "2 or more of them" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "followed_up",
        text: "How many contacts did I follow up with this month?",
        kind: "choice",
        listId: "reconnectCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "consistency_rating",
        text: "How consistent did my follow-up habit feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: { choiceSteps: ["choices"], agreements: ["account"] },
  cardSections: [
    { stepId: "choices", title: "My follow-up rhythm and style", questions: ["rhythm", "style"] },
    { stepId: "account", title: "Our follow-up accountability check" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_8: CommLesson = {
  id: "pulse-net-8",
  order: 8,
  month: 10,
  title: "Asking Well & Opening Doors",
  status: "published",
  reading: {
    title: "Asking Well & Opening Doors",
    blocks: [
      {
        kind: "p",
        text: "At some point, healthy relationships naturally include asking for advice, perspective, an introduction, or an opportunity. Asking well is a skill. When an ask is vague, heavy, or demanding, people feel pressured or unsure how to help. When an ask is clear, respectful, and easy to say no to, people can respond honestly — and trust stays intact.",
      },
      { kind: "h", text: "What makes a good ask" },
      {
        kind: "bullets",
        items: [
          "Clarity: state specifically what you are asking for — 15 minutes of advice, feedback on a plan, or a specific type of introduction — rather than \u201ccan you help me out sometime?\u201d",
          "Low pressure and an easy exit: give the person a way to say \u201cnot right now\u201d or \u201cI am not the best person for that\u201d without awkwardness.",
          "Respect for their time and boundaries: keep it brief, explain why you thought of them, and make it easy to say yes or no.",
        ],
      },
      { kind: "h", text: "Handling a no or silence with grace" },
      {
        kind: "p",
        text: "A no, a busy schedule, or no reply is not a personal rejection of your worth. People often have heavy workloads, family pressures, or limits on what they can take on. Thanking them warmly and moving forward keeps your poise and leaves the door open for the future.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "Instead of asking a busy contact whether they know any jobs or clients, David asks: \u201cHi Sarah, I really value your experience in operations. Would you be open to a 15-minute call or voice note in the next two weeks where I could ask two quick questions about how you broke into the field? No pressure at all if your schedule is packed.\u201d That is clear, bounded, and respectful.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Turn vague or heavy asks into specific, respectful, low-pressure requests.",
          "Prepare briefly before asking, so you respect the other person's time.",
          "Respond calmly and graciously if the answer is no, later, or silence.",
        ],
      },
      { kind: "h", text: "Common mistakes" },
      {
        kind: "bullets",
        items: [
          "Asking for a big favor or a job right out of the gate, without context or rapport.",
          "Making the other person guess what you actually want them to do.",
          "Taking a no or a busy schedule personally and burning a bridge.",
        ],
      },
      {
        kind: "p",
        text: "Before you move on, ask yourself: if I want to make a clear, respectful ask this month, what exactly am I asking for — and how easy is it for them to say no?",
      },
    ],
  },
  sourceIds: ["N4", "N5", "N7", "NC2"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "practice",
      kind: "scenario",
      title: "Refine the ask",
      instructions:
        "Pick the ask you want to work through together and read the options aloud. Then record your own picks privately in the next step, so you can compare them.",
      scenarios: [
        {
          id: "advice_chat",
          label: "You want 15 minutes of advice from someone senior in your field",
          script:
            "You do not know them closely, and their time is limited. Choose the message most likely to get an honest reply.",
          options: LISTS.askScenAdvice,
        },
        {
          id: "warm_intro",
          label: "You hope a trusted contact will introduce you to someone",
          script:
            "They know your work ethic. Choose the ask that makes it easy for them to help or to decline.",
          options: LISTS.askScenIntro,
        },
        {
          id: "feedback",
          label: "You want honest feedback on a plan or project",
          script:
            "You can handle criticism, but their time is short. Choose the ask that gets useful feedback.",
          options: LISTS.askScenFeedback,
        },
      ],
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "pick_advice",
          text: "You want 15 minutes of advice from someone senior in your field. Which ask would you send?",
          kind: "choice",
          listId: "askScenAdvice",
          max: 1,
          skippable: true,
        },
        {
          id: "pick_intro",
          text: "You hope a trusted contact will introduce you to someone. Which ask feels right?",
          kind: "choice",
          listId: "askScenIntro",
          max: 1,
          skippable: true,
        },
        {
          id: "pick_feedback",
          text: "You want honest feedback on a plan or project. How do you ask?",
          kind: "choice",
          listId: "askScenFeedback",
          max: 1,
          skippable: true,
        },
        {
          id: "focus_ask",
          text: "What kind of ask feels most helpful for me to practise this season?",
          kind: "choice",
          listId: "askTypes",
          max: 2,
          skippable: true,
        },
        {
          id: "hardest",
          text: "What makes making an ask hardest for me?",
          kind: "choice",
          listId: "askBlockers",
          max: 1,
          skippable: true,
        },
        {
          id: "grace_rating",
          text: "How comfortable do I feel handling a no, a not right now, or silence gracefully?",
          kind: "rating",
          minRating: 1,
          maxRating: 5,
          skippable: true,
        },
      ],
    },
    {
      id: "agreement",
      kind: "agreement",
      title: "Our ask-with-grace agreement",
      fields: [
        {
          id: "ask_agreement",
          label: "How we will handle important asks together",
          listId: "askAgreements",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Make one clear ask",
    instruction:
      "Make at least 1 clear, respectful, low-pressure ask this month — and debrief how it went with your accountability partner, whatever the outcome.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "One ask" },
      { id: "two_plus", label: "2 or more asks" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "asks_made",
        text: "Did I make a clear, respectful ask this month?",
        kind: "choice",
        listId: "askCounts",
        max: 1,
        skippable: true,
      },
      {
        id: "calm_rating",
        text: "How calm and confident did asking feel this month?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: {
    choiceSteps: ["choices"],
    scenarios: ["practice"],
    agreements: ["agreement"],
  },
  cardSections: [
    {
      stepId: "choices",
      title: "My focus ask and grace reminder",
      questions: ["focus_ask", "grace_rating"],
    },
    { stepId: "agreement", title: "Our ask-with-grace agreement" },
  ],
  outputs: [PULSE_NETWORK_CARD],
};

const LESSON_9: CommLesson = {
  id: "pulse-net-9",
  order: 9,
  month: 11,
  title: "End-of-Season Check",
  status: "published",
  reading: {
    title: "End-of-Season Check",
    blocks: [
      {
        kind: "p",
        text: "You have reached the final lesson of this year's Networking skill. Across March to November you have worked on seeing networking as genuine relationship-building, organising your professional contact list, sharpening your introduction, expanding your circle, giving value first, following up consistently, and making clear, respectful asks.",
      },
      { kind: "h", text: "Gratitude strengthens relationships for the long haul" },
      {
        kind: "p",
        text: "People who guide, encourage, introduce, or advise us often shape our path in quiet ways. Taking time to say a genuine thank-you — without asking for anything else — closes the year with warmth and integrity.",
      },
      { kind: "h", text: "Carrying habits into the summer break" },
      {
        kind: "p",
        text: "From December to February the program pauses for a summer break with no new lessons. Holiday travel, rest and year-end busyness can undo good habits if you drop everything completely — or cause guilt if you set an unrealistic target. Choose one light, steady habit for the break, and review Our Network Card together so you enter the next season with clarity.",
      },
      { kind: "h", text: "An example" },
      {
        kind: "p",
        text: "At the end of November, Naledi and Thabo review their season together, update Our Network Card, send thank-you notes to two people who helped them this year, and agree on a simple summer habit: one friendly check-in message every two weeks during December and January.",
      },
      { kind: "h", text: "The skill for this month" },
      {
        kind: "numbered",
        items: [
          "Look back at your season's growth, wins, and lessons learned with your accountability partner.",
          "Express genuine gratitude to people who supported or advised you this year.",
          "Choose one light habit to carry through the December to February summer break.",
        ],
      },
    ],
  },
  sourceIds: ["N6", "N8", "NC1", "NC6"],
  steps: [
    { id: "reading", kind: "reading" },
    {
      id: "trend",
      kind: "trend",
      title: "Our season in review",
      summaryLessons: [
        "pulse-net-1",
        "pulse-net-2",
        "pulse-net-3",
        "pulse-net-4",
        "pulse-net-5",
        "pulse-net-6",
        "pulse-net-7",
        "pulse-net-8",
      ],
    },
    {
      id: "card_review",
      kind: "review",
      title: "Review Our Network Card",
      instructions:
        "Flag up to 2 items you would like to update. Individual items are edited by their owner; shared items need both of you.",
    },
    {
      id: "choices",
      kind: "privateChoice",
      title: "Answer privately",
      questions: [
        {
          id: "win",
          text: "My proudest networking or contact-list win this season is...",
          kind: "choice",
          listId: "seasonWins",
          max: 1,
          skippable: true,
        },
        {
          id: "appreciation",
          text: "One thing I appreciate about my accountability partner this season is...",
          kind: "choice",
          listId: "partnerQualities",
          max: 1,
          skippable: true,
        },
        {
          id: "summer",
          text: "The one light habit I want to keep during the summer break is...",
          kind: "choice",
          listId: "networkSummerHabits",
          max: 1,
          skippable: true,
        },
      ],
    },
    {
      id: "summer_habit",
      kind: "agreement",
      title: "Our summer networking habit",
      fields: [
        {
          id: "summer_habit",
          label: "The light habit we will keep through December to February",
          listId: "networkSummerHabits",
          max: 1,
        },
      ],
    },
    { id: "card", kind: "card" },
    { id: "task", kind: "task" },
    { id: "check", kind: "monthlyCheck" },
  ],
  task: {
    title: "Close the season warmly",
    instruction:
      "Send at least 2 genuine thank-you or end-of-year check-in messages to people in your network this month, and confirm your summer habit with your accountability partner.",
    countOptions: [
      { id: "not_yet", label: "Not yet" },
      { id: "one", label: "One of them" },
      { id: "two_plus", label: "2 or more of them" },
    ],
  },
  monthlyCheck: {
    questions: [
      {
        id: "manage_compare",
        text: "Compared to March, how well do I feel I manage my professional network and contact list?",
        kind: "choice",
        listId: "manageCompare",
        max: 1,
        skippable: true,
      },
      {
        id: "confidence_rating",
        text: "How confident do I feel moving forward?",
        kind: "rating",
        minRating: 1,
        maxRating: 5,
        skippable: true,
      },
    ],
  },
  completion: {
    choiceSteps: ["choices"],
    reviews: ["card_review"],
    agreements: ["summer_habit"],
  },
  cardSections: [{ stepId: "summer_habit", title: "Our summer networking habit" }],
  summary: PULSE_NETWORK_SEASON_SUMMARY,
  outputs: [PULSE_NETWORK_SEASON_SUMMARY, PULSE_NETWORK_CARD],
};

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

export type PulseNetworkUser = { db: Db; user: any; club: PartnerClub };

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
