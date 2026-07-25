/**
 * Shared DB helpers for auth routes.
 */
import { eq, and } from "drizzle-orm";
import { db, users, userIdentities } from "@workspace/db";
import { signJwt } from "../../lib/jwt";
import { generateWallet, encryptPrivateKey } from "../../lib/crypto";

export interface IdentityInput {
  provider: "x" | "telegram";
  providerId: string;
  username?: string;
  name?: string;
  avatar?: string;
}

/** Find or create a user by social identity. Generates an embedded wallet for new users. */
export async function upsertSocialUser(
  identity: IdentityInput
): Promise<{ userId: number; token: string }> {
  const existing = await db.query.userIdentities.findFirst({
    where: and(
      eq(userIdentities.provider, identity.provider),
      eq(userIdentities.providerId, identity.providerId)
    ),
  });

  if (existing) {
    await db.update(userIdentities)
      .set({ username: identity.username, name: identity.name, avatar: identity.avatar })
      .where(eq(userIdentities.id, existing.id));
    return { userId: existing.userId, token: signJwt({ userId: existing.userId }) };
  }

  // New user — generate embedded wallet
  const { address, privateKey } = generateWallet();
  const encryptedPK = encryptPrivateKey(privateKey);

  const [user] = await db.insert(users).values({
    walletAddress: address,
    encryptedPrivateKey: encryptedPK,
  }).returning();

  await db.insert(userIdentities).values({
    userId: user.id,
    provider: identity.provider,
    providerId: identity.providerId,
    username: identity.username,
    name: identity.name,
    avatar: identity.avatar,
  });

  return { userId: user.id, token: signJwt({ userId: user.id }) };
}

/** Get the full profile for a userId. */
export async function getUserProfile(userId: number) {
  const [userRow, identitiesRows] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    db.query.userIdentities.findMany({ where: eq(userIdentities.userId, userId) }),
  ]);

  return {
    id: userId,
    username: userRow?.username ?? undefined,
    walletAddress: userRow?.walletAddress ?? "",
    identities: identitiesRows.map((i) => ({
      provider: i.provider,
      providerId: i.providerId,
      username: i.username ?? undefined,
      name: i.name ?? undefined,
      avatar: i.avatar ?? undefined,
    })),
  };
}
