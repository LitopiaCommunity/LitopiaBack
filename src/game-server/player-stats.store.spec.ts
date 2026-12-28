import { DataSource } from 'typeorm';
import { MinecraftUserEntity } from '../models/minecraft-users/minecraft-user.entity';
import { UserEntity, UserRole } from '../models/users/user.entity';
import { createTestDataSource } from '../testing/test-database';
import { PlayerSnapshot, PlayerStatsStore } from './player-stats.store';
import { PlayerWorldStatsEntity } from './player-world-stats.entity';

describe('PlayerStatsStore', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';
  const stranger = '22222222-2222-4222-8222-222222222222';
  const date = (minute: number) => new Date(Date.UTC(2026, 10, 3, 10, minute));

  let dataSource: DataSource;
  let store: PlayerStatsStore;

  const snapshot = (
    minute: number,
    blocksMined: number,
    world = 'LitopiaS9',
  ): PlayerSnapshot => ({
    uuid,
    name: 'Alix',
    world,
    at: date(minute),
    stats: { 'minecraft:mined': { 'minecraft:stone': blocksMined } },
    totals: { distanceCm: 5_000_000_000, blocksMined, playTimeTicks: 1 },
  });
  const totals = (minute: number, blocksMined: number) => ({
    uuid,
    world: 'LitopiaS9',
    at: date(minute),
    totals: { distanceCm: 6_000_000_000, blocksMined, playTimeTicks: 2 },
  });
  const findUser = () =>
    dataSource.getRepository(UserEntity).findOneBy({ discordID: '1' });

  beforeEach(async () => {
    dataSource = await createTestDataSource();
    await dataSource.runMigrations();
    store = new PlayerStatsStore(
      dataSource.getRepository(PlayerWorldStatsEntity),
      dataSource.getRepository(UserEntity),
    );
  });

  afterEach(async () => {
    await dataSource.destroy();
  });

  it('saves a player who has no account, with numbers and not strings', async () => {
    await store.saveSnapshot(snapshot(0, 12));

    const saved = await store.findStats(uuid, 'LitopiaS9');
    expect(saved).toMatchObject({
      minecraftUUID: uuid,
      minecraftNickname: 'Alix',
      stats: { 'minecraft:mined': { 'minecraft:stone': 12 } },
      distanceCm: 5_000_000_000,
      blocksMined: 12,
      playTimeTicks: 1,
      lastSeenAt: date(0),
    });
  });

  it('replaces older or equally dated statistics, never newer ones', async () => {
    await store.saveSnapshot(snapshot(5, 50));
    await store.saveSnapshot(snapshot(4, 40));
    expect((await store.findStats(uuid, 'LitopiaS9')).blocksMined).toBe(50);

    await store.saveSnapshot(snapshot(5, 51));
    expect((await store.findStats(uuid, 'LitopiaS9')).blocksMined).toBe(51);

    // Not always more: the world may have been restored from a backup
    await store.saveSnapshot(snapshot(6, 10));
    expect((await store.findStats(uuid, 'LitopiaS9')).blocksMined).toBe(10);
  });

  it('keeps one row per world, the last played first', async () => {
    await store.saveSnapshot(snapshot(1, 1, 'LitopiaS8'));
    await store.saveSnapshot(snapshot(3, 3, 'LitopiaS9'));
    await store.saveSnapshot(snapshot(2, 2, 'LitopiaS7'));

    expect(await store.findWorlds(uuid)).toEqual([
      'LitopiaS9',
      'LitopiaS7',
      'LitopiaS8',
    ]);
    expect((await store.findStats(uuid, 'LitopiaS8')).blocksMined).toBe(1);
    expect(await store.findLastTotals(uuid)).toMatchObject({
      world: 'LitopiaS9',
      blocksMined: 3,
    });
    expect(await store.findLastTotals(stranger)).toBeNull();
  });

  it('live totals replace older values only, and keep the full statistics', async () => {
    await store.saveSnapshot(snapshot(5, 50));

    await store.saveTotals(totals(4, 40));
    expect(await store.findStats(uuid, 'LitopiaS9')).toMatchObject({
      blocksMined: 50,
      lastSeenAt: date(5),
    });

    await store.saveTotals(totals(6, 60));
    expect(await store.findStats(uuid, 'LitopiaS9')).toMatchObject({
      blocksMined: 60,
      distanceCm: 6_000_000_000,
      stats: { 'minecraft:mined': { 'minecraft:stone': 50 } },
      lastSeenAt: date(6),
    });
  });

  describe('with an account', () => {
    beforeEach(async () => {
      const minecraftUser = await dataSource
        .getRepository(MinecraftUserEntity)
        .save({ minecraftUUID: uuid, minecraftNickname: 'Alix' });
      await dataSource.getRepository(UserEntity).save({
        discordID: '1',
        discordNickname: 'alix',
        role: UserRole.LITOPIEN,
        minecraftUser,
      });
      await dataSource.query(
        `UPDATE "user_entity" SET "lastActivity" = $1, "updatedAt" = $1`,
        [date(5)],
      );
    });

    it('moves the last activity forward', async () => {
      await store.recordActivity(uuid, date(9));

      expect(await findUser()).toMatchObject({
        lastActivity: date(9),
        updatedAt: date(9),
      });
    });

    it('never moves it back', async () => {
      await store.recordActivity(uuid, date(1));

      expect(await findUser()).toMatchObject({
        lastActivity: date(5),
        updatedAt: date(5),
      });
    });

    it('keeps a more recent updatedAt', async () => {
      await dataSource.query(`UPDATE "user_entity" SET "updatedAt" = $1`, [
        date(30),
      ]);

      await store.recordActivity(uuid, date(9));

      expect(await findUser()).toMatchObject({
        lastActivity: date(9),
        updatedAt: date(30),
      });
    });

    it('does nothing for a player without an account', async () => {
      await store.recordActivity(stranger, date(9));

      expect((await findUser()).lastActivity).toEqual(date(5));
    });

    it('finds the role of the account', async () => {
      expect(await store.findAccountRole(uuid)).toBe(UserRole.LITOPIEN);
      expect(await store.findAccountRole(stranger)).toBeNull();
    });
  });
});
