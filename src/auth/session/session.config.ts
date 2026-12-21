import { Logger } from '@nestjs/common';
import { SessionOptions, Store } from 'express-session';

/** A user stays logged in for 30 days (with 60 s they were logged out a minute after logging in). */
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_SESSION_SECRET_LENGTH = 32;
/** Expired sessions removed from the database each time a session is saved (connect-typeorm). */
export const SESSION_CLEANUP_LIMIT = 100;

const DEV_SESSION_SECRET =
  'litopia-development-session-secret-not-for-production';

/**
 * The secret that signs the session cookie, from SESSION_SECRET.
 * In production a missing or short secret stops the app: anyone knowing it could forge a session.
 * Elsewhere a development value is used, with a warning.
 */
export function resolveSessionSecret(
  secret: string | undefined,
  production: boolean,
  logger: Pick<Logger, 'warn'> = new Logger('Session'),
): string {
  const value = secret?.trim() ?? '';
  if (value.length >= MIN_SESSION_SECRET_LENGTH) {
    return value;
  }
  if (production) {
    throw new Error(
      `SESSION_SECRET is ${
        value ? 'too short' : 'missing'
      }: in production it must be at least ` +
        `${MIN_SESSION_SECRET_LENGTH} characters long (for example: openssl rand -base64 48).`,
    );
  }
  if (value) {
    logger.warn(
      `SESSION_SECRET is shorter than ${MIN_SESSION_SECRET_LENGTH} characters: accepted outside production only.`,
    );
    return value;
  }
  logger.warn(
    'SESSION_SECRET is not set: using a development secret (refused in production).',
  );
  return DEV_SESSION_SECRET;
}

/**
 * Options of express-session.
 * The cookie is only read by the browser (never by the site's JavaScript) and, in production,
 * only sent over HTTPS: TLS ends at Traefik, so main.ts trusts the proxy's X-Forwarded-Proto,
 * without which express-session would never set a `secure` cookie.
 * `sameSite: true` (strict) and the 30 days are unchanged: the cookie is set on the Discord
 * redirect, then only read by same-origin requests from litopia.fr (/api/auth/status).
 */
export function buildSessionOptions(params: {
  secret: string;
  production: boolean;
  store?: Store;
}): SessionOptions {
  return {
    store: params.store,
    secret: params.secret,
    saveUninitialized: false,
    resave: false,
    cookie: {
      sameSite: true,
      httpOnly: true,
      secure: params.production,
      maxAge: SESSION_MAX_AGE_MS,
    },
  };
}
