import * as express from 'express';
import * as session from 'express-session';
import * as request from 'supertest';
import {
  buildSessionOptions,
  MIN_SESSION_SECRET_LENGTH,
  resolveSessionSecret,
  SESSION_MAX_AGE_MS,
} from './session.config';

const GOOD_SECRET = 'x'.repeat(MIN_SESSION_SECRET_LENGTH);

describe('resolveSessionSecret', () => {
  const logger = () => ({ warn: jest.fn() });

  it('uses SESSION_SECRET when it is long enough', () => {
    expect(resolveSessionSecret(GOOD_SECRET, true, logger())).toBe(GOOD_SECRET);
  });

  it('refuses to start in production without SESSION_SECRET', () => {
    expect(() => resolveSessionSecret(undefined, true, logger())).toThrow(
      /SESSION_SECRET is missing/,
    );
    expect(() => resolveSessionSecret('   ', true, logger())).toThrow(
      /SESSION_SECRET is missing/,
    );
  });

  it('refuses to start in production with a short SESSION_SECRET', () => {
    expect(() => resolveSessionSecret('short', true, logger())).toThrow(
      /SESSION_SECRET is too short/,
    );
  });

  it('falls back to a development secret outside production, with a warning', () => {
    const log = logger();
    const secret = resolveSessionSecret(undefined, false, log);

    expect(secret.length).toBeGreaterThanOrEqual(MIN_SESSION_SECRET_LENGTH);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('accepts a short secret outside production, with a warning', () => {
    const log = logger();

    expect(resolveSessionSecret('short', false, log)).toBe('short');
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});

describe('buildSessionOptions', () => {
  it('keeps the cookie out of JavaScript, strict same-site, for 30 days', () => {
    const { cookie } = buildSessionOptions({
      secret: GOOD_SECRET,
      production: true,
    });

    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: true,
      secure: true,
      maxAge: SESSION_MAX_AGE_MS,
    });
    expect(SESSION_MAX_AGE_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('allows plain HTTP outside production', () => {
    expect(
      buildSessionOptions({ secret: GOOD_SECRET, production: false }).cookie
        .secure,
    ).toBe(false);
  });

  it('does not save sessions of visitors who are not logged in', () => {
    const options = buildSessionOptions({
      secret: GOOD_SECRET,
      production: true,
    });

    expect(options.saveUninitialized).toBe(false);
    expect(options.resave).toBe(false);
  });
});

/** The cookie as express-session really sets it, behind a proxy that ends TLS (Traefik). */
describe('session cookie behind the proxy', () => {
  const app = (trustProxy: boolean) => {
    const server = express();
    if (trustProxy) {
      server.set('trust proxy', 1);
    }
    server.use(
      session(buildSessionOptions({ secret: GOOD_SECRET, production: true })),
    );
    server.get('/api/auth/redirect', (req, res) => {
      (req.session as any).logged = true;
      res.send('ok');
    });
    server.get('/api/auth/status', (req, res) =>
      res.json({ logged: !!(req.session as any).logged }),
    );
    return server;
  };

  it('sets a Secure, HttpOnly, SameSite=Strict cookie for an HTTPS request', async () => {
    const response = await request(app(true))
      .get('/api/auth/redirect')
      .set('X-Forwarded-Proto', 'https');

    const cookie = response.headers['set-cookie'][0];
    expect(cookie).toMatch(/^connect\.sid=/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Strict/);
  });

  it('keeps the user logged in on the next request with that cookie', async () => {
    const server = app(true);
    const login = await request(server)
      .get('/api/auth/redirect')
      .set('X-Forwarded-Proto', 'https');

    const status = await request(server)
      .get('/api/auth/status')
      .set('X-Forwarded-Proto', 'https')
      .set('Cookie', login.headers['set-cookie'][0].split(';')[0]);

    expect(status.body).toEqual({ logged: true });
  });

  it('sets no cookie at all if the proxy is not trusted (why main.ts sets trust proxy)', async () => {
    const response = await request(app(false))
      .get('/api/auth/redirect')
      .set('X-Forwarded-Proto', 'https');

    expect(response.headers['set-cookie']).toBeUndefined();
  });
});
