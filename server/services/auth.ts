import crypto from "node:crypto";
import { CITY_COORDS, config } from "../config.js";
import { getDb } from "../db/database.js";
import { hashPassword } from "../db/seed.js";
import type { Diet, PublicUser, UserRecord } from "../types.js";
import { GuardrailError, normalizeAllergens } from "./guardrails.js";

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

interface TokenProfileClaim {
  name: string;
  phone: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
  is_eval?: boolean;
}

function signToken(payload: { sub: string; email: string; is_eval?: boolean; profile?: TokenProfileClaim }): string {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64url(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + 60 * 60 * 24 * 30, // 30 days
    })
  );
  const data = `${header}.${body}`;
  const sig = crypto.createHmac("sha256", config.jwtSecret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyToken(token: string): { sub: string; email: string; profile?: TokenProfileClaim } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const data = `${header}.${body}`;
    const expected = crypto.createHmac("sha256", config.jwtSecret).update(data).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf-8")) as {
      sub: string;
      email: string;
      exp: number;
      profile?: TokenProfileClaim;
    };
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { sub: payload.sub, email: payload.email, profile: payload.profile };
  } catch {
    return null;
  }
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function rowToUser(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    phone: String(row.phone || ""),
    password_hash: String(row.password_hash),
    diet: String(row.diet) as Diet,
    allergens: JSON.parse(String(row.allergens || "[]")) as string[],
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: String(row.created_at),
  };
}

export function toPublicUser(user: UserRecord): PublicUser {
  const { password_hash: _, ...pub } = user;
  return pub;
}

export function getUserById(id: string): UserRecord | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserByEmail(email: string): UserRecord | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUser(row) : null;
}

export function authenticateBearer(authHeader: string | undefined): PublicUser | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const verified = verifyToken(match[1].trim());
  if (!verified) return null;
  let user = getUserById(verified.sub);
  // On serverless hosts (e.g. Vercel /tmp), hydrate verified signed-JWT user if DB cold-started
  if (!user && verified.profile) {
    const p = verified.profile;
    const db = getDb();
    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, phone, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      verified.sub,
      verified.email,
      p.name,
      p.phone || "",
      hashPassword(crypto.randomBytes(12).toString("hex")),
      p.diet,
      JSON.stringify(p.allergens || []),
      p.city,
      p.address,
      p.lat,
      p.lng,
      p.budget,
      p.is_eval ? 1 : 0,
      new Date().toISOString()
    );
    user = getUserById(verified.sub);
  }
  return user ? toPublicUser(user) : null;
}

function toProfileClaim(user: UserRecord): TokenProfileClaim {
  return {
    name: user.name,
    phone: user.phone,
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    budget: user.budget,
    is_eval: user.is_eval,
  };
}

export function signupUser(input: {
  email: string;
  password: string;
  name?: string;
  phone?: string;
  diet?: Diet;
  allergens?: string[];
  city?: string;
  address?: string;
  budget?: number;
}): { user: PublicUser; token: string } {
  const db = getDb();
  const existing = getUserByEmail(input.email);
  if (existing) {
    throw new GuardrailError("EMAIL_EXISTS", "An account with this email already exists.", 409);
  }
  const city = input.city && CITY_COORDS[input.city] ? input.city : "Bengaluru";
  const coords = CITY_COORDS[city];
  const id = `U_${crypto.randomBytes(6).toString("hex")}`;
  const now = new Date().toISOString();
  const diet: Diet = input.diet || "veg";
  const allergens = normalizeAllergens(input.allergens);
  const address = input.address?.trim() || coords.defaultAddress;
  const budget = typeof input.budget === "number" && input.budget > 0 ? input.budget : 500;
  const name = input.name?.trim() || input.email.split("@")[0];
  const phone = input.phone?.trim() || "";

  db.prepare(`
    INSERT INTO users (id, email, name, phone, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    name,
    phone,
    hashPassword(input.password),
    diet,
    JSON.stringify(allergens),
    city,
    address,
    coords.lat,
    coords.lng,
    budget,
    now
  );

  const user = getUserById(id)!;
  const token = signToken({ sub: user.id, email: user.email, profile: toProfileClaim(user) });
  return { user: toPublicUser(user), token };
}

export function loginUser(email: string, password: string): { user: PublicUser; token: string } {
  const user = getUserByEmail(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new GuardrailError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }
  const token = signToken({ sub: user.id, email: user.email, profile: toProfileClaim(user) });
  return { user: toPublicUser(user), token };
}

export function createEvalUser(input: {
  diet?: Diet;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  lat?: number;
  lng?: number;
  name?: string;
}): { user: PublicUser; token: string } {
  const db = getDb();
  const city = input.city && CITY_COORDS[input.city] ? input.city : "Bengaluru";
  const coords = CITY_COORDS[city];
  const id = `U_EVAL_${crypto.randomBytes(6).toString("hex")}`;
  const email = `${id.toLowerCase()}@eval.twiggy.local`;
  const diet: Diet = input.diet && ["veg", "jain", "eggetarian", "nonveg"].includes(input.diet) ? input.diet : "nonveg";
  const allergens = normalizeAllergens(input.allergens);
  const budget = typeof input.budget === "number" && input.budget > 0 ? input.budget : 500;
  const lat = typeof input.lat === "number" ? input.lat : coords.lat;
  const lng = typeof input.lng === "number" ? input.lng : coords.lng;
  const address = input.address?.trim() || coords.defaultAddress;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    email,
    input.name || `Eval User (${diet})`,
    hashPassword(crypto.randomBytes(12).toString("hex")),
    diet,
    JSON.stringify(allergens),
    city,
    address,
    lat,
    lng,
    budget,
    now
  );

  const user = getUserById(id)!;
  const token = signToken({ sub: user.id, email: user.email, is_eval: true, profile: toProfileClaim(user) });
  return { user: toPublicUser(user), token };
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    phone?: string;
    diet?: Diet;
    allergens?: string[];
    city?: string;
    address?: string;
    budget?: number;
  }
): PublicUser {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) {
    throw new GuardrailError("USER_NOT_FOUND", "User not found.", 404);
  }
  const city = updates.city && CITY_COORDS[updates.city] ? updates.city : current.city;
  const cityChanged = city !== current.city;
  const coords = CITY_COORDS[city] || CITY_COORDS.Bengaluru;
  const lat = cityChanged ? coords.lat : current.lat;
  const lng = cityChanged ? coords.lng : current.lng;
  const address =
    updates.address !== undefined
      ? updates.address.trim() || coords.defaultAddress
      : cityChanged
        ? coords.defaultAddress
        : current.address;
  const diet: Diet = updates.diet || current.diet;
  const allergens = updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : current.allergens;
  const budget = typeof updates.budget === "number" && updates.budget > 0 ? updates.budget : current.budget;
  const name = updates.name?.trim() || current.name;
  const phone = updates.phone !== undefined ? updates.phone.trim() : current.phone;

  db.prepare(`
    UPDATE users
    SET name = ?, phone = ?, diet = ?, allergens = ?, city = ?, address = ?, lat = ?, lng = ?, budget = ?
    WHERE id = ?
  `).run(name, phone, diet, JSON.stringify(allergens), city, address, lat, lng, budget, userId);

  return toPublicUser(getUserById(userId)!);
}
