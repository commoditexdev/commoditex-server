import { pgTable, serial, varchar, timestamp } from "drizzle-orm/pg-core";

// Short-lived nonces issued for wallet signature challenges
export const authNonces = pgTable("auth_nonces", {
  id: serial("id").primaryKey(),
  nonce: varchar("nonce", { length: 64 }).notNull().unique(),
  address: varchar("address", { length: 42 }).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
});
