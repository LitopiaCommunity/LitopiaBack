import { SseMessage } from './client/sse-parser';
import { PlayerVitalsDto } from './dto/player-vitals.dto';
import { LiveTotals, MinecraftStats } from './player-stats-totals';

/** Version of the exchanges with the Minecraft mod (LitopiaFabricPlugin). */
const PROTOCOL = 1;

export const MAX_WORLD_LENGTH = 100;
export const MAX_NICKNAME_LENGTH = 32;

/** Minecraft keeps each statistic in a 32-bit integer. */
const MAX_STAT_VALUE = 2 ** 31 - 1;

/** The highest values Minecraft accepts for these two attributes. */
const MAX_HEALTH = 1024;
const MAX_ARMOR = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UTC_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?Z$/;
const IDENTIFIER = /^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,190}$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

export interface OnlinePlayer {
  uuid: string;
  name: string;
  joinedAt: Date;
}

export interface HelloEvent {
  type: 'hello';
  world: string;
  maxPlayers: number;
  players: OnlinePlayer[];
}

export interface PlayerJoinEvent {
  type: 'player-join';
  uuid: string;
  name: string;
  at: Date;
  maxPlayers: number;
}

export interface PlayerLeaveEvent {
  type: 'player-leave';
  uuid: string;
  at: Date;
  maxPlayers: number;
}

export interface PlayerStatsEvent {
  type: 'player-stats';
  uuid: string;
  name: string;
  online: boolean;
  at: Date;
  world: string;
  /** Null for a player who left, and before version 2.2 of the mod. */
  vitals: PlayerVitalsDto | null;
  stats: MinecraftStats;
  /** Entries left out because they are not Minecraft statistics. */
  ignoredEntries: number;
}

export interface PlayerLiveEvent {
  type: 'player-live';
  uuid: string;
  at: Date;
  totals: LiveTotals;
  /** Null before version 2.2 of the mod. */
  vitals: PlayerVitalsDto | null;
  /** Only the entries that changed, with their new totals. Empty before version 2.1 of the mod. */
  changes: MinecraftStats;
  ignoredEntries: number;
}

export type GameServerEvent =
  | HelloEvent
  | PlayerJoinEvent
  | PlayerLeaveEvent
  | PlayerStatsEvent
  | PlayerLiveEvent;

/**
 * Checks a message of the game server before anything is kept or written.
 * Returns null for an event this version doesn't know, throws when the content is wrong.
 */
export function parseGameServerEvent(
  message: SseMessage,
): GameServerEvent | null {
  switch (message.event) {
    case 'hello':
      return readHello(parseJson(message.data));
    case 'player-join':
      return readJoin(parseJson(message.data));
    case 'player-leave':
      return readLeave(parseJson(message.data));
    case 'player-stats':
      return readStatsEvent(parseJson(message.data));
    case 'player-live':
      return readLive(parseJson(message.data));
    default:
      return null;
  }
}

/** Also used for the `?world=` of the public API. */
export function isWorldName(value: unknown): value is string {
  return isShortText(value, MAX_WORLD_LENGTH);
}

function readHello(data: any): HelloEvent {
  check(data.protocol === PROTOCOL, `protocol is not ${PROTOCOL}`);
  check(Array.isArray(data.players), 'players is not a list');
  return {
    type: 'hello',
    world: readWorld(data.world),
    maxPlayers: readCount(data.maxPlayers, 'maxPlayers'),
    players: data.players.map((player: any) => ({
      uuid: readUuid(player?.uuid),
      name: readNickname(player?.name),
      joinedAt: readDate(player?.joinedAt, 'joinedAt'),
    })),
  };
}

function readJoin(data: any): PlayerJoinEvent {
  return {
    type: 'player-join',
    uuid: readUuid(data.uuid),
    name: readNickname(data.name),
    at: readDate(data.at, 'at'),
    maxPlayers: readCount(data.maxPlayers, 'maxPlayers'),
  };
}

function readLeave(data: any): PlayerLeaveEvent {
  return {
    type: 'player-leave',
    uuid: readUuid(data.uuid),
    at: readDate(data.at, 'at'),
    maxPlayers: readCount(data.maxPlayers, 'maxPlayers'),
  };
}

function readStatsEvent(data: any): PlayerStatsEvent {
  check(typeof data.online === 'boolean', 'online is not a boolean');
  const { stats, ignoredEntries } = readStats(data.stats);
  return {
    type: 'player-stats',
    uuid: readUuid(data.uuid),
    name: readNickname(data.name),
    online: data.online,
    at: readDate(data.at, 'at'),
    world: readWorld(data.world),
    vitals: data.online ? readVitals(data) : null,
    stats,
    ignoredEntries,
  };
}

function readLive(data: any): PlayerLiveEvent {
  const { stats: changes = {} } = data;
  const { stats, ignoredEntries } = readStats(changes);
  return {
    type: 'player-live',
    uuid: readUuid(data.uuid),
    at: readDate(data.at, 'at'),
    totals: {
      distanceCm: readCount(data.distanceCm, 'distanceCm'),
      blocksMined: readCount(data.blocksMined, 'blocksMined'),
      playTimeTicks: readCount(data.playTimeTicks, 'playTimeTicks'),
    },
    vitals: readVitals(data),
    changes: stats,
    ignoredEntries,
  };
}

/** Odd values are left out: refusing the event would also lose the statistics that come with it. */
function readVitals(data: any): PlayerVitalsDto | null {
  const { health, maxHealth, armor } = data;
  const valid =
    isBetween(health, 0, MAX_HEALTH) &&
    isBetween(maxHealth, 0, MAX_HEALTH) &&
    maxHealth > 0 &&
    isBetween(armor, 0, MAX_ARMOR) &&
    Number.isInteger(armor);
  return valid ? { health, maxHealth, armor } : null;
}

/** One odd entry (from a mod, say) must not cost the player all the others: it is left out. */
function readStats(value: any) {
  check(isObject(value), 'stats is not an object');
  const stats: MinecraftStats = {};
  let ignoredEntries = 0;
  for (const [type, entries] of Object.entries(value)) {
    if (!IDENTIFIER.test(type) || !isObject(entries)) {
      ignoredEntries += 1;
      continue;
    }
    stats[type] = {};
    for (const [identifier, count] of Object.entries(entries)) {
      if (IDENTIFIER.test(identifier) && isStatValue(count)) {
        stats[type][identifier] = count;
      } else {
        ignoredEntries += 1;
      }
    }
  }
  return { stats, ignoredEntries };
}

function parseJson(data: string): any {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new Error('invalid JSON');
  }
  check(isObject(value), 'the content is not an object');
  return value;
}

function readUuid(value: unknown): string {
  check(typeof value === 'string' && UUID.test(value), 'invalid uuid');
  return value as string;
}

function readNickname(value: unknown): string {
  check(isShortText(value, MAX_NICKNAME_LENGTH), 'invalid name');
  return value as string;
}

function readWorld(value: unknown): string {
  check(isWorldName(value), 'invalid world');
  return value as string;
}

function readCount(value: unknown, field: string): number {
  check(
    Number.isSafeInteger(value) && (value as number) >= 0,
    `${field} is not a positive integer`,
  );
  return value as number;
}

/** The clock of the game server may be ahead of ours: a date is never in the future. */
function readDate(value: unknown, field: string): Date {
  check(
    typeof value === 'string' && UTC_DATE.test(value),
    `${field} is not a UTC date`,
  );
  const time = Date.parse(value as string);
  check(!Number.isNaN(time), `${field} is not a UTC date`);
  return new Date(Math.min(time, Date.now()));
}

function isStatValue(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= MAX_STAT_VALUE
  );
}

function isBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function isShortText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    !CONTROL_CHARACTER.test(value)
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function check(condition: boolean, problem: string) {
  if (!condition) {
    throw new Error(problem);
  }
}
