import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const SCRYPT_KEYLEN = 64;

/**
 * Hash a plaintext password using a random 16-byte salt and Node's crypto.scryptSync.
 * Format: "<saltHex>:<derivedKeyHex>"
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Constant-time password verification against stored "<saltHex>:<derivedKeyHex>".
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

/**
 * Generate a cryptographically strong hex token for sessions or CSRF protection.
 */
export function generateToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Parse cookies from the HTTP Cookie header without external dependencies.
 */
export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    if (key) result[key] = val;
  }
  return result;
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === 'production';
  const fwdProto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  return req.secure || fwdProto.includes('https');
}

/**
 * Set HttpOnly session cookie. Uses SameSite=None; Secure; Partitioned in HTTPS/proxy
 * environments so embedded preview iframes retain session cookies alongside Bearer tokens.
 */
export function setSessionCookie(res: Response, token: string, req?: Request): void {
  const https = isHttpsRequest(req);
  res.cookie('ss_session', token, {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    partitioned: https,
    path: '/',
    maxAge: 24 * 60 * 60 * 1000,
  });
}

/**
 * Clear the session cookie on logout.
 */
export function clearSessionCookie(res: Response, req?: Request): void {
  const https = isHttpsRequest(req);
  res.clearCookie('ss_session', {
    path: '/',
    sameSite: https ? 'none' : 'lax',
    secure: https,
    partitioned: https,
  });
}

/**
 * Escape a cell value safely for CSV export (prevents formula injection & handles quotes/commas).
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
