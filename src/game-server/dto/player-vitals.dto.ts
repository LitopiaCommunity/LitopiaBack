import { ApiProperty } from '@nestjs/swagger';

/** Health and armor of a player right now, as the game shows them above the hotbar. */
export class PlayerVitalsDto {
  @ApiProperty({
    description: 'Health points: 2 for each heart, 0 for a dead player',
    example: 17.5,
  })
  health: number;

  @ApiProperty({
    description: 'Health points when every heart is full',
    example: 20,
  })
  maxHealth: number;

  @ApiProperty({
    type: 'integer',
    description: 'Armor points: 2 for each chestplate icon, from 0 to 30',
    example: 12,
  })
  armor: number;
}
