import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { get, IncomingMessage } from 'http';
import { AddressInfo, connect } from 'net';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { createSessionMiddleware } from '../auth/session/session.config';
import { createTypeOrmOptions } from '../database/typeorm-options';
import { MinecraftUserEntity } from '../models/minecraft-users/minecraft-user.entity';
import { SessionEntity } from '../models/sessions/session.entity';
import { SessionsModule } from '../models/sessions/sessions.module';
import { SessionsService } from '../models/sessions/sessions.service';
import { UserEntity, UserRole } from '../models/users/user.entity';
import { FakeGameServer, waitFor } from '../testing/fake-game-server';
import { createTestDataSource } from '../testing/test-database';
import { SseMessage, SseParser } from './client/sse-parser';
import { GameServerModule } from './game-server.module';
import { GameServerService } from './game-server.service';
import { PlayerAccountsService } from './player-accounts.service';
import * as statsChanges from './player-stats-changes';
import { PlayerStatsRecorder } from './player-stats.recorder';
import { PlayerStatsStore } from './player-stats.store';

const WORLD = 'LitopiaS9';
const MEMBER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const BANNED = '33333333-3333-4333-8333-333333333333';

/** An EventSource that keeps what it receives, except the pings. */
class Browser {
  readonly messages: SseMessage[] = [];
  response: IncomingMessage;
  closed = false;

  async open(url: string, headers = {}) {
    const parser = new SseParser();
    await new Promise<void>((resolve, reject) => {
      get(url, { headers }, (response) => {
        this.response = response;
        response.on('data', (chunk) =>
          this.messages.push(...parser.push(chunk)),
        );
        response.on('close', () => (this.closed = true));
        response.on('error', () => undefined);
        resolve();
      }).on('error', reject);
    });
    return this;
  }

  get values() {
    return this.messages.map((message) => JSON.parse(message.data));
  }

  leave() {
    this.response.destroy();
  }
}

/**
 * From the event stream of the game server to the browser: real HTTP on both sides, the session
 * middleware of the site, and an in-memory Postgres.
 */
describe('game server', () => {
  let gameServer: FakeGameServer;
  let dataSource: DataSource;
  let app: INestApplication;
  let baseUrl: string;
  let browsers: Browser[];

  const now = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
  const hello = (players: string[] = []) =>
    gameServer.send('hello', {
      protocol: 1,
      world: WORLD,
      minecraftVersion: '26.4.1',
      maxPlayers: 20,
      players: players.map((uuid) => ({ uuid, name: 'Alix', joinedAt: now() })),
    });
  const sendJoin = (uuid: string) =>
    gameServer.send('player-join', {
      uuid,
      name: 'Alix',
      at: now(),
      online: 1,
      maxPlayers: 20,
    });
  const sendLeave = (uuid: string) =>
    gameServer.send('player-leave', {
      uuid,
      name: 'Alix',
      at: now(),
      online: 0,
      maxPlayers: 20,
    });
  const sendStats = (uuid: string, stone: number, changes = {}) =>
    gameServer.send('player-stats', {
      uuid,
      name: 'Alix',
      reason: 'join',
      online: true,
      at: now(),
      world: WORLD,
      stats: {
        'minecraft:mined': { 'minecraft:stone': stone, 'minecraft:dirt': 1 },
        'minecraft:custom': {
          'minecraft:walk_one_cm': 100,
          'minecraft:swim_one_cm': 20,
          'minecraft:play_time': 400,
          'minecraft:deaths': 3,
          'minecraft:jump': 9,
        },
      },
      ...changes,
    });
  /** Like the version 2.0 of the mod, unless `stats` is among the changes. */
  const sendLive = (uuid: string, blocksMined: number, changes = {}) =>
    gameServer.send('player-live', {
      uuid,
      at: now(),
      distanceCm: 5000,
      blocksMined,
      playTimeTicks: 500,
      ...changes,
    });

  const startApp = async (env: Record<string, string>) => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => createTypeOrmOptions(new ConfigService({})),
          dataSourceFactory: async () => dataSource,
        }),
        SessionsModule,
        GameServerModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(new ConfigService(env))
      .compile();
    app = moduleRef.createNestApplication();
    app.use(
      createSessionMiddleware(
        new ConfigService({ SESSION_SECRET: 's'.repeat(40) }),
        moduleRef.get(SessionsService).sessionsRepository,
      ),
    );
    app.use((req, _res, next) => {
      const role = req.headers['x-test-role'];
      if (role) {
        req.user = { discordID: '99', role };
      }
      next();
    });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  };
  const startConnected = async () => {
    await startApp({
      GAME_SERVER_URL: `${gameServer.url}/`,
      GAME_SERVER_TOKEN: gameServer.token,
    });
    await waitFor(() => service().getPlayers().serverOnline);
  };

  const service = () => app.get(GameServerService);
  const getJson = (path: string) => request(baseUrl).get(path);
  const openStream = async (path: string, headers = {}) => {
    const browser = await new Browser().open(`${baseUrl}${path}`, headers);
    browsers.push(browser);
    return browser;
  };
  const statsPath = (uuid: string) => `/api/minecraft-users/${uuid}/stats`;
  const isSaved = async (uuid: string) =>
    (await app.get(PlayerStatsStore).findWorlds(uuid)).length > 0;
  const addAccount = async (
    discordID: string,
    uuid: string,
    role: UserRole,
  ) => {
    const minecraftUser = await dataSource
      .getRepository(MinecraftUserEntity)
      .save({ minecraftUUID: uuid, minecraftNickname: 'Alix' });
    await dataSource.getRepository(UserEntity).save({
      discordID,
      discordNickname: 'alix',
      role,
      minecraftUser,
      lastActivity: new Date('2026-01-01T00:00:00Z'),
    });
  };
  const lastActivity = async (discordID: string) => {
    const user = await dataSource
      .getRepository(UserEntity)
      .findOneBy({ discordID });
    return user.lastActivity.getTime();
  };

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    browsers = [];
    dataSource = await createTestDataSource();
    await dataSource.runMigrations();
    gameServer = new FakeGameServer();
    gameServer.onSubscribe = () => hello();
    await gameServer.start();
  });

  afterEach(async () => {
    browsers.forEach((browser) => browser.leave());
    await app.close();
    await gameServer.stop();
    jest.restoreAllMocks();
  });

  describe('switched off', () => {
    it.each([
      [{}],
      [{ GAME_SERVER_URL: 'http://127.0.0.1:1', GAME_SERVER_TOKEN: ' ' }],
      [{ GAME_SERVER_URL: 'not a url', GAME_SERVER_TOKEN: 'token' }],
      [{ GAME_SERVER_URL: 'http://127.0.0.1:1', GAME_SERVER_TOKEN: 'to\nken' }],
    ])('with %j: one message, and the API still answers', async (env) => {
      await startApp(env);

      const { body } = await getJson('/api/game-server/players').expect(200);

      expect(body).toMatchObject({
        serverOnline: false,
        online: 0,
        max: null,
        players: [],
      });
      const warnings = (Logger.prototype.warn as jest.Mock).mock.calls.filter(
        ([message]) => String(message).includes('Minecraft server'),
      );
      expect(warnings).toHaveLength(1);
      await getJson(statsPath(MEMBER)).expect(404);
    });
  });

  describe('connected players', () => {
    it('gives the list, and follows it live', async () => {
      gameServer.onSubscribe = () => hello([MEMBER]);
      await startConnected();
      const browser = await openStream('/api/game-server/players/stream');
      await waitFor(() => browser.messages.length === 1);

      sendJoin(STRANGER);
      await waitFor(() => browser.messages.length === 2);
      sendLeave(MEMBER);
      await waitFor(() => browser.messages.length === 3);

      expect(browser.messages.map((message) => message.event)).toEqual([
        'players',
        'players',
        'players',
      ]);
      expect(browser.values.map((value) => value.online)).toEqual([1, 2, 1]);
      const { body } = await getJson('/api/game-server/players').expect(200);
      expect(body).toEqual(browser.values[2]);
      expect(body).toEqual({
        serverOnline: true,
        online: 1,
        max: 20,
        updatedAt: expect.any(String),
        players: [
          {
            minecraftUUID: STRANGER,
            minecraftNickname: 'Alix',
            joinedAt: expect.any(String),
            guest: true,
          },
        ],
      });
    });

    it('says when the game server is cut, and comes back', async () => {
      gameServer.onSubscribe = () => {
        hello([MEMBER]);
        sendStats(MEMBER, 5, { reason: 'sync' });
      };
      await startConnected();
      const players = await openStream('/api/game-server/players/stream');
      const stats = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => players.messages.length === 1);
      await waitFor(() => stats.messages.length === 1);

      gameServer.dropSubscribers();

      await waitFor(() => players.messages.length === 2);
      expect(players.values[1]).toMatchObject({
        serverOnline: false,
        online: 0,
        players: [],
      });
      await waitFor(() => stats.messages.length === 2);
      expect(stats.values[1]).toMatchObject({ online: false, blocksMined: 6 });

      await waitFor(() => players.messages.length === 3);
      expect(players.values[2]).toMatchObject({
        serverOnline: true,
        online: 1,
      });
      await waitFor(() => stats.messages.length === 3);
      expect(stats.values[2]).toMatchObject({ online: true });
    });

    it('sends headers that keep proxies from buffering', async () => {
      await startConnected();
      const { response } = await openStream('/api/game-server/players/stream');

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/event-stream');
      expect(response.headers['cache-control']).toContain('no-cache');
      expect(response.headers['cache-control']).toContain('no-transform');
      expect(response.headers['x-accel-buffering']).toBe('no');
      expect(response.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('statistics', () => {
    it('saves everything when a player joins, and moves the last activity', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      await startConnected();
      const before = Date.now();

      sendJoin(MEMBER);
      sendStats(MEMBER, 12);
      await waitFor(() => isSaved(MEMBER));

      const { body } = await getJson(statsPath(MEMBER)).expect(200);
      expect(body).toEqual({
        minecraftUUID: MEMBER,
        minecraftNickname: 'Alix',
        world: WORLD,
        worlds: [WORLD],
        online: true,
        vitals: null,
        lastSeenAt: expect.any(String),
        updatedAt: expect.any(String),
        summary: {
          distanceCm: 120,
          blocksMined: 13,
          playTimeTicks: 400,
          deaths: 3,
          mobKills: 0,
          playerKills: 0,
          jumps: 9,
        },
        stats: {
          'minecraft:mined': { 'minecraft:stone': 12, 'minecraft:dirt': 1 },
          'minecraft:custom': {
            'minecraft:walk_one_cm': 100,
            'minecraft:swim_one_cm': 20,
            'minecraft:play_time': 400,
            'minecraft:deaths': 3,
            'minecraft:jump': 9,
          },
        },
      });
      await waitFor(async () => (await lastActivity('1')) >= before);
      expect(await lastActivity('1')).toBeLessThanOrEqual(Date.now());
    });

    it('follows every statistic live, without writing each value', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12);
      await waitFor(() => isSaved(MEMBER));
      await app.get(PlayerStatsRecorder).flush();
      const activity = await lastActivity('1');
      const store = app.get(PlayerStatsStore);
      const saveSnapshot = jest.spyOn(store, 'saveSnapshot');

      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);
      sendLive(MEMBER, 14, {
        stats: {
          'minecraft:mined': { 'minecraft:stone': 13 },
          'minecraft:custom': { 'minecraft:jump': 10 },
        },
      });
      sendLive(MEMBER, 15, {
        stats: {
          'minecraft:mined': { 'minecraft:sand': 1 },
          'minecraft:custom': {
            'minecraft:deaths': 4,
            'minecraft:mob_kills': 2,
            'minecraft:player_kills': 1,
          },
          'minecraft:killed': { 'minecraft:zombie': 2 },
        },
      });
      await waitFor(() => browser.messages.length === 3);

      const custom = {
        'minecraft:walk_one_cm': 100,
        'minecraft:swim_one_cm': 20,
        'minecraft:play_time': 400,
        'minecraft:deaths': 3,
        'minecraft:jump': 9,
      };
      const first = browser.values[0];
      expect(first).toMatchObject({ blocksMined: 13, deaths: 3, jumps: 9 });
      expect(first.stats).toEqual({
        'minecraft:mined': { 'minecraft:stone': 12, 'minecraft:dirt': 1 },
        'minecraft:custom': custom,
      });
      expect(browser.values[1].stats).toEqual({
        'minecraft:mined': { 'minecraft:stone': 13 },
        'minecraft:custom': { 'minecraft:jump': 10 },
      });
      const summary = {
        distanceCm: 5000,
        blocksMined: 15,
        playTimeTicks: 500,
        deaths: 4,
        mobKills: 2,
        playerKills: 1,
        jumps: 10,
      };
      expect(browser.values[2]).toEqual({
        minecraftUUID: MEMBER,
        world: WORLD,
        online: true,
        at: expect.any(String),
        vitals: null,
        ...summary,
        stats: {
          'minecraft:mined': { 'minecraft:sand': 1 },
          'minecraft:custom': {
            'minecraft:deaths': 4,
            'minecraft:mob_kills': 2,
            'minecraft:player_kills': 1,
          },
        },
      });

      const stats = {
        'minecraft:mined': {
          'minecraft:stone': 13,
          'minecraft:dirt': 1,
          'minecraft:sand': 1,
        },
        'minecraft:custom': {
          ...custom,
          'minecraft:deaths': 4,
          'minecraft:jump': 10,
          'minecraft:mob_kills': 2,
          'minecraft:player_kills': 1,
        },
        'minecraft:killed': { 'minecraft:zombie': 2 },
      };
      const { body } = await getJson(statsPath(MEMBER)).expect(200);
      expect(body).toMatchObject({ online: true, summary });
      expect(body.stats).toEqual(stats);

      expect(saveSnapshot).not.toHaveBeenCalled();
      await app.get(PlayerStatsRecorder).flush();
      expect(saveSnapshot).toHaveBeenCalledTimes(1);
      const saved = await store.findStats(MEMBER, WORLD);
      expect(saved.blocksMined).toBe(15);
      expect(saved.stats).toEqual(stats);
      expect(await lastActivity('1')).toBe(activity);
    });

    it('shows health and armor while the player is connected, never after', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12, { health: 20, maxHealth: 20, armor: 0 });
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      const hurt = { health: 7.5, maxHealth: 20, armor: 8 };
      sendLive(MEMBER, 13, hurt);
      await waitFor(() => browser.messages.length === 2);
      const playing = await getJson(statsPath(MEMBER)).expect(200);

      sendStats(MEMBER, 12, { ...hurt, reason: 'leave', online: false });
      sendLeave(MEMBER);
      await waitFor(() => browser.messages.length === 3);
      const gone = await getJson(statsPath(MEMBER)).expect(200);

      expect(browser.values.map((value) => value.vitals)).toEqual([
        { health: 20, maxHealth: 20, armor: 0 },
        hurt,
        null,
      ]);
      expect(playing.body.vitals).toEqual(hurt);
      expect(gone.body.vitals).toBeNull();
    });

    it('forgets health and armor when the game server is cut', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12, { health: 20, maxHealth: 20, armor: 0 });
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      gameServer.dropSubscribers();

      await waitFor(() => browser.messages.length === 2);
      expect(browser.values[1]).toMatchObject({ online: false, vitals: null });
    });

    it('still works with a mod that only sends the totals live', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12);
      await waitFor(() => isSaved(MEMBER));
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      sendLive(MEMBER, 16);
      await waitFor(() => browser.messages.length === 2);
      sendStats(MEMBER, 20, { reason: 'leave', online: false });
      await waitFor(() => browser.messages.length === 3);

      expect(browser.values[1]).toMatchObject({ blocksMined: 16, jumps: 9 });
      expect(browser.values[1].stats).toEqual({});
      expect(browser.values[2].stats).toEqual({
        'minecraft:mined': { 'minecraft:stone': 20 },
      });
    });

    it('loses no change when the clock of the game server goes back', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12);
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      sendLive(MEMBER, 14, {
        at: now(-60_000),
        stats: { 'minecraft:mined': { 'minecraft:stone': 13 } },
      });
      await waitFor(() => browser.messages.length === 2);

      const [before, after] = browser.values;
      expect(after.stats['minecraft:mined']['minecraft:stone']).toBe(13);
      expect(after.at).toBe(before.at);
    });

    it('starts again from everything in a new world', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 12, { world: 'LitopiaS8' });
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      // Without the full statistics of the new world, these changes mean nothing
      sendLive(MEMBER, 1, {
        stats: { 'minecraft:mined': { 'minecraft:stone': 1 } },
      });
      sendStats(MEMBER, 12);
      sendLive(MEMBER, 14, {
        stats: { 'minecraft:mined': { 'minecraft:stone': 13 } },
      });
      await waitFor(() => browser.messages.length === 3);
      await app.get(PlayerStatsRecorder).flush();

      const [previous, entered, played] = browser.values;
      expect(previous.world).toBe('LitopiaS8');
      expect(entered.world).toBe(WORLD);
      expect(entered.stats).toEqual(previous.stats);
      expect(played.stats).toEqual({
        'minecraft:mined': { 'minecraft:stone': 13 },
      });
      const stoneIn = async (world: string) => {
        const { body } = await getJson(`${statsPath(MEMBER)}?world=${world}`);
        return body.stats['minecraft:mined']['minecraft:stone'];
      };
      expect(await stoneIn('LitopiaS8')).toBe(12);
      expect(await stoneIn(WORLD)).toBe(13);
    });

    it('takes in the players who left while the API was off', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      const leftAt = now(-3_600_000);
      gameServer.onSubscribe = () => {
        hello();
        sendStats(MEMBER, 7, { reason: 'sync', online: false, at: leftAt });
      };
      await startConnected();
      await waitFor(() => isSaved(MEMBER));
      await app.get(PlayerStatsRecorder).flush();

      expect(await lastActivity('1')).toBe(Date.parse(leftAt));
      const { body } = await getJson(statsPath(MEMBER)).expect(200);
      expect(body).toMatchObject({ online: false, lastSeenAt: leftAt });
    });

    it('gives the saved values of a player who is not connected', async () => {
      await startConnected();
      await app.get(PlayerStatsStore).saveSnapshot({
        uuid: STRANGER,
        name: 'Old',
        world: 'LitopiaS8',
        at: new Date('2025-05-05T05:05:05Z'),
        stats: {
          'minecraft:custom': { 'minecraft:jump': 7 },
          'minecraft:used': { 'minecraft:bread': 1 },
        },
        totals: { distanceCm: 5_000_000_000, blocksMined: 2, playTimeTicks: 3 },
      });
      const findLastStats = jest.spyOn(
        app.get(PlayerStatsStore),
        'findLastStats',
      );

      const browser = await openStream(`${statsPath(STRANGER)}/stream`);
      await waitFor(() => browser.messages.length === 1);

      expect(browser.values[0]).toEqual({
        minecraftUUID: STRANGER,
        world: 'LitopiaS8',
        online: false,
        at: '2025-05-05T05:05:05.000Z',
        vitals: null,
        distanceCm: 5_000_000_000,
        blocksMined: 2,
        playTimeTicks: 3,
        deaths: 0,
        mobKills: 0,
        playerKills: 0,
        jumps: 7,
        stats: { 'minecraft:custom': { 'minecraft:jump': 7 } },
      });

      // Then comes back: everything again, from the game server and no longer from the database
      sendJoin(STRANGER);
      sendStats(STRANGER, 12);
      await waitFor(() => browser.messages.length === 2);
      expect(Object.keys(browser.values[1].stats)).toHaveLength(2);
      expect(browser.values[1]).toMatchObject({ world: WORLD, jumps: 9 });
      expect(findLastStats).toHaveBeenCalledTimes(1);
    });

    it('chooses the world', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 1, { world: 'LitopiaS8', at: now(-1_000) });
      sendStats(MEMBER, 2);
      await waitFor(
        async () =>
          (await getJson(statsPath(MEMBER))).body.worlds?.length === 2,
      );

      const current = await getJson(statsPath(MEMBER)).expect(200);
      const previous = await getJson(`${statsPath(MEMBER)}?world=LitopiaS8`);

      expect(current.body.world).toBe(WORLD);
      expect(current.body.summary.blocksMined).toBe(3);
      expect(previous.body.world).toBe('LitopiaS8');
      expect(previous.body.summary.blocksMined).toBe(2);
      await getJson(`${statsPath(MEMBER)}?world=Nowhere`).expect(404);
      await getJson(`${statsPath(MEMBER)}?world=a&world=b`).expect(400);
      await getJson(`${statsPath(MEMBER)}?world=%00`).expect(400);
    });

    it('accepts capital letters, refuses what is not a uuid', async () => {
      await startConnected();
      const uuid = 'abcdefab-1111-4111-8111-111111111111';
      sendJoin(uuid);
      sendStats(uuid, 1);
      await waitFor(() => isSaved(uuid.toUpperCase()));

      await getJson(statsPath('nobody')).expect(400);
      await getJson(`${statsPath('nobody')}/stream`).expect(400);
    });

    it('waits for the first visit of an unknown player', async () => {
      await startConnected();
      await getJson(statsPath(STRANGER)).expect(404);
      const browser = await openStream(`${statsPath(STRANGER)}/stream`);
      expect(browser.response.statusCode).toBe(200);

      sendJoin(STRANGER);
      sendStats(STRANGER, 1);

      await waitFor(() => browser.messages.length === 1);
      expect(browser.values[0].blocksMined).toBe(2);
    });
  });

  it('hides the statistics of a hidden account, except from the staff', async () => {
    await addAccount('3', BANNED, UserRole.BAN);
    await startConnected();
    sendJoin(BANNED);
    sendStats(BANNED, 1);
    await app.get(PlayerStatsRecorder).flush();
    await waitFor(() => service().getLivePlayer(BANNED) !== undefined);
    await app.get(PlayerStatsRecorder).flush();

    const hidden = await getJson(statsPath(BANNED)).expect(404);
    const unknown = await getJson(statsPath(STRANGER)).expect(404);
    expect(hidden.body).toEqual(unknown.body);
    const stream = await getJson(`${statsPath(BANNED)}/stream`).expect(404);
    expect(stream.headers['content-type']).toContain('application/json');
    await getJson(statsPath(BANNED))
      .set('x-test-role', UserRole.LITOPIEN)
      .expect(404);

    await getJson(statsPath(BANNED))
      .set('x-test-role', UserRole.LITOGOD)
      .expect(200);
  });

  describe('hidden accounts among the connected players', () => {
    const STAFF_HEADERS = { 'x-test-role': UserRole.LITOGOD };
    const playersPath = '/api/game-server/players';
    const uuids = (list: any) =>
      list.players.map((player) => player.minecraftUUID);
    const setRole = (discordID: string, role: UserRole) =>
      dataSource.getRepository(UserEntity).update({ discordID }, { role });

    it('are only listed and counted for the staff', async () => {
      await addAccount('3', BANNED, UserRole.GHOST);
      gameServer.onSubscribe = () => hello([MEMBER, BANNED]);
      await startConnected();

      const visitor = await getJson(playersPath).expect(200);
      const staff = await getJson(playersPath).set(STAFF_HEADERS).expect(200);

      expect(visitor.body.online).toBe(1);
      expect(uuids(visitor.body)).toEqual([MEMBER]);
      expect(staff.body.online).toBe(2);
      expect(uuids(staff.body)).toEqual([MEMBER, BANNED]);
    });

    it('come and go without a word to the visitors', async () => {
      await addAccount('3', BANNED, UserRole.BAN);
      await startConnected();
      const visitor = await openStream(`${playersPath}/stream`);
      const staff = await openStream(`${playersPath}/stream`, STAFF_HEADERS);
      await waitFor(() => visitor.messages.length === 1);
      await waitFor(() => staff.messages.length === 1);

      sendJoin(BANNED);
      sendLeave(BANNED);
      sendJoin(MEMBER);
      await waitFor(() => staff.messages.length === 4);
      await waitFor(() => visitor.messages.length === 2);

      expect(uuids(staff.values[1])).toEqual([BANNED]);
      expect(uuids(visitor.values[1])).toEqual([MEMBER]);
    });

    it('disappear from the open streams when the role changes', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      gameServer.onSubscribe = () => {
        hello([MEMBER]);
        sendStats(MEMBER, 5, { reason: 'sync' });
      };
      await startConnected();
      const streamPath = `${statsPath(MEMBER)}/stream`;
      const players = await openStream(`${playersPath}/stream`);
      const visitor = await openStream(streamPath);
      const staff = await openStream(streamPath, STAFF_HEADERS);
      await waitFor(() => players.messages.length === 1);
      await waitFor(() => visitor.messages.length === 1);
      await waitFor(() => staff.messages.length === 1);

      await setRole('1', UserRole.BAN);
      await app.get(PlayerAccountsService).refresh();
      sendLive(MEMBER, 77);

      await waitFor(() => visitor.closed);
      await waitFor(() => players.messages.length === 2);
      await waitFor(() => staff.messages.length === 2);
      expect(visitor.messages).toHaveLength(1);
      expect(players.values[1]).toMatchObject({ online: 0, players: [] });
      expect(staff.values[1].blocksMined).toBe(77);
      await getJson(streamPath).expect(404);

      await setRole('1', UserRole.LITOPIEN);
      await app.get(PlayerAccountsService).refresh();
      await waitFor(() => players.messages.length === 3);
      expect(uuids(players.values[2])).toEqual([MEMBER]);
    });

    it('stay hidden when the database can no longer be read', async () => {
      await addAccount('3', BANNED, UserRole.BAN);
      gameServer.onSubscribe = () => hello([BANNED]);
      await startConnected();
      jest
        .spyOn(app.get(PlayerStatsStore), 'findAccounts')
        .mockRejectedValue(new Error('database down'));

      await app.get(PlayerAccountsService).refresh();

      const { body } = await getJson(playersPath).expect(200);
      expect(body).toMatchObject({ serverOnline: true, online: 0 });
    });
  });

  describe('guests among the connected players', () => {
    const STAFF_HEADERS = { 'x-test-role': UserRole.LITOGOD };
    const playersPath = '/api/game-server/players';
    const guests = (list: any) =>
      Object.fromEntries(
        list.players.map((player) => [player.minecraftUUID, player.guest]),
      );

    it('are the players without an account, hidden ones included', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      await addAccount('3', BANNED, UserRole.BAN);
      gameServer.onSubscribe = () => hello([MEMBER, STRANGER, BANNED]);
      await startConnected();

      const visitor = await getJson(playersPath).expect(200);
      const staff = await getJson(playersPath).set(STAFF_HEADERS).expect(200);

      expect(guests(visitor.body)).toEqual({
        [MEMBER]: false,
        [STRANGER]: true,
      });
      expect(guests(staff.body)).toEqual({
        [MEMBER]: false,
        [STRANGER]: true,
        [BANNED]: false,
      });
    });

    it('are no longer guests once their account is created', async () => {
      gameServer.onSubscribe = () => hello([STRANGER]);
      await startConnected();
      const visitor = await openStream(`${playersPath}/stream`);
      const staff = await openStream(`${playersPath}/stream`, STAFF_HEADERS);
      await waitFor(() => visitor.messages.length === 1);
      await waitFor(() => staff.messages.length === 1);

      await addAccount('2', STRANGER, UserRole.CANDIDATE);
      await app.get(PlayerAccountsService).refresh();
      await waitFor(() => visitor.messages.length === 2);
      await waitFor(() => staff.messages.length === 2);

      for (const { values } of [visitor, staff]) {
        expect(guests(values[0])).toEqual({ [STRANGER]: true });
        expect(guests(values[1])).toEqual({ [STRANGER]: false });
        expect(values[1].players[0].joinedAt).toBe(
          values[0].players[0].joinedAt,
        );
      }
    });

    it('are announced again only when something changes', async () => {
      await addAccount('1', MEMBER, UserRole.LITOPIEN);
      gameServer.onSubscribe = () => hello([MEMBER, STRANGER]);
      await startConnected();
      const staff = await openStream(`${playersPath}/stream`, STAFF_HEADERS);
      await waitFor(() => staff.messages.length === 1);

      // The account of someone who is not playing
      await addAccount('3', BANNED, UserRole.LITOPIEN);
      await app.get(PlayerAccountsService).refresh();
      sendLeave(MEMBER);
      await waitFor(() => staff.messages.length === 2);

      expect(guests(staff.values[1])).toEqual({ [STRANGER]: true });
    });

    it('are unknown until the accounts have been read', async () => {
      const findAccounts = jest
        .spyOn(PlayerStatsStore.prototype, 'findAccounts')
        .mockRejectedValue(new Error('database down'));
      gameServer.onSubscribe = () => hello([STRANGER]);
      await startConnected();

      const visitor = await getJson(playersPath).expect(200);
      const before = await getJson(playersPath).set(STAFF_HEADERS).expect(200);
      findAccounts.mockRestore();
      await app.get(PlayerAccountsService).refresh();
      const after = await getJson(playersPath).expect(200);

      expect(visitor.body).toMatchObject({ online: 0, players: [] });
      expect(guests(before.body)).toEqual({ [STRANGER]: false });
      expect(guests(after.body)).toEqual({ [STRANGER]: true });
    });

    it('stay guests when the database can no longer be read', async () => {
      gameServer.onSubscribe = () => hello([STRANGER]);
      await startConnected();
      jest
        .spyOn(app.get(PlayerStatsStore), 'findAccounts')
        .mockRejectedValue(new Error('database down'));

      await app.get(PlayerAccountsService).refresh();

      const { body } = await getJson(playersPath).expect(200);
      expect(guests(body)).toEqual({ [STRANGER]: true });
    });

    it('cost no query when they come and go, whatever the audience', async () => {
      await startConnected();
      const visitors = await Promise.all(
        Array.from({ length: 20 }, () => openStream(`${playersPath}/stream`)),
      );
      await waitFor(() => visitors.every((v) => v.messages.length === 1));

      const createQueryRunner = jest.spyOn(dataSource, 'createQueryRunner');
      sendJoin(STRANGER);
      sendLeave(STRANGER);
      await waitFor(() => visitors.every((v) => v.messages.length === 3));

      expect(createQueryRunner).not.toHaveBeenCalled();
    });
  });

  describe('when things go wrong', () => {
    it('ignores broken events and goes on', async () => {
      await startConnected();
      gameServer.write('event: player-join\ndata: {"uuid":\n\n');
      sendJoin('nobody');
      sendStats(MEMBER, 1, { stats: 'nothing' });
      sendJoin(MEMBER);

      await waitFor(() => service().getPlayers().online === 1);
      expect(gameServer.requests).toHaveLength(1);
    });

    it('stays connected without the database, and saves once it is back', async () => {
      await startConnected();
      const saveSnapshot = jest
        .spyOn(app.get(PlayerStatsStore), 'saveSnapshot')
        .mockRejectedValue(new Error('database down'));
      const browser = await openStream(`${statsPath(MEMBER)}/stream`);

      sendJoin(MEMBER);
      sendStats(MEMBER, 1);
      sendLive(MEMBER, 9);
      await waitFor(() => browser.messages.length === 2);
      await waitFor(() => saveSnapshot.mock.calls.length > 0);
      const live = await getJson(statsPath(MEMBER)).expect(200);
      expect(live.body.summary.blocksMined).toBe(9);
      expect(await isSaved(MEMBER)).toBe(false);

      saveSnapshot.mockRestore();
      await app.get(PlayerStatsRecorder).flush();
      expect(await isSaved(MEMBER)).toBe(true);
      const { body } = await getJson(statsPath(MEMBER)).expect(200);
      expect(body.summary.blocksMined).toBe(9);
      expect(gameServer.requests).toHaveLength(1);
    });
  });

  describe('many visitors', () => {
    it('does not query the database for each value, nor write anonymous sessions', async () => {
      await startConnected();
      sendJoin(MEMBER);
      sendStats(MEMBER, 1);
      await waitFor(() => isSaved(MEMBER));
      const visitors = await Promise.all(
        Array.from({ length: 100 }, () =>
          openStream(`${statsPath(MEMBER)}/stream`),
        ),
      );
      await waitFor(() => visitors.every((v) => v.messages.length === 1));

      const createQueryRunner = jest.spyOn(dataSource, 'createQueryRunner');
      const findLiveChanges = jest.spyOn(statsChanges, 'findLiveChanges');
      for (let stone = 10; stone < 20; stone += 1) {
        sendLive(MEMBER, stone + 1, {
          stats: { 'minecraft:mined': { 'minecraft:stone': stone } },
        });
      }
      await waitFor(() => visitors.every((v) => v.messages.length === 11));

      expect(createQueryRunner).not.toHaveBeenCalled();
      expect(findLiveChanges).toHaveBeenCalledTimes(10);
      await getJson(statsPath(MEMBER)).expect(200);
      expect(createQueryRunner).toHaveBeenCalled();
      expect(await dataSource.getRepository(SessionEntity).count()).toBe(0);
    });

    it('forgets the visitors who left, even before the answer', async () => {
      await startConnected();
      const { liveChanges, publicPlayersChanges } = service() as any;
      const statsVisitor = await openStream(`${statsPath(MEMBER)}/stream`);
      const playersVisitor = await openStream(
        '/api/game-server/players/stream',
      );
      await waitFor(() => liveChanges.observers.length === 1);
      expect(publicPlayersChanges.observers).toHaveLength(1);

      statsVisitor.leave();
      playersVisitor.leave();
      await waitFor(() => liveChanges.observers.length === 0);
      await waitFor(() => publicPlayersChanges.observers.length === 0);

      // Leaves while the API is still reading the database
      let answerDatabase: (role: null) => void;
      const findAccountRole = jest
        .spyOn(app.get(PlayerStatsStore), 'findAccountRole')
        .mockReturnValue(new Promise((resolve) => (answerDatabase = resolve)));
      const early = get(`${baseUrl}${statsPath(MEMBER)}/stream`);
      early.on('error', () => undefined);
      await waitFor(() => findAccountRole.mock.calls.length === 1);
      early.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      answerDatabase(null);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(liveChanges.observers).toHaveLength(0);
    });

    it('answers a HEAD request, then the next one of the same connection', async () => {
      await startConnected();
      // A bare socket: the HTTP client of Node opens another connection after such an answer
      const socket = connect(Number(new URL(baseUrl).port), '127.0.0.1');
      let received = '';
      socket.on('data', (chunk) => (received += chunk));
      const answers = () => received.split('HTTP/1.1 200 OK').length - 1;
      const send = (method: string, path: string) =>
        socket.write(`${method} ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);

      send('HEAD', '/api/game-server/players/stream');
      await waitFor(() => answers() === 1);
      send('HEAD', `${statsPath(MEMBER)}/stream`);
      await waitFor(() => answers() === 2);
      send('GET', '/api/game-server/players');
      await waitFor(() => received.includes('"serverOnline":true'));
      socket.destroy();

      const { liveChanges, publicPlayersChanges } = service() as any;
      expect(liveChanges.observers).toHaveLength(0);
      expect(publicPlayersChanges.observers).toHaveLength(0);
    });

    it('ends the open streams when the API stops', async () => {
      await startConnected();
      const browser = await openStream('/api/game-server/players/stream');

      const start = Date.now();
      await app.close();

      expect(Date.now() - start).toBeLessThan(2_000);
      await waitFor(() => browser.closed);
      await waitFor(() => gameServer.subscriberCount === 0);
      expect(dataSource.isInitialized).toBe(false);
    });
  });
});
