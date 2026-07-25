import { Router } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { signJwt } from "../../lib/jwt";
import { getUserProfile } from "./helpers";

const router = Router();

// POST /api/auth/login
router.post("/", async (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };

  if (!username || !password) {
    res.status(400).json({ error: "Username and password are required." });
    return;
  }

  const slug = username.trim().toLowerCase();
  const user = await db.query.users.findFirst({ where: eq(users.username, slug) });

  if (!user || !user.passwordHash) {
    res.status(401).json({ error: "Invalid username or password." });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid username or password." });
    return;
  }

  const token = signJwt({ userId: user.id });
  const profile = await getUserProfile(user.id);
  res.json({ token, profile });
});

export default router;
