import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { db, persist } from "./store.js";
import { CommerceError, normalizeAllergen } from "./commerce.js";
import type { Diet, User } from "./types.js";

export function validateAuthConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  const secret = env.JWT_SECRET?.trim();
  if (env.NODE_ENV === "production" && (!secret || secret.length < 32 || secret === "replace-with-a-random-secret-at-least-32-characters-long")) {
    throw new Error("Production requires a JWT_SECRET of at least 32 characters");
  }
}

const secret = () => {
  validateAuthConfiguration();
  return process.env.JWT_SECRET || "development-only-change-this-secret";
};
export function issueToken(user: User): string {
  return jwt.sign({ sub: user.id }, secret(), { expiresIn: "7d" });
}

export async function createUser(input: { email: string; password?: string; diet: Diet; allergens: string[]; city: string; budget: number }): Promise<User> {
  const email = input.email.trim().toLowerCase();
  if (!email || db().users.some(user => user.email === email)) throw new CommerceError("Email is required or already registered", 409);
  if (!["veg", "jain", "eggetarian", "nonveg"].includes(input.diet)) throw new CommerceError("Invalid diet preference");
  if (!Number.isFinite(input.budget) || input.budget <= 0) throw new CommerceError("Budget must be greater than zero");
  const user: User = {
    id: randomUUID(), email, diet: input.diet, allergens: input.allergens.map(normalizeAllergen),
    city: input.city, budget: input.budget, ...(input.password ? { passwordHash: await bcrypt.hash(input.password, 10) } : {}),
  };
  db().users.push(user);
  await persist();
  return user;
}

export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Bearer token required" });
    return;
  }
  try {
    const payload = jwt.verify(authorization.slice(7), secret());
    if (typeof payload === "string" || !payload.sub) throw new Error("Invalid token payload");
    const user = db().users.find(item => item.id === payload.sub);
    if (!user) throw new Error("User not found");
    res.locals.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function requestUser(res: Response): User {
  return res.locals.user as User;
}

export function publicUser(user: User): Omit<User, "passwordHash"> {
  const { passwordHash: _passwordHash, ...safe } = user;
  return safe;
}

export async function loginUser(email: string, password: string): Promise<User> {
  const user = db().users.find(item => item.email === email.trim().toLowerCase());
  if (!user?.passwordHash || !await bcrypt.compare(password, user.passwordHash)) throw new CommerceError("Invalid email or password", 401);
  return user;
}
