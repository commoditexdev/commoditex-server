import { pgTable, serial, integer, varchar, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

export const userWallets = pgTable("user_wallets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  address: varchar("address", { length: 42 }).notNull().unique(),
  chainId: integer("chain_id").default(4663).notNull(),
  linkedAt: timestamp("linked_at").defaultNow().notNull(),
});
