import { pgTable, serial, integer, varchar, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { users } from "./users";

export const userIdentities = pgTable(
  "user_identities",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    provider: varchar("provider", { length: 20 }).notNull(), // 'x' | 'telegram'
    providerId: varchar("provider_id", { length: 255 }).notNull(),
    username: varchar("username", { length: 255 }),
    name: varchar("name", { length: 255 }),
    avatar: text("avatar"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("user_identities_provider_provider_id_idx").on(t.provider, t.providerId),
  ]
);
