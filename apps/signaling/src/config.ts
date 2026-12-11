import { randomBytes } from "node:crypto";

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got ${raw}`);
  }
  return value;
}

export const config = {
  host: process.env["HOST"] ?? "0.0.0.0",
  port: intFromEnv("PORT", 8080),
  logLevel: process.env["LOG_LEVEL"] ?? "info",

  /**
   * Salt for hashing client IPs into local room ids.
   *
   * Left unset, a fresh salt is generated per boot: local room ids then change
   * on restart, which costs nothing (clients re-register) and means a dump of
   * server memory cannot be correlated with addresses from a previous run.
   * Set it explicitly only if room stability across restarts matters more.
   */
  ipSalt: process.env["IP_SALT"] ?? randomBytes(32).toString("hex"),

  /** Hard cap on simultaneous connections, to stay inside the free tier. */
  maxConnections: intFromEnv("MAX_CONNECTIONS", 2000),

  /** Messages a single connection may send per rate-limit window. */
  rateLimitMessages: intFromEnv("RATE_LIMIT_MESSAGES", 120),
  rateLimitWindowMs: intFromEnv("RATE_LIMIT_WINDOW_MS", 10_000),
} as const;

export type Config = typeof config;
