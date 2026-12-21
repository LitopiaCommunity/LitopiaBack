import { Controller, Get, INestApplication, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Request } from 'express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { SessionsModule } from '../../models/sessions/sessions.module';
import { SessionsService } from '../../models/sessions/sessions.service';
import { createTestDataSource, ENTITIES } from '../../testing/test-database';
import { createSessionMiddleware } from './session.config';

@Controller('api/auth')
class FakeAuthController {
  @Get('redirect')
  login(@Req() req: Request) {
    (req.session as any).passport = { user: { discordID: '42' } };
    return 'logged in';
  }

  @Get('status')
  status(@Req() req: Request) {
    return { user: (req.session as any).passport?.user ?? null };
  }

  @Get('logout')
  logout(@Req() req: Request) {
    return new Promise((resolve) => req.session.destroy(() => resolve('bye')));
  }
}

/**
 * The session middleware as AppModule builds it, with TypeOrmModule and SessionsModule,
 * on an in-memory Postgres, behind a proxy that ends TLS (as Traefik does).
 */
describe('sessions in the database', () => {
  let dataSource: DataSource;
  let apps: INestApplication[];
  const secret = 's'.repeat(40);

  const startApp = async (env: Record<string, string>) => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => ({ type: 'postgres', entities: ENTITIES }),
          dataSourceFactory: async () => dataSource,
        }),
        SessionsModule,
      ],
      controllers: [FakeAuthController],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', 1);
    app.use(
      createSessionMiddleware(
        new ConfigService(env),
        moduleRef.get(SessionsService).sessionsRepository,
      ),
    );
    await app.init();
    apps.push(app);
    return app;
  };
  const https = (app: INestApplication, path: string, cookie?: string) => {
    const req = request(app.getHttpServer())
      .get(path)
      .set('X-Forwarded-Proto', 'https');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  beforeEach(async () => {
    apps = [];
    dataSource = await createTestDataSource();
    await dataSource.runMigrations();
  });

  // Closing an app also closes the shared database (TypeOrmModule), so only at the end
  afterEach(async () => {
    for (const app of apps) {
      await app.close();
    }
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  });

  it('keeps a user logged in on another instance of the API (a restart)', async () => {
    const env = { PRODUCTION: 'true', SESSION_SECRET: secret };
    const first = await startApp(env);
    const login = await https(first, '/api/auth/redirect').expect(200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    expect(login.headers['set-cookie'][0]).toMatch(/Secure; SameSite=Strict/);

    const second = await startApp(env);
    const status = await https(second, '/api/auth/status', cookie);

    expect(status.body).toEqual({ user: { discordID: '42' } });
  });

  it('logs out for good', async () => {
    const app = await startApp({ PRODUCTION: 'true', SESSION_SECRET: secret });
    const login = await https(app, '/api/auth/redirect');
    const cookie = login.headers['set-cookie'][0].split(';')[0];

    await https(app, '/api/auth/logout', cookie).expect(200);
    const status = await https(app, '/api/auth/status', cookie);

    expect(status.body).toEqual({ user: null });
  });

  it('rejects a cookie signed with another secret', async () => {
    const app = await startApp({ PRODUCTION: 'true', SESSION_SECRET: secret });
    const login = await https(app, '/api/auth/redirect');
    const cookie = login.headers['set-cookie'][0].split(';')[0];

    const other = await startApp({
      PRODUCTION: 'true',
      SESSION_SECRET: 'o'.repeat(40),
    });
    const status = await https(other, '/api/auth/status', cookie);

    expect(status.body).toEqual({ user: null });
  });

  it('does not start in production without SESSION_SECRET', async () => {
    await expect(startApp({ PRODUCTION: 'true' })).rejects.toThrow(
      /SESSION_SECRET is missing/,
    );
  });
});
