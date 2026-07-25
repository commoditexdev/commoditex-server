import { Router } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { decryptPrivateKey, encryptPrivateKey } from "../../lib/crypto";
import { requireAuth } from "../../middleware/requireAuth";

const router = Router();

// POST /api/auth/private-key
// Requires valid JWT + current password → returns decrypted private key
router.post("/", requireAuth, async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  const { password } = req.body as { password?: string };

  if (!password) {
    res.status(400).json({ error: "Password is required." });
    return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user || !user.passwordHash) {
    res.status(403).json({ error: "Password authentication not set up for this account." });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Incorrect password." });
    return;
  }

  if (!user.encryptedPrivateKey) {
    res.status(404).json({ error: "No wallet private key found." });
    return;
  }

  const { privateKey, needsReencrypt } = decryptPrivateKey(user.encryptedPrivateKey);

  // If we fell back to a legacy key, silently re-encrypt with the primary key
  if (needsReencrypt) {
    const newEncrypted = encryptPrivateKey(privateKey);
    await db.update(users).set({ encryptedPrivateKey: newEncrypted }).where(eq(users.id, userId));
  }

  res.json({ privateKey });
});

export default router;
