import { Column, Entity, PrimaryColumn } from 'typeorm';
import { MAX_NICKNAME_LENGTH, MAX_WORLD_LENGTH } from './game-server-events';
import { MinecraftStats } from './player-stats-totals';

/** Postgres sends bigint as strings. These totals stay far below 2^53. */
const bigintAsNumber = {
  to: (value: number) => value,
  from: (value: string | number) => Number(value),
};

/**
 * The last known statistics of a player in a world. Each season is another world, so a new season
 * keeps the statistics of the previous ones.
 * No foreign key: a player of the server may have no account on the site.
 */
@Entity({ name: 'player_world_stats' })
export class PlayerWorldStatsEntity {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_player_world_stats' })
  minecraftUUID: string;

  @PrimaryColumn('varchar', {
    length: MAX_WORLD_LENGTH,
    primaryKeyConstraintName: 'PK_player_world_stats',
  })
  world: string;

  @Column('varchar', { length: MAX_NICKNAME_LENGTH })
  minecraftNickname: string;

  /** Everything Minecraft counts. Written again at most once a minute while the player is there. */
  @Column('jsonb')
  stats: MinecraftStats;

  /** Before version 2.1 of the mod, only the three totals below are live: they may be ahead of `stats`. */
  @Column('bigint', { transformer: bigintAsNumber })
  distanceCm: number;

  @Column('bigint', { transformer: bigintAsNumber })
  blocksMined: number;

  @Column('bigint', { transformer: bigintAsNumber })
  playTimeTicks: number;

  /** Date of these values on the game server: older values never replace them. */
  @Column('timestamptz')
  lastSeenAt: Date;

  /** Last write of this row. */
  @Column('timestamptz', { default: () => 'now()' })
  updatedAt: Date;
}
