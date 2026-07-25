import { pgTable, serial, timestamp, varchar, text } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: varchar("username", { length: 50 }).unique(),
  passwordHash: varchar("password_hash", { length: 255 }),
  walletAddress: varchar("wallet_address", { length: 42 }).unique(),
  encryptedPrivateKey: text("encrypted_private_key"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
