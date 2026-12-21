import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createPublicKey, generateKeyPairSync } from 'crypto';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { UserEntity, UserRole } from '../../models/users/user.entity';
import { TokenController } from './token.controller';
import { TOKEN_LIFETIME_SECONDS, TokenService } from './token.service';

const encodedKey = (type: 'ec' | 'rsa' = 'ec') => {
  const { privateKey } =
    type === 'ec'
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : generateKeyPairSync('rsa', { modulusLength: 2048 });
  return Buffer.from(
    privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  ).toString('base64');
};

const player = Object.assign(new UserEntity(), {
  discordID: '123456789012345678',
  discordNickname: 'Steve',
  role: UserRole.LITOPIEN,
});

/**
 * The token routes in a real Nest app. `loggedIn` stands for the session and Passport
 * middlewares of AppModule: they set req.user and req.isAuthenticated().
 */
async function startApp(env: Record<string, string>, loggedIn = true) {
  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({})],
    controllers: [TokenController],
    providers: [
      TokenService,
      { provide: ConfigService, useValue: new ConfigService(env) },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.use((req, _res, next) => {
    req.user = loggedIn ? player : undefined;
    req.isAuthenticated = () => loggedIn;
    next();
  });
  await app.init();
  return app;
}

describe('TokenController', () => {
  let app: INestApplication;
  afterEach(() => app?.close());

  describe('with a configured key', () => {
    const env = {
      PRODUCTION: 'true',
      JWT_PRIVATE_KEY: encodedKey(),
      JWT_ISSUER: 'https://litopia.test',
    };

    const issue = async (audience = 'archive') => {
      const res = await request(app.getHttpServer())
        .get('/api/auth/token')
        .query({ audience })
        .expect(200);
      const jwks = await request(app.getHttpServer())
        .get('/api/.well-known/jwks.json')
        .expect(200);
      return { body: res.body, headers: res.headers, jwk: jwks.body.keys[0] };
    };

    beforeEach(async () => {
      app = await startApp(env);
    });

    it('signs a token that verifies with the public key of the JWKS', async () => {
      const { body, jwk } = await issue('archive');
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });

      const claims = jwt.verify(body.token, publicKey, {
        algorithms: ['ES256'],
        audience: 'archive',
        issuer: 'https://litopia.test',
      }) as jwt.JwtPayload;

      expect(claims).toMatchObject({
        iss: 'https://litopia.test',
        aud: 'archive',
        sub: player.discordID,
        name: 'Steve',
        role: UserRole.LITOPIEN,
      });
      expect(claims.exp - claims.iat).toBe(TOKEN_LIFETIME_SECONDS);
      expect(body.expiresIn).toBe(600);
    });

    it('names its key in the header (kid) and publishes it as a signing key', async () => {
      const { body, jwk } = await issue();

      const { header } = jwt.decode(body.token, { complete: true });
      expect(header).toMatchObject({ alg: 'ES256', kid: jwk.kid });
      expect(jwk).toMatchObject({
        kty: 'EC',
        crv: 'P-256',
        use: 'sig',
        alg: 'ES256',
      });
      expect(jwk.d).toBeUndefined();
    });

    it('gives tokens that expire after 10 minutes', async () => {
      const { body, jwk } = await issue();
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
      const { iat } = jwt.decode(body.token) as jwt.JwtPayload;

      expect(() =>
        jwt.verify(body.token, publicKey, {
          algorithms: ['ES256'],
          clockTimestamp: iat + TOKEN_LIFETIME_SECONDS + 1,
        }),
      ).toThrow(jwt.TokenExpiredError);
    });

    it('gives tokens another service refuses (audience)', async () => {
      const { body, jwk } = await issue('archive');
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });

      expect(() =>
        jwt.verify(body.token, publicKey, {
          algorithms: ['ES256'],
          audience: 'elytra',
        }),
      ).toThrow(/audience invalid/);
    });

    it('refuses an audience outside the allowed list', async () => {
      await request(app.getHttpServer())
        .get('/api/auth/token')
        .query({ audience: 'somewhere-else' })
        .expect(400);
      await request(app.getHttpServer()).get('/api/auth/token').expect(400);
    });

    it('is never cached', async () => {
      const { headers } = await issue();
      expect(headers['cache-control']).toBe('no-store');
    });
  });

  it('answers 401 without a session', async () => {
    app = await startApp({ JWT_PRIVATE_KEY: encodedKey() }, false);

    await request(app.getHttpServer())
      .get('/api/auth/token')
      .query({ audience: 'archive' })
      .expect(401);
  });

  it('starts without a key in production, and answers 503', async () => {
    app = await startApp({ PRODUCTION: 'true' });

    await request(app.getHttpServer())
      .get('/api/auth/token')
      .query({ audience: 'archive' })
      .expect(503);
    await request(app.getHttpServer())
      .get('/api/.well-known/jwks.json')
      .expect(503);
  });

  it('answers 503 when the key is not an EC P-256 key', async () => {
    app = await startApp({
      PRODUCTION: 'true',
      JWT_PRIVATE_KEY: encodedKey('rsa'),
    });

    await request(app.getHttpServer())
      .get('/api/.well-known/jwks.json')
      .expect(503);
  });

  it('answers 503 when the key is not readable', async () => {
    app = await startApp({ PRODUCTION: 'true', JWT_PRIVATE_KEY: 'not-a-key' });

    await request(app.getHttpServer())
      .get('/api/.well-known/jwks.json')
      .expect(503);
  });

  it('uses a throwaway key outside production', async () => {
    app = await startApp({ PRODUCTION: 'false' });

    const jwks = await request(app.getHttpServer())
      .get('/api/.well-known/jwks.json')
      .expect(200);
    expect(jwks.body.keys).toHaveLength(1);
  });

  it('keeps the same kid for the same key', async () => {
    const key = encodedKey();
    app = await startApp({ JWT_PRIVATE_KEY: key });
    const first = await request(app.getHttpServer()).get(
      '/api/.well-known/jwks.json',
    );
    await app.close();
    app = await startApp({ JWT_PRIVATE_KEY: key });
    const second = await request(app.getHttpServer()).get(
      '/api/.well-known/jwks.json',
    );

    expect(second.body.keys[0].kid).toBe(first.body.keys[0].kid);
  });
});
