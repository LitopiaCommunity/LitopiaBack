import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity, UserRole } from '../models/users/user.entity';
import { HIDDEN_ROLES } from '../models/users/user-visibility';
import { LiveTotals, MinecraftStats } from './player-stats-totals';
import { PlayerWorldStatsEntity } from './player-world-stats.entity';

/** All the statistics of a player in a world, at a given time. */
export interface PlayerSnapshot {
  uuid: string;
  name: string;
  world: string;
  at: Date;
  stats: MinecraftStats;
  totals: LiveTotals;
}

/** Only the live totals of a player in a world, at a given time. */
export interface PlayerTotals {
  uuid: string;
  world: string;
  at: Date;
  totals: LiveTotals;
}

/** Everything the game server connection reads and writes in the database. */
@Injectable()
export class PlayerStatsStore {
  constructor(
    @InjectRepository(PlayerWorldStatsEntity)
    private readonly statsRepository: Repository<PlayerWorldStatsEntity>,
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
  ) {}

  /** Creates or replaces the row of the player in this world, unless it holds newer values. */
  async saveSnapshot(snapshot: PlayerSnapshot): Promise<void> {
    await this.statsRepository.query(
      `INSERT INTO "player_world_stats" ("minecraftUUID", "world", "minecraftNickname", "stats", "distanceCm", "blocksMined", "playTimeTicks", "lastSeenAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       ON CONFLICT ("minecraftUUID", "world") DO UPDATE SET
         "minecraftNickname" = EXCLUDED."minecraftNickname",
         "stats" = EXCLUDED."stats",
         "distanceCm" = EXCLUDED."distanceCm",
         "blocksMined" = EXCLUDED."blocksMined",
         "playTimeTicks" = EXCLUDED."playTimeTicks",
         "lastSeenAt" = EXCLUDED."lastSeenAt",
         "updatedAt" = EXCLUDED."updatedAt"
       WHERE "player_world_stats"."lastSeenAt" <= EXCLUDED."lastSeenAt"`,
      [
        snapshot.uuid,
        snapshot.world,
        snapshot.name,
        JSON.stringify(snapshot.stats),
        snapshot.totals.distanceCm,
        snapshot.totals.blocksMined,
        snapshot.totals.playTimeTicks,
        snapshot.at,
      ],
    );
  }

  /** Updates the totals only, unless the row holds newer values. */
  async saveTotals({ uuid, world, at, totals }: PlayerTotals): Promise<void> {
    await this.statsRepository
      .createQueryBuilder()
      .update()
      .set({ ...totals, lastSeenAt: at, updatedAt: () => 'now()' })
      .where('"minecraftUUID" = :uuid', { uuid })
      .andWhere('"world" = :world', { world })
      .andWhere('"lastSeenAt" < :at', { at })
      .execute();
  }

  /**
   * Moves the last activity of the player's account forward, never back. No account: nothing to do.
   * `updatedAt` gets the date of the activity and not the time of this query: the scheduler reads
   * it as a proof of recent activity, and a departure may be reported days later.
   */
  async recordActivity(uuid: string, at: Date): Promise<void> {
    await this.usersRepository.query(
      `UPDATE "user_entity"
       SET "lastActivity" = $1::timestamp,
         "updatedAt" = CASE WHEN "updatedAt" < $1::timestamp THEN $1::timestamp ELSE "updatedAt" END
       WHERE "minecraftUserMinecraftUUID" = $2 AND "lastActivity" < $1::timestamp`,
      [at, uuid],
    );
  }

  /** The worlds where the player has statistics, the last one played first. */
  async findWorlds(uuid: string): Promise<string[]> {
    const rows = await this.statsRepository.find({
      select: { minecraftUUID: true, world: true, lastSeenAt: true },
      where: { minecraftUUID: uuid },
      order: { lastSeenAt: 'DESC' },
    });
    return rows.map((row) => row.world);
  }

  findStats(
    uuid: string,
    world: string,
  ): Promise<PlayerWorldStatsEntity | null> {
    return this.statsRepository.findOneBy({ minecraftUUID: uuid, world });
  }

  /** The most recent totals of the player, whatever the world, without the full statistics. */
  findLastTotals(uuid: string): Promise<PlayerWorldStatsEntity | null> {
    return this.statsRepository.findOne({
      select: {
        minecraftUUID: true,
        world: true,
        distanceCm: true,
        blocksMined: true,
        playTimeTicks: true,
        lastSeenAt: true,
      },
      where: { minecraftUUID: uuid },
      order: { lastSeenAt: 'DESC' },
    });
  }

  /** The Litopia role of the account linked to this player, or null without an account. */
  async findAccountRole(uuid: string): Promise<UserRole | null> {
    const user = await this.usersRepository.findOne({
      select: { discordID: true, role: true },
      where: { minecraftUser: { minecraftUUID: uuid } },
    });
    return user?.role ?? null;
  }

  /** The players linked to an account that only the staff may see. */
  async findHiddenPlayers(): Promise<string[]> {
    const rows = await this.usersRepository
      .createQueryBuilder('user')
      .select('user.minecraftUser', 'uuid')
      .where('user.role IN (:...roles)', { roles: HIDDEN_ROLES })
      .andWhere('user.minecraftUser IS NOT NULL')
      .getRawMany<{ uuid: string }>();
    return rows.map((row) => row.uuid);
  }
}
