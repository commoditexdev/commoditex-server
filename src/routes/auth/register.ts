import { Router } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { signJwt } from "../../lib/jwt";
import { generateWallet, encryptPrivateKey } from "../../lib/crypto";

const router = Router();

// Password rules: 8+ chars, uppercase, lowercase, special char
function validatePassword(pw: string): string | null {
  if (pw.length < 8) return "Password must be at least 8 characters.";
  if (!/[A-Z]/.test(pw)) return "Password must contain at least one uppercase letter.";
  if (!/[a-z]/.test(pw)) return "Password must contain at least one lowercase letter.";
  if (!/[^A-Za-z0-9]/.test(pw)) return "Password must contain at least one special character.";
  return null;
}

// POST /api/auth/register
router.post("/", async (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };

  if (!username || !password) {
    res.status(400).json({ error: "Username and password are required." });
    return;
  }

  const slug = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(slug)) {
    res.status(400).json({ error: "Username must be 3-30 characters: letters, numbers, underscores only." });
    return;
  }

  const pwError = validatePassword(password);
  if (pwError) { res.status(400).json({ error: pwError }); return; }

  // Check if username already taken
  const existing = await db.query.users.findFirst({ where: eq(users.username, slug) });
  if (existing) {
    res.status(409).json({ error: "Username already taken." });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const { address, privateKey } = generateWallet();
  const encryptedPrivateKey = encryptPrivateKey(privateKey);

  const [user] = await db.insert(users).values({
    username: slug,
    passwordHash,
    walletAddress: address,
    encryptedPrivateKey,
  }).returning();

  const token = signJwt({ userId: user.id });
  res.json({
    token,
    profile: {
      id: user.id,
      username: user.username ?? undefined,
      walletAddress: user.walletAddress ?? address,
      identities: [],
    },
  });
});

export default router;
