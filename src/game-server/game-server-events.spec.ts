import { parseGameServerEvent } from './game-server-events';

const uuid = '11111111-1111-4111-8111-111111111111';
const at = '2026-12-01T10:00:00.123456789Z';

const parse = (event: string, data: unknown) =>
  parseGameServerEvent({ event, data: JSON.stringify(data) }) as any;

describe('parseGameServerEvent', () => {
  const live = {
    uuid,
    at,
    distanceCm: 5_000_000_000,
    blocksMined: 2,
    playTimeTicks: 3,
  };
  const stats = {
    uuid,
    name: 'Alix',
    reason: 'join',
    online: true,
    at,
    world: 'LitopiaS9',
    stats: { 'minecraft:mined': { 'minecraft:stone': 12 } },
  };

  it('reads a valid event', () => {
    expect(parse('player-live', live)).toEqual({
      type: 'player-live',
      uuid,
      at: new Date('2026-12-01T10:00:00.123Z'),
      totals: {
        distanceCm: 5_000_000_000,
        blocksMined: 2,
        playTimeTicks: 3,
      },
      vitals: null,
      changes: {},
      ignoredEntries: 0,
    });
    expect(parse('player-stats', stats).stats).toEqual(stats.stats);
  });

  describe('health and armor', () => {
    const vitals = { health: 13.5, maxHealth: 24, armor: 7 };

    it('reads them for a connected player', () => {
      expect(parse('player-live', { ...live, ...vitals }).vitals).toEqual(
        vitals,
      );
      expect(parse('player-stats', { ...stats, ...vitals }).vitals).toEqual(
        vitals,
      );
    });

    it('accepts a dead player', () => {
      const dead = { ...vitals, health: 0 };

      expect(parse('player-live', { ...live, ...dead }).vitals).toEqual(dead);
    });

    it('gives none to a player who left', () => {
      const left = { ...stats, ...vitals, reason: 'leave', online: false };

      expect(parse('player-stats', left).vitals).toBeNull();
    });

    it.each([
      ['health', undefined],
      ['health', '20'],
      ['health', -1],
      ['health', 1e300],
      ['maxHealth', 0],
      ['maxHealth', null],
      ['armor', 1.5],
      ['armor', 31],
    ])('leaves them out with %s = %p, and keeps the rest', (field, value) => {
      const event = parse('player-live', {
        ...live,
        ...vitals,
        [field]: value,
        stats: { 'minecraft:custom': { 'minecraft:jump': 42 } },
      });

      expect(event.vitals).toBeNull();
      expect(event.changes).toEqual({
        'minecraft:custom': { 'minecraft:jump': 42 },
      });
    });
  });

  it('ignores an unknown event', () => {
    expect(parse('something-new', {})).toBeNull();
  });

  it('never gives a date in the future', () => {
    const event = parse('player-live', { ...live, at: '2999-01-01T00:00:00Z' });

    expect(event.at.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    ['uuid', 'not-a-uuid'],
    ['uuid', undefined],
    ['at', 'yesterday'],
    ['at', '2026-13-45T10:00:00Z'],
    ['distanceCm', '12'],
    ['distanceCm', -1],
    ['blocksMined', 1.5],
    ['playTimeTicks', 1e300],
    ['stats', []],
    ['stats', null],
  ])('refuses a live value with %s = %p', (field, value) => {
    expect(() => parse('player-live', { ...live, [field]: value })).toThrow();
  });

  it.each([
    ['name', 'x'.repeat(33)],
    ['name', 'a\u0000b'],
    ['world', ''],
    ['world', 'x'.repeat(101)],
    ['online', 'yes'],
    ['stats', []],
    ['stats', null],
  ])('refuses statistics with %s = %p', (field, value) => {
    expect(() => parse('player-stats', { ...stats, [field]: value })).toThrow();
  });

  it('leaves out the entries that are not statistics, and keeps the others', () => {
    const event = parse('player-stats', {
      ...stats,
      stats: {
        'minecraft:mined': {
          'minecraft:stone': 12,
          'minecraft:dirt': '4',
          'minecraft:sand': -4,
          'NUL \u0000': 1,
        },
        'minecraft:custom': 'nothing',
      },
    });

    expect(event.stats).toEqual({
      'minecraft:mined': { 'minecraft:stone': 12 },
    });
    expect(event.ignoredEntries).toBe(4);
  });

  it('checks the changes of a live event like full statistics', () => {
    const changes = {
      'minecraft:custom': { 'minecraft:jump': 42, 'minecraft:deaths': -1 },
      'minecraft:mined': ['nothing'],
    };

    const event = parse('player-live', { ...live, stats: changes });

    expect(event.changes).toEqual({
      'minecraft:custom': { 'minecraft:jump': 42 },
    });
    expect(event.ignoredEntries).toBe(2);
  });

  it('refuses broken JSON and another protocol', () => {
    expect(() =>
      parseGameServerEvent({ event: 'hello', data: '{"protocol":1' }),
    ).toThrow('invalid JSON');
    expect(() =>
      parse('hello', { protocol: 2, world: 'w', maxPlayers: 1, players: [] }),
    ).toThrow('protocol');
  });
});
