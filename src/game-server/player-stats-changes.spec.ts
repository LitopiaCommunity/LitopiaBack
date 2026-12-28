import { findLiveChanges, mergeStats } from './player-stats-changes';

const MINED = 'minecraft:mined';
const CUSTOM = 'minecraft:custom';
const KILLED = 'minecraft:killed';

describe('mergeStats', () => {
  it('replaces and adds entries, without touching what it was given', () => {
    const stats = {
      [MINED]: { 'minecraft:stone': 12, 'minecraft:dirt': 1 },
      [CUSTOM]: { 'minecraft:jump': 9 },
    };
    const before = structuredClone(stats);

    const merged = mergeStats(stats, {
      [MINED]: { 'minecraft:stone': 13, 'minecraft:sand': 1 },
      [KILLED]: { 'minecraft:zombie': 1 },
    });

    expect(merged).toEqual({
      [MINED]: {
        'minecraft:stone': 13,
        'minecraft:dirt': 1,
        'minecraft:sand': 1,
      },
      [CUSTOM]: { 'minecraft:jump': 9 },
      [KILLED]: { 'minecraft:zombie': 1 },
    });
    expect(stats).toEqual(before);
  });
});

describe('findLiveChanges', () => {
  const stats = {
    [MINED]: { 'minecraft:stone': 12, 'minecraft:dirt': 0 },
    [CUSTOM]: { 'minecraft:jump': 9 },
    [KILLED]: { 'minecraft:zombie': 1 },
  };

  it('gives every entry of the two live types when nothing is known', () => {
    expect(findLiveChanges({}, stats)).toEqual({
      [MINED]: stats[MINED],
      [CUSTOM]: stats[CUSTOM],
    });
  });

  it('gives only what changed', () => {
    const current = {
      ...stats,
      [CUSTOM]: { 'minecraft:jump': 10 },
      [KILLED]: { 'minecraft:zombie': 2 },
    };

    expect(findLiveChanges(stats, current)).toEqual({
      [CUSTOM]: { 'minecraft:jump': 10 },
    });
    expect(findLiveChanges(stats, stats)).toEqual({});
  });

  it('puts back to zero an entry that no longer exists', () => {
    expect(findLiveChanges(stats, { [CUSTOM]: stats[CUSTOM] })).toEqual({
      [MINED]: { 'minecraft:stone': 0, 'minecraft:dirt': 0 },
    });
  });
});
