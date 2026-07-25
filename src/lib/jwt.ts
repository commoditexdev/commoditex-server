import jwt from "jsonwebtoken";

const SECRET = process.env.SESSION_SECRET ?? "commoditex-dev-secret-change-me";
const EXPIRES = "30d";

export interface JwtPayload {
  userId: number;
}

export function signJwt(payload: JwtPayload): string {
  return jwt.sign(payload, SECRET, { expiresIn: EXPIRES });
}

export function verifyJwt(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, SECRET) as JwtPayload;
  } catch {
    return null;
  }
}
