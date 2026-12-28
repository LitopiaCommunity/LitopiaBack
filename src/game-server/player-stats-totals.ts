import { ApiProperty } from '@nestjs/swagger';

/** Statistics as Minecraft keeps them: type -> identifier -> value. */
export type MinecraftStats = Record<string, Record<string, number>>;

/** The totals the game server also sends live. */
export class LiveTotals {
  @ApiProperty({ type: 'integer', description: 'Every way of moving added up' })
  distanceCm: number;

  @ApiProperty({ type: 'integer' })
  blocksMined: number;

  @ApiProperty({ type: 'integer', description: '20 ticks = 1 second' })
  playTimeTicks: number;
}

export class StatsSummaryDto extends LiveTotals {
  @ApiProperty({ type: 'integer' })
  deaths: number;

  @ApiProperty({ type: 'integer' })
  mobKills: number;

  @ApiProperty({ type: 'integer' })
  playerKills: number;

  @ApiProperty({ type: 'integer' })
  jumps: number;
}

export function computeLiveTotals(stats: MinecraftStats): LiveTotals {
  const custom = stats['minecraft:custom'] ?? {};
  const mined = stats['minecraft:mined'] ?? {};
  const distances = Object.keys(custom)
    .filter((identifier) => identifier.endsWith('_one_cm'))
    .map((identifier) => custom[identifier]);
  return {
    distanceCm: sum(distances),
    blocksMined: sum(Object.values(mined)),
    playTimeTicks: custom['minecraft:play_time'] ?? 0,
  };
}

/** `totals` may be more recent than `stats`, which are only sent when a player joins or leaves. */
export function computeSummary(
  stats: MinecraftStats,
  totals: LiveTotals,
): StatsSummaryDto {
  const custom = stats['minecraft:custom'] ?? {};
  return {
    distanceCm: totals.distanceCm,
    blocksMined: totals.blocksMined,
    playTimeTicks: totals.playTimeTicks,
    deaths: custom['minecraft:deaths'] ?? 0,
    mobKills: custom['minecraft:mob_kills'] ?? 0,
    playerKills: custom['minecraft:player_kills'] ?? 0,
    jumps: custom['minecraft:jump'] ?? 0,
  };
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
