import { ApiProperty } from '@nestjs/swagger';

export class OnlinePlayerDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  minecraftUUID: string;

  @ApiProperty()
  minecraftNickname: string;

  @ApiProperty()
  joinedAt: Date;

  @ApiProperty({
    description:
      'True for a player without an account on the site. Up to one minute late after the account is created',
  })
  guest: boolean;
}

export class OnlinePlayersDto {
  @ApiProperty({
    description:
      'False when the site is not connected to the Minecraft server: who is playing is then unknown',
  })
  serverOnline: boolean;

  @ApiProperty({ type: 'integer', description: 'Number of players connected' })
  online: number;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'Number of slots, null when unknown',
  })
  max: number | null;

  @ApiProperty({ description: 'Last change of this list' })
  updatedAt: Date;

  @ApiProperty({ type: OnlinePlayerDto, isArray: true })
  players: OnlinePlayerDto[];
}
