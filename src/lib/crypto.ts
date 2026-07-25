/**
 * Wallet generation and AES-256-GCM encryption for embedded wallets.
 *
 * Key hierarchy (checked in order):
 *   1. WALLET_ENCRYPTION_KEY  — dedicated stable key, set once and never rotated
 *   2. SESSION_SECRET         — fallback for accounts created before WALLET_ENCRYPTION_KEY existed
 *
 * No hardcoded strings. Both sources are env vars.
 * On successful fallback decrypt the caller must re-encrypt with the primary key (see private-key.ts).
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";

const ALGORITHM  = "aes-256-gcm";
const SCRYPT_SALT = "commoditex-wallet-v1";

function deriveKey(secret: string): Buffer {
  return scryptSync(secret, SCRYPT_SALT, 32) as Buffer;
}

/** Returns the ordered list of candidate keys to try (primary first). */
function getCandidateKeys(): Buffer[] {
  const keys: Buffer[] = [];
  if (process.env.WALLET_ENCRYPTION_KEY) keys.push(deriveKey(process.env.WALLET_ENCRYPTION_KEY));
  if (process.env.SESSION_SECRET)        keys.push(deriveKey(process.env.SESSION_SECRET));
  if (keys.length === 0) throw new Error("Neither WALLET_ENCRYPTION_KEY nor SESSION_SECRET is set.");
  return keys;
}

/** Primary key — used for all new encryptions. */
function getPrimaryKey(): Buffer {
  return getCandidateKeys()[0];
}

/** Generate a fresh Ethereum keypair. */
export function generateWallet(): { address: string; privateKey: string } {
  const privateKey = generatePrivateKey();
  const account    = privateKeyToAccount(privateKey);
  return { address: account.address, privateKey };
}

/** Encrypt a private key with AES-256-GCM. Returns "iv:authTag:ciphertext" (all hex). */
export function encryptPrivateKey(privateKey: string): string {
  const key       = getPrimaryKey();
  const iv        = randomBytes(16);
  const cipher    = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKey, "utf8"), cipher.final()]);
  const authTag   = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

function tryDecrypt(stored: string, key: Buffer): string | null {
  try {
    const [ivHex, authTagHex, encryptedHex] = stored.split(":");
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
    return decipher.update(Buffer.from(encryptedHex, "hex")).toString("utf8") + decipher.final("utf8");
  } catch {
    return null;
  }
}

/**
 * Decrypt a private key. Tries each candidate key in order (WALLET_ENCRYPTION_KEY → SESSION_SECRET).
 * Returns { privateKey, needsReencrypt: true } when a fallback key succeeded —
 * the caller should re-encrypt with encryptPrivateKey() and update the DB so future
 * decrypts use the primary key.
 */
export function decryptPrivateKey(stored: string): { privateKey: string; needsReencrypt: boolean } {
  const candidates = getCandidateKeys();

  for (let i = 0; i < candidates.length; i++) {
    const result = tryDecrypt(stored, candidates[i]);
    if (result !== null) {
      return { privateKey: result, needsReencrypt: i > 0 };
    }
  }

  throw new Error("Unable to decrypt private key — no matching encryption key found.");
}
