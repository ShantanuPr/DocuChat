import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { HttpError } from "../lib/http.js";

const COOKIE = "docuchat_session";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: "7d" });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.isProd && process.env.COOKIE_SECURE !== "false",
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearSession(res: Response) {
  res.clearCookie(COOKIE, { path: "/" });
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) throw new HttpError(401, "Please log in");
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    if (typeof payload.sub !== "string") throw new Error("bad token");
    req.userId = payload.sub;
    next();
  } catch {
    throw new HttpError(401, "Your session expired, please log in again");
  }
}

// Use inside handlers that sit behind requireAuth so we never fall back to an undefined id.
export function currentUser(req: Request): string {
  if (!req.userId) throw new HttpError(401, "Please log in");
  return req.userId;
}
