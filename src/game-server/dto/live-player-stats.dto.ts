import { ApiProperty } from '@nestjs/swagger';
import { LiveTotals } from '../player-stats-totals';

export class LivePlayerStatsDto extends LiveTotals {
  @ApiProperty({ type: 'string', format: 'uuid' })
  minecraftUUID: string;

  @ApiProperty()
  online: boolean;

  @ApiProperty({ description: 'Date of these values' })
  at: Date;
}
