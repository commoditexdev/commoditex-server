import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { getUserProfile } from "./helpers";

const router = Router();

// GET /api/auth/me
router.get("/", requireAuth, async (req, res) => {
  const profile = await getUserProfile(req.userId!);
  res.json(profile);
});

export default router;
