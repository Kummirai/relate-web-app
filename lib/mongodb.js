import { MongoClient, ServerApiVersion } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || "test";

if (!uri) {
  throw new Error("Please define MONGODB_URI environment variable");
}

/** Persist the client on globalThis so warm serverless invocations reuse it. */
const globalWithMongo = globalThis;

function createClient() {
  return new MongoClient(uri, {
    serverApi: {
      version: ServerApiVersion.v1,
      strict: true,
      deprecationErrors: true,
    },
    maxPoolSize: 10,
    minPoolSize: 0,
    maxIdleTimeMS: 10_000,
    serverSelectionTimeoutMS: 15_000,
    socketTimeoutMS: 45_000,
    connectTimeoutMS: 15_000,
  });
}

export function getClient() {
  if (globalWithMongo._mongoClient) {
    return globalWithMongo._mongoClient;
  }
  const client = createClient();
  globalWithMongo._mongoClient = client;
  return client;
}

export const client = getClient();

let connectionPromise = null;

/** Idempotent indexes for hot collections; opt in with RUN_DB_INDEXES_ON_STARTUP=1. */
async function ensureIndexes(db) {
  await Promise.all([
    db.collection("user_streaks").createIndex({ userId: 1 }),
    db.collection("user_prayer_preferences").createIndex({ userId: 1 }),
    db.collection("push_tokens").createIndex({ userId: 1 }),
    db.collection("web_push_subscriptions").createIndex({ userId: 1 }),
    db.collection("reading_streaks").createIndex({ userId: 1 }),
  ]);
}

async function connect() {
  await client.connect();
  const db = client.db(dbName);
  if (process.env.RUN_DB_INDEXES_ON_STARTUP === "1") await ensureIndexes(db);
  return db;
}

export function connectToDB() {
  if (!connectionPromise) {
    connectionPromise = connect().catch((error) => {
      connectionPromise = null;
      throw error;
    });
  }
  return connectionPromise;
}

export async function getDb() {
  return connectToDB();
}