import { newDb } from 'pg-mem';
import { DataSource } from 'typeorm';
import { MinecraftUserEntity } from '../models/minecraft-users/minecraft-user.entity';
import { SessionEntity } from '../models/sessions/session.entity';
import { UserVoteEntity } from '../models/users-votes/user-vote.entity';
import { UserEntity } from '../models/users/user.entity';
import { PlayerWorldStatsEntity } from '../game-server/player-world-stats.entity';
import { InitSchema1770854400000 } from '../database/migrations/1770854400000-InitSchema';
import { SessionStore1797811200000 } from '../database/migrations/1797811200000-SessionStore';
import { PlayerWorldStats1798416000000 } from '../database/migrations/1798416000000-PlayerWorldStats';

export const ENTITIES = [
  UserEntity,
  MinecraftUserEntity,
  UserVoteEntity,
  SessionEntity,
  PlayerWorldStatsEntity,
];
export const MIGRATIONS = [
  InitSchema1770854400000,
  SessionStore1797811200000,
  PlayerWorldStats1798416000000,
];

/**
 * An in-memory Postgres (pg-mem) for tests. Close enough to check migrations and queries,
 * but not a real Postgres: keep one test on a real database before relying on new SQL.
 * `synchronize: true` builds the schema like the old server did (before migrations existed).
 */
export async function createTestDataSource(
  options: { synchronize?: boolean } = {},
): Promise<DataSource> {
  const db = newDb({ noAstCoverageCheck: true });
  db.public.registerFunction({
    name: 'current_database',
    implementation: () => 'test',
  });
  db.public.registerFunction({
    name: 'version',
    implementation: () => 'PostgreSQL 16.0',
  });
  const dataSource: DataSource = await db.adapters.createTypeormDataSource({
    type: 'postgres',
    entities: ENTITIES,
    migrations: MIGRATIONS,
    migrationsTableName: 'typeorm_migrations',
    synchronize: options.synchronize ?? false,
  });
  await dataSource.initialize();
  return dataSource;
}
