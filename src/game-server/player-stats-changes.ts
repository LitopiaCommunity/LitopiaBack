import { MinecraftStats } from './player-stats-totals';

/** The types of statistics sent live to the browsers: the site shows no other. */
const LIVE_TYPES = ['minecraft:custom', 'minecraft:mined'];

/** New statistics where `changes` replace the values of `stats`, which stay untouched. */
export function mergeStats(
  stats: MinecraftStats,
  changes: MinecraftStats,
): MinecraftStats {
  const merged = { ...stats };
  for (const [type, entries] of Object.entries(changes)) {
    merged[type] = { ...stats[type], ...entries };
  }
  return merged;
}

/** What a browser that knows `previous` must merge to get `current`, among the live types. */
export function findLiveChanges(
  previous: MinecraftStats,
  current: MinecraftStats,
): MinecraftStats {
  const changes: MinecraftStats = {};
  for (const type of LIVE_TYPES) {
    const entries = findChangedEntries(previous[type], current[type]);
    if (Object.keys(entries).length > 0) {
      changes[type] = entries;
    }
  }
  return changes;
}

function findChangedEntries(
  previous: Record<string, number> = {},
  current: Record<string, number> = {},
): Record<string, number> {
  const changes: Record<string, number> = {};
  for (const identifier of Object.keys(previous)) {
    // Gone, after the restoration of a backup for example: merging can't remove it
    if (current[identifier] === undefined) {
      changes[identifier] = 0;
    }
  }
  for (const [identifier, value] of Object.entries(current)) {
    if (previous[identifier] !== value) {
      changes[identifier] = value;
    }
  }
  return changes;
}
