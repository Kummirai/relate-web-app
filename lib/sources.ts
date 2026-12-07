/**
 * Shared Spark source library.
 *
 * Lessons cite sources by id so one edit updates every lesson. Scripture
 * entries may carry verse text instead of a URL. Only http and https links
 * are accepted.
 */

import type { Db } from "mongodb";
import type { CommSource } from "./communication";
import { now } from "./couple";

export const SOURCES_COLLECTION = "spark_sources";

export type SourceKind = "web" | "scripture";

export type SourceDoc = {
  _id: string;
  kind: SourceKind;
  title: string;
  publisher?: string;
  year?: string;
  url?: string;
  verse?: string;
  translation?: string;
  lastChecked?: string;
  updatedAt?: Date;
  createdAt?: Date;
};

const web = (
  id: string,
  title: string,
  publisher: string,
  year: string,
  url: string,
): SourceDoc => ({ _id: id, kind: "web", title, publisher, year, url });

const scripture = (id: string, title: string): SourceDoc => ({
  _id: id,
  kind: "scripture",
  title,
  publisher: "Scripture reference",
  verse: "",
  translation: "",
});

export const DEFAULT_SOURCES: SourceDoc[] = [
  web(
    "S1",
    "Doing What Matters in Times of Stress: An Illustrated Guide",
    "World Health Organization",
    "2020",
    "https://www.who.int/publications/i/item/9789240003927",
  ),
  web(
    "S2",
    "Stress (symptoms, causes, getting help)",
    "NHS",
    "",
    "https://www.nhs.uk/mental-health/feelings-symptoms-behaviours/feelings-and-symptoms/stress/",
  ),
  web(
    "S3",
    "Dealing with stress (Every Mind Matters)",
    "NHS",
    "",
    "https://www.nhs.uk/oneyou/every-mind-matters/stress/",
  ),
  web(
    "S4",
    "Stress: an NHS self-help guide",
    "Cumbria, Northumberland, Tyne and Wear NHS Foundation Trust",
    "",
    "https://selfhelp.cntw.nhs.uk/self-help-guides/stress/print/368",
  ),
  web(
    "S5",
    "How stress affects your health",
    "American Psychological Association",
    "",
    "https://www.apa.org/topics/stress/health",
  ),
  web(
    "S6",
    "Dyadic Coping in Couples: A Conceptual Integration and a Review of the Empirical Literature",
    "Falconier and Kuhn, Frontiers in Psychology",
    "2019",
    "https://frontiersin.org/articles/10.3389/fpsyg.2019.00571/full",
  ),
  web(
    "S7",
    "Stress, dyadic coping, and relationship satisfaction: A longitudinal study",
    "PLOS ONE",
    "2020",
    "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7145192/",
  ),
  web(
    "S8",
    'Burn-out an "occupational phenomenon": International Classification of Diseases',
    "World Health Organization",
    "2019",
    "https://www.who.int/news-room/detail/28-05-2019-burn-out-an-occupational-phenomenon-international-classification-of-diseases",
  ),
  web(
    "S9",
    "Signs and symptoms of stress",
    "Mind",
    "",
    "https://www.mind.org.uk/information-support/types-of-mental-health-problems/stress/signs-and-symptoms-of-stress/",
  ),
  web(
    "S10",
    "Stress effects on the body",
    "American Psychological Association",
    "",
    "https://www.apa.org/topics/stress/body",
  ),
  web(
    "S11",
    "Breathing exercises for stress",
    "NHS",
    "",
    "https://www.nhs.uk/mental-health/self-help/guides-tools-and-activities/breathing-exercises-for-stress",
  ),
  web(
    "S12",
    "Tips for doing breathing and relaxation exercises",
    "NHS inform",
    "",
    "https://www.nhsinform.scot/healthy-living/mental-wellbeing/breathing-and-relaxation-exercises/tips-for-doing-breathing-and-relaxation-exercises",
  ),
  web(
    "S13",
    "How do I manage a panic attack? (breathing and grounding)",
    "Rethink Mental Illness",
    "",
    "https://rethink.org/advice-and-information/about-our-advice-service/get-help-now/self-help-guides/how-do-i-manage-a-panic-attack",
  ),
  web(
    "S14",
    "Managing Unhelpful Thoughts",
    "Sherwood Forest Hospitals NHS Foundation Trust",
    "",
    "https://www.sfh-tr.nhs.uk/for-patients-visitors/psychological-wellbeing-resources/managing-unhelpful-thoughts",
  ),
  web(
    "S15",
    "Recognising Automatic Negative Thoughts",
    "Leeds Mental Wellbeing Service",
    "",
    "https://www.mindwell-leeds.org.uk/myself/exploring-your-mental-health/anxiety/practical-strategies-for-managing-anxiety/reframing-unhelpful-thoughts/",
  ),
  web(
    "S16",
    "Unhelpful thinking styles",
    "Royal National Orthopaedic Hospital NHS Trust",
    "",
    "https://www.rnoh.nhs.uk/patients-and-visitors/patient-information-guides/unhelpful-thinking-styles",
  ),
  web(
    "S17",
    "Low mood, sadness and depression",
    "NHS",
    "",
    "https://www.nhs.uk/conditions/stress-anxiety-depression/low-mood-and-depression/",
  ),
  web(
    "S18",
    "Anxiety, fear and panic",
    "NHS",
    "",
    "https://www.nhs.uk/mental-health/feelings-symptoms-behaviours/feelings-and-symptoms/anxiety-disorder-signs/",
  ),
  scripture("SC1", "Galatians 6:2 (carry each other's burdens)"),
  scripture("SC2", "1 Peter 5:7 (cast your worries on God, because he cares for you)"),
  scripture("SC3", "Proverbs 12:25 (anxiety weighs a person down, but a kind word cheers them)"),
  scripture("SC4", "Psalm 55:22 (cast your cares on the Lord)"),
  scripture("SC5", "Psalm 46:10 (be still)"),
  scripture("SC6", "Psalm 4:8 (lying down and sleeping in peace)"),
  scripture("SC7", "Philippians 4:8 (thinking about what is true and good)"),
  scripture("SC8", "Romans 12:2 (the renewing of your mind)"),
  scripture("SC9", "Psalm 90:12 (number our days)"),
  scripture("SC10", "Ecclesiastes 4:9 to 10 (two are better than one; if one falls, the other helps them up)"),
  scripture("SC11", "Romans 12:15 (weep with those who weep)"),
  scripture("SC12", "Mark 6:31 (come away and rest)"),
  scripture("SC13", "Psalm 127:2 (God gives sleep to those he loves)"),
  scripture("SC14", "Psalm 34:18 (the Lord is close to the brokenhearted)"),
  scripture("SC15", "Proverbs 11:14 (there is safety in many advisers)"),
  scripture("SC16", "Philippians 3:13 to 14 (press on)"),
  scripture("SC17", "Psalm 103:2 (do not forget all his benefits)"),
];

let ensured = false;

export async function ensureSourceDefaults(db: Db): Promise<void> {
  if (ensured) return;
  try {
    const collection = db.collection(SOURCES_COLLECTION);
    await collection.bulkWrite(
      DEFAULT_SOURCES.map(({ _id, ...source }) => ({
        updateOne: {
          filter: { _id: _id as any },
          update: { $setOnInsert: { ...source, createdAt: now() } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    ensured = true;
  } catch {
    // Never block a lesson because seeding failed.
  }
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Resolve lesson source ids into the reading card's source rows. */
export async function resolveSources(db: Db, ids: string[] | undefined): Promise<CommSource[]> {
  if (!ids?.length) return [];
  const docs = (await db
    .collection(SOURCES_COLLECTION)
    .find({ _id: { $in: ids as any[] } })
    .toArray()) as unknown as SourceDoc[];
  const byId = new Map(docs.map((doc) => [doc._id, doc]));
  return ids
    .map((id) => byId.get(id))
    .filter((doc): doc is SourceDoc => Boolean(doc))
    .map((doc) => ({
      id: doc._id,
      reference: doc.title,
      text: [doc.publisher, doc.year].filter(Boolean).join(" · "),
      translation: doc.translation || "",
      title: doc.title,
      publisher: doc.publisher,
      year: doc.year,
      url: doc.url,
      kind: doc.kind,
      verse: doc.verse,
      lastChecked: doc.lastChecked,
    }));
}

export async function listSources(db: Db): Promise<SourceDoc[]> {
  return (await db
    .collection(SOURCES_COLLECTION)
    .find({})
    .sort({ _id: 1 })
    .toArray()) as unknown as SourceDoc[];
}

export function cleanSourceInput(input: unknown): Partial<SourceDoc> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;
  const kind: SourceKind = raw.kind === "scripture" ? "scripture" : "web";
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (kind === "web" && !isHttpUrl(url)) return null;
  if (url && !isHttpUrl(url)) return null;
  return {
    kind,
    title,
    publisher: typeof raw.publisher === "string" ? raw.publisher.trim() : "",
    year: typeof raw.year === "string" ? raw.year.trim() : "",
    url: url || undefined,
    verse: typeof raw.verse === "string" ? raw.verse : "",
    translation: typeof raw.translation === "string" ? raw.translation : "",
    lastChecked:
      typeof raw.lastChecked === "string" && raw.lastChecked.trim()
        ? raw.lastChecked.trim()
        : undefined,
  };
}
