import { Router } from "express";
import crypto from "crypto";
import { upsertSocialUser } from "./helpers";
import { verifyJwt, signJwt } from "../../lib/jwt";
import { eq, and } from "drizzle-orm";
import { db, userIdentities } from "@workspace/db";

const router = Router();
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

// POST /api/auth/telegram/verify
// Optional header: Authorization: Bearer <jwt>  → link Telegram to existing account
router.post("/verify", async (req, res) => {
  if (!BOT_TOKEN) {
    res.status(503).json({ error: "Telegram auth not configured. Set TELEGRAM_BOT_TOKEN." });
    return;
  }

  const data = req.body as Record<string, string>;
  const { hash, ...rest } = data;
  if (!hash) { res.status(400).json({ error: "Missing hash field." }); return; }

  // Verify Telegram HMAC
  const secretKey = crypto.createHash("sha256").update(BOT_TOKEN).digest();
  const dataCheckString = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join("\n");
  const expectedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  if (expectedHash !== hash) { res.status(403).json({ error: "Invalid hash." }); return; }
  if (Date.now() / 1000 - parseInt(rest.auth_date ?? "0", 10) > 86_400) {
    res.status(403).json({ error: "Auth data expired." }); return;
  }

  const tgId = rest.id;
  const identityInput = {
    provider: "telegram" as const,
    providerId: tgId,
    username: rest.username,
    name: [rest.first_name, rest.last_name].filter(Boolean).join(" ") || undefined,
    avatar: rest.photo_url,
  };

  // Check if linking to existing account
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const payload = verifyJwt(authHeader.slice(7));
    if (payload) {
      // Link Telegram to this user account
      const existing = await db.query.userIdentities.findFirst({
        where: and(eq(userIdentities.provider, "telegram"), eq(userIdentities.providerId, tgId)),
      });
      if (!existing) {
        await db.insert(userIdentities).values({ userId: payload.userId, ...identityInput });
      } else if (existing.userId !== payload.userId) {
        await db.update(userIdentities).set({ userId: payload.userId }).where(eq(userIdentities.id, existing.id));
      }
      const token = signJwt({ userId: payload.userId });
      res.json({ token, linked: true });
      return;
    }
  }

  // Find or create user
  const { userId, token } = await upsertSocialUser(identityInput);
  res.json({ token });
  return;
});

export default router;
