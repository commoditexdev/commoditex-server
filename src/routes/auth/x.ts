import { Router } from "express";
import crypto from "crypto";
import { upsertSocialUser } from "./helpers";
import { verifyJwt } from "../../lib/jwt";
import { eq, and } from "drizzle-orm";
import { db, userIdentities, users } from "@workspace/db";
import { signJwt } from "../../lib/jwt";

const router = Router();

const CLIENT_ID = process.env.X_CLIENT_ID;
const CLIENT_SECRET = process.env.X_CLIENT_SECRET;
const REDIRECT_URI = process.env.X_REDIRECT_URI ?? "";

// In-memory PKCE state store – state → { codeVerifier, existingUserId?, createdAt }
const stateStore = new Map<string, { codeVerifier: string; existingUserId?: number; createdAt: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of stateStore) {
    if (now - v.createdAt > 10 * 60 * 1000) stateStore.delete(k);
  }
}, 60_000);

function codeVerifier() { return crypto.randomBytes(32).toString("base64url"); }
function codeChallenge(v: string) { return crypto.createHash("sha256").update(v).digest("base64url"); }

function popupHtml(data: object) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<script>
  try { window.opener.postMessage(${JSON.stringify({ type: "commoditex-auth", ...data })}, "*"); } catch(e){}
  setTimeout(() => window.close(), 200);
</script>
<p style="font-family:sans-serif;color:#888;text-align:center;padding:40px">Connecting...</p>
</body></html>`;
}

// GET /api/auth/x/login
// Optional header: Authorization: Bearer <jwt>  → link X to existing account
router.get("/login", (req, res) => {
  if (!CLIENT_ID || !REDIRECT_URI) {
    res.status(503).json({ error: "X OAuth not configured. Set X_CLIENT_ID and X_REDIRECT_URI." });
    return;
  }

  // If a valid JWT is provided, remember the userId so we can link X to that account
  let existingUserId: number | undefined;
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const payload = verifyJwt(authHeader.slice(7));
    if (payload) existingUserId = payload.userId;
  }

  const state = crypto.randomBytes(16).toString("hex");
  const verifier = codeVerifier();
  stateStore.set(state, { codeVerifier: verifier, existingUserId, createdAt: Date.now() });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: "tweet.read users.read offline.access",
    state,
    code_challenge: codeChallenge(verifier),
    code_challenge_method: "S256",
  });

  res.redirect(`https://twitter.com/i/oauth2/authorize?${params}`);
});

// GET /api/auth/x/callback
router.get("/callback", async (req, res) => {
  const { code, state, error } = req.query as Record<string, string>;

  if (error) { res.send(popupHtml({ error })); return; }

  const stateData = stateStore.get(state);
  if (!stateData) { res.send(popupHtml({ error: "Invalid or expired OAuth state." })); return; }
  stateStore.delete(state);

  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    res.send(popupHtml({ error: "Server misconfiguration." })); return;
  }

  try {
    const tokenRes = await fetch("https://api.twitter.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: stateData.codeVerifier,
      }).toString(),
    });

    const tokens = await tokenRes.json() as { access_token?: string; error_description?: string };
    if (!tokenRes.ok || !tokens.access_token) throw new Error(tokens.error_description ?? "Token exchange failed");

    const userRes = await fetch(
      "https://api.twitter.com/2/users/me?user.fields=profile_image_url,name,username",
      { headers: { Authorization: `Bearer ${tokens.access_token}` } }
    );
    const { data: xUser } = await userRes.json() as {
      data: { id: string; name: string; username: string; profile_image_url?: string };
    };

    let userId: number;
    let token: string;

    if (stateData.existingUserId) {
      // Link X identity to existing account (or re-use if already linked elsewhere)
      const existing = await db.query.userIdentities.findFirst({
        where: and(eq(userIdentities.provider, "x"), eq(userIdentities.providerId, xUser.id)),
      });
      if (existing && existing.userId !== stateData.existingUserId) {
        // X is linked to a different account — merge by reassigning
        await db.update(userIdentities).set({ userId: stateData.existingUserId }).where(eq(userIdentities.id, existing.id));
      } else if (!existing) {
        await db.insert(userIdentities).values({
          userId: stateData.existingUserId,
          provider: "x",
          providerId: xUser.id,
          username: xUser.username,
          name: xUser.name,
          avatar: xUser.profile_image_url?.replace("_normal", "_400x400"),
        });
      }
      userId = stateData.existingUserId;
      token = signJwt({ userId });
    } else {
      // Find or create user by this X identity
      const result = await upsertSocialUser({
        provider: "x",
        providerId: xUser.id,
        username: xUser.username,
        name: xUser.name,
        avatar: xUser.profile_image_url?.replace("_normal", "_400x400"),
      });
      userId = result.userId;
      token = result.token;
    }

    res.send(popupHtml({ token, linked: !!stateData.existingUserId }));
  } catch (err) {
    res.send(popupHtml({ error: err instanceof Error ? err.message : "Auth failed" }));
  }
});

export default router;
