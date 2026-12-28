import { ApiProperty } from '@nestjs/swagger';
import { MinecraftStats, StatsSummaryDto } from '../player-stats-totals';

export class LivePlayerStatsDto extends StatsSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  minecraftUUID: string;

  @ApiProperty({ description: 'World of these statistics' })
  world: string;

  @ApiProperty()
  online: boolean;

  @ApiProperty({ description: 'Date of these values' })
  at: Date;

  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    description:
      'Entries of `minecraft:custom` and `minecraft:mined`: all of them in the first event and ' +
      'when the world changes, then only those that changed. Always totals, to merge over the ' +
      'entries already known in the same world.',
    example: { 'minecraft:custom': { 'minecraft:jump': 42 } },
  })
  stats: MinecraftStats;
}
