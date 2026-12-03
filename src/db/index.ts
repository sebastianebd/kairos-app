import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Singleton en globalThis para evitar fugas de conexiones con el hot-reload de desarrollo.
const globalForDb = globalThis as unknown as { __edSql?: ReturnType<typeof postgres> };

function createClient() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL no está definida");
  const parsedMax = Number(process.env.PG_MAX_CONNECTIONS);
  const max = Number.isInteger(parsedMax) && parsedMax > 0 ? parsedMax : 10;
  return postgres(url, { prepare: false, max });
}

// Con max: 1 todas las consultas comparten una conexión: dentro de db.transaction()
// usar SIEMPRE `tx` (nunca `db`), o la transacción se bloquea a sí misma.
export const pgClient = globalForDb.__edSql ?? createClient();
if (process.env.NODE_ENV !== "production") globalForDb.__edSql = pgClient;

export const db = drizzle(pgClient, { schema });
export type Db = typeof db;
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
