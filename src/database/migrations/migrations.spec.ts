import { DataSource } from 'typeorm';
import { createTestDataSource } from '../../testing/test-database';

const tables = async (dataSource: DataSource) =>
  (
    await dataSource.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    )
  )
    .map((row: { table_name: string }) => row.table_name)
    .sort();

describe('migrations', () => {
  let dataSource: DataSource;

  afterEach(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it('create the whole schema on an empty database, once', async () => {
    dataSource = await createTestDataSource();

    const ran = await dataSource.runMigrations();

    expect(ran.map((migration) => migration.name)).toEqual([
      'InitSchema1770854400000',
      'SessionStore1797811200000',
      'PlayerWorldStats1798416000000',
    ]);
    expect(await tables(dataSource)).toEqual([
      'minecraft_user_entity',
      'player_world_stats',
      'sessions',
      'typeorm_migrations',
      'user_entity',
      'user_vote_entity',
    ]);
    expect(await dataSource.runMigrations()).toEqual([]);
  });

  it('apply to a database made by synchronize (the old server) and keep its data', async () => {
    dataSource = await createTestDataSource({ synchronize: true });
    await dataSource.query(
      `INSERT INTO "user_entity" ("discordID", "discordNickname") VALUES ('1', 'old')`,
    );

    const ran = await dataSource.runMigrations();

    expect(ran).toHaveLength(3);
    const users = await dataSource.query(
      `SELECT "discordNickname" FROM "user_entity"`,
    );
    expect(users).toEqual([{ discordNickname: 'old' }]);
  });

  it('create the sessions table when an old database lacks it', async () => {
    dataSource = await createTestDataSource({ synchronize: true });
    await dataSource.query(`DROP TABLE "sessions"`);

    await dataSource.runMigrations();

    expect(await tables(dataSource)).toContain('sessions');
    await dataSource.query(
      `INSERT INTO "sessions" ("expiredAt", "id", "json", "deleteAt") VALUES (1, 'sid', '{}', NULL)`,
    );
  });
});
