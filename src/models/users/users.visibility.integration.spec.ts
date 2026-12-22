import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { BotUtilityService } from '../../bot/utils/bot-utility.service';
import { createTestDataSource } from '../../testing/test-database';
import { MinecraftUserEntity } from '../minecraft-users/minecraft-user.entity';
import { UserEntity, UserRole } from './user.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { getRepositoryToken } from '@nestjs/typeorm';

/**
 * The member routes over real HTTP, with the real service on an in-memory Postgres.
 * The logged-in user is set from a header in place of the session.
 */
describe('member API: what each visitor sees', () => {
  let dataSource: DataSource;
  let app: INestApplication;

  const PUBLIC_FIELDS = [
    'candidatureAcceptedAt',
    'candidatureProposalAt',
    'discordAvatar',
    'discordID',
    'discordNickname',
    'lastActivity',
    'minecraftUser',
    'role',
  ];
  const accounts: [string, UserRole][] = [
    ['1', UserRole.LITOPIEN],
    ['2', UserRole.REFUSED],
    ['3', UserRole.BAN],
    ['4', UserRole.GHOST],
    ['5', UserRole.CANDIDATE],
    ['6', UserRole.LITOGOD],
  ];

  beforeAll(async () => {
    dataSource = await createTestDataSource();
    await dataSource.runMigrations();
    for (const [discordID, role] of accounts) {
      const minecraftUser = await dataSource
        .getRepository(MinecraftUserEntity)
        .save({
          minecraftUUID: `00000000-0000-0000-0000-00000000000${discordID}`,
          minecraftNickname: `player${discordID}`,
        });
      await dataSource.getRepository(UserEntity).save({
        discordID,
        role,
        discordNickname: `nick${discordID}`,
        candidature: `secret of ${discordID}`,
        discordVoiceTime: 12,
        discordNumberOfInteractions: 3,
        candidatureDiscordMessageID: '99',
        minecraftUser,
      });
    }

    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        UsersService,
        {
          provide: getRepositoryToken(UserEntity),
          useValue: dataSource.getRepository(UserEntity),
        },
        { provide: BotUtilityService, useValue: {} },
        {
          provide: ConfigService,
          useValue: new ConfigService({}),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req, _res, next) => {
      const viewer = req.headers['x-test-viewer'];
      if (viewer) {
        const [discordID, role] = accounts.find(([id]) => id === viewer);
        req.user = { discordID, role };
      }
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await dataSource.destroy();
  });

  const get = (path: string, viewer?: string) => {
    const req = request(app.getHttpServer()).get(path);
    if (viewer) req.set('x-test-viewer', viewer);
    return req.expect(200);
  };
  const ids = (body: { discordID: string }[]) =>
    body.map((user) => user.discordID).sort();
  const candidatures = (body: { discordID: string; candidature?: string }[]) =>
    body
      .filter((user) => user.candidature !== undefined)
      .map((u) => u.discordID);
  const everyRole = Object.values(UserRole)
    .map((role) => `userRoles=${role}`)
    .join('&');

  describe.each([['/api/users'], [`/api/users/by-roles?${everyRole}`]])(
    '%s',
    (path) => {
      it('gives a visitor the public fields of the admitted accounts and candidates', async () => {
        const { body } = await get(path);

        expect(ids(body)).toEqual(['1', '5', '6']);
        for (const user of body) {
          // The candidate ('5') is the only one here whose candidature is not public
          expect(Object.keys(user).sort()).toEqual(
            user.discordID === '5'
              ? PUBLIC_FIELDS
              : ['candidature', ...PUBLIC_FIELDS],
          );
          expect(Object.keys(user.minecraftUser).sort()).toEqual([
            'minecraftNickname',
            'minecraftUUID',
          ]);
        }
      });

      it('shows a visitor the accepted candidatures only', async () => {
        const { body } = await get(path);

        expect(candidatures(body).sort()).toEqual(['1', '6']);
      });

      it('lets an accepted player read the pending candidature too', async () => {
        const { body } = await get(path, '1');

        expect(ids(body)).toEqual(['1', '5', '6']);
        expect(candidatures(body).sort()).toEqual(['1', '5', '6']);
      });

      it.each([
        ['2', ['1', '6']],
        ['4', ['1', '6']],
        ['5', ['1', '5', '6']],
      ])(
        'gives non-member %s the accepted candidatures and their own',
        async (viewer, readable) => {
          const { body } = await get(path, viewer);

          expect(candidatures(body).sort()).toEqual(readable);
        },
      );

      it('shows every account to the staff', async () => {
        const { body } = await get(path, '6');

        expect(ids(body)).toEqual(['1', '2', '3', '4', '5', '6']);
      });
    },
  );

  it('answers a hidden nickname like an unknown one', async () => {
    const hidden = await get('/api/users/by-nickname?nickname=player2');
    const unknown = await get('/api/users/by-nickname?nickname=nobody');

    expect(hidden.text).toBe(unknown.text);
  });

  it('keeps a pending candidature for members and its author', async () => {
    const path = '/api/users/by-nickname?nickname=player5';

    expect((await get(path)).body.candidature).toBeUndefined();
    expect((await get(path, '1')).body.candidature).toBe('secret of 5');
    expect((await get(path, '5')).body.candidature).toBe('secret of 5');
  });
});
