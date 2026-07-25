import { Router } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { requireAuth } from "../../middleware/requireAuth";

const router = Router();

// POST /api/auth/change-password
// Requires valid JWT + oldPassword + newPassword
router.post("/", requireAuth, async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  const { oldPassword, newPassword } = req.body as { oldPassword?: string; newPassword?: string };

  if (!oldPassword || !newPassword) {
    res.status(400).json({ error: "oldPassword and newPassword are required." });
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json({ error: "New password must be at least 8 characters." });
    return;
  }

  const hasUpper   = /[A-Z]/.test(newPassword);
  const hasLower   = /[a-z]/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
  if (!hasUpper || !hasLower || !hasSpecial) {
    res.status(400).json({ error: "New password must contain uppercase, lowercase, and a special character." });
    return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }

  // If account has no password (social-only), allow setting one without old password check
  if (user.passwordHash) {
    const valid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Current password is incorrect." });
      return;
    }
  }

  const hash = await bcrypt.hash(newPassword, 12);
  await db.update(users).set({ passwordHash: hash }).where(eq(users.id, userId));

  res.json({ ok: true });
});

export default router;
