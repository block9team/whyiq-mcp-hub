import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

let dbInstance: Database.Database | null = null;
let dbPathLoaded = "";

export function getDb(): Database.Database {
  const target = process.env.HUB_DB_PATH
    ? path.resolve(process.cwd(), process.env.HUB_DB_PATH)
    : path.join(process.cwd(), ".data", "hub.db");

  if (dbInstance && dbPathLoaded === target) {
    return dbInstance;
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new Database(target);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  dbInstance = db;
  dbPathLoaded = target;
  return db;
}
