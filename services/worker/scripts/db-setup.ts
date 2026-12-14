// npm run db:setup -w @blackbox/worker : creates collections and indexes. Safe to run again.
import { MongoClient } from "mongodb";
import { setupDatabase } from "../src/db/setup.js";

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is required but not set");
  process.exit(1);
}
const client = await new MongoClient(uri).connect();
try {
  await setupDatabase(client.db());
  console.log(`Database "${client.db().databaseName}" is set up.`);
} finally {
  await client.close();
}
