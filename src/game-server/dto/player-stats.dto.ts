import { ApiProperty } from '@nestjs/swagger';
import { MinecraftStats, StatsSummaryDto } from '../player-stats-totals';
import { PlayerVitalsDto } from './player-vitals.dto';

export class PlayerStatsDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  minecraftUUID: string;

  @ApiProperty()
  minecraftNickname: string;

  @ApiProperty({ description: 'World of these statistics' })
  world: string;

  @ApiProperty({
    type: 'string',
    isArray: true,
    description: 'Worlds where this player has statistics, last played first',
  })
  worlds: string[];

  @ApiProperty({ description: 'Is the player connected right now?' })
  online: boolean;

  @ApiProperty({
    type: PlayerVitalsDto,
    nullable: true,
    description:
      'Health and armor right now, null when the player is not connected',
  })
  vitals: PlayerVitalsDto | null;

  @ApiProperty({ description: 'Last time the player was seen in this world' })
  lastSeenAt: Date;

  @ApiProperty({ description: 'Last update of these statistics' })
  updatedAt: Date;

  @ApiProperty({
    type: StatsSummaryDto,
    description: 'Live while the player is connected',
  })
  summary: StatsSummaryDto;

  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    description:
      'Every Minecraft statistic (type, then identifier), live while the player is connected',
    example: { 'minecraft:mined': { 'minecraft:stone': 12 } },
  })
  stats: MinecraftStats;
}
