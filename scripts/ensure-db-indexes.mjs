import { connect } from "./lib/mongo.mjs";
import { ensureAllIndexes } from "../lib/db-indexes.mjs";

if (!process.env.MONGODB_URI) {
  console.warn("MONGODB_URI is not set; skipping index bootstrap.");
  process.exit(0);
}

let close;
try {
  const connection = await connect();
  close = connection.close;
  const count = await ensureAllIndexes(connection.db);
  console.log(`Ensured ${count} indexes on ${process.env.MONGODB_DB || "test"}`);
} catch (error) {
  console.warn("Index bootstrap failed; continuing.", error);
} finally {
  if (close) await close();
}
