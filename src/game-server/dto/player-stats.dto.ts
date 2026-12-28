import { ApiProperty } from '@nestjs/swagger';
import { MinecraftStats, StatsSummaryDto } from '../player-stats-totals';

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

  @ApiProperty({ description: 'Last time the player was seen in this world' })
  lastSeenAt: Date;

  @ApiProperty({ description: 'Last update of these statistics' })
  updatedAt: Date;

  @ApiProperty({
    type: StatsSummaryDto,
    description: 'The totals are live while the player is connected',
  })
  summary: StatsSummaryDto;

  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    description:
      'Every Minecraft statistic (type, then identifier), as of the last time the player joined or left',
    example: { 'minecraft:mined': { 'minecraft:stone': 12 } },
  })
  stats: MinecraftStats;
}
