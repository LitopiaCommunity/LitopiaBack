import { NotFoundException } from '@nestjs/common';
import { GameServerService, LivePlayer } from './game-server.service';
import { PlayerAccountsService } from './player-accounts.service';
import { PlayerStatsService } from './player-stats.service';
import { PlayerStatsStore } from './player-stats.store';

const UUID = '11111111-1111-4111-8111-111111111111';

/** The database may be late: it is unavailable for a moment when the player arrives. */
describe('PlayerStatsService, before the arrival is saved', () => {
  const player: LivePlayer = {
    uuid: UUID,
    name: 'Alix',
    world: 'LitopiaS10',
    online: true,
    vitals: { health: 20, maxHealth: 20, armor: 0 },
    at: new Date('2027-01-01T10:00:00Z'),
    stats: { 'minecraft:custom': { 'minecraft:jump': 3 } },
    totals: { distanceCm: 5, blocksMined: 0, playTimeTicks: 40 },
  };

  const createService = (savedWorlds: string[], live?: LivePlayer) =>
    new PlayerStatsService(
      {
        findAccountRole: async () => null,
        findWorlds: async () => savedWorlds,
        findStats: async () => null,
      } as unknown as PlayerStatsStore,
      { getLivePlayer: () => live } as unknown as GameServerService,
      {} as PlayerAccountsService,
    );

  it('answers with the live values, in the new world', async () => {
    const service = createService(['LitopiaS9'], player);
    const stats = await service.getStats(UUID, undefined, undefined);
    expect(stats).toMatchObject({
      world: 'LitopiaS10',
      worlds: ['LitopiaS10', 'LitopiaS9'],
      online: true,
      stats: player.stats,
    });
    expect(stats.summary).toMatchObject({ jumps: 3, distanceCm: 5 });
  });

  it('answers for a player who comes for the first time', async () => {
    const stats = await createService([], player).getStats(
      UUID,
      undefined,
      undefined,
    );
    expect(stats.worlds).toEqual(['LitopiaS10']);
  });

  it('still answers 404 for a player never seen', async () => {
    await expect(
      createService([]).getStats(UUID, undefined, undefined),
    ).rejects.toThrow(NotFoundException);
  });
});
