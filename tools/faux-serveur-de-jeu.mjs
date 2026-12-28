/**
 * Imitates the event stream of the Minecraft mod (LitopiaFabricPlugin), with two made-up players
 * whose statistics move, to work on the site without Minecraft:
 *
 *   node --env-file=.env tools/faux-serveur-de-jeu.mjs
 *
 * GAME_SERVER_TOKEN: the token to ask for, the same as the API's.
 * FAKE_GAME_SERVER_PORT: 8110 by default.
 */
import { createServer } from 'node:http';

const TOKEN = process.env.GAME_SERVER_TOKEN?.trim();
const PORT = Number(process.env.FAKE_GAME_SERVER_PORT ?? 8110);
const WORLD = 'MondeDeTest';
const MAX_PLAYERS = 20;

const LIVE_INTERVAL_MS = 2_000;
const PING_INTERVAL_MS = 15_000;
/** Basile leaves, then comes back, at this interval. */
const VISIT_INTERVAL_MS = 30_000;

const MOVES = [
  'minecraft:walk_one_cm',
  'minecraft:sprint_one_cm',
  'minecraft:aviate_one_cm',
  'minecraft:horse_one_cm',
];
/** The last one is not among the first statistics of the players: a new entry appears. */
const BLOCKS = [
  'minecraft:stone',
  'minecraft:oak_log',
  'minecraft:deepslate',
  'minecraft:diamond_ore',
];

if (!TOKEN) {
  console.error('GAME_SERVER_TOKEN is empty: put any value in .env');
  process.exit(1);
}

const alix = createPlayer('a11c0000-0000-4000-8000-000000000001', 'AlixTest');
const basile = createPlayer(
  'ba511e00-0000-4000-8000-000000000002',
  'BasileTest',
);
const players = [alix, basile];
const subscribers = new Set();

function createPlayer(uuid, name) {
  return {
    uuid,
    name,
    joinedAt: null,
    leftAt: null,
    stats: {
      'minecraft:mined': {
        'minecraft:stone': 1200,
        'minecraft:oak_log': 85,
        'minecraft:deepslate': 640,
      },
      'minecraft:killed': {
        'minecraft:zombie': 60,
      },
      'minecraft:custom': {
        'minecraft:walk_one_cm': 1_250_000,
        'minecraft:sprint_one_cm': 3_400_000,
        'minecraft:aviate_one_cm': 9_800_000,
        'minecraft:horse_one_cm': 700_000,
        'minecraft:play_time': 720_000,
        'minecraft:deaths': 4,
        'minecraft:mob_kills': 137,
        'minecraft:player_kills': 1,
        'minecraft:jump': 5_210,
      },
    },
  };
}

function connectedPlayers() {
  return players.filter((player) => player.joinedAt !== null);
}

function now() {
  return new Date().toISOString();
}

function formatEvent(name, data) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function sendToAll(name, data) {
  for (const response of subscribers) {
    response.write(formatEvent(name, data));
  }
}

function describeStats(player, reason) {
  const online = player.joinedAt !== null;
  return {
    uuid: player.uuid,
    name: player.name,
    reason,
    online,
    at: online ? now() : player.leftAt,
    world: WORLD,
    stats: player.stats,
  };
}

function describeVisit(player) {
  return {
    uuid: player.uuid,
    name: player.name,
    at: player.joinedAt ?? player.leftAt,
    online: connectedPlayers().length,
    maxPlayers: MAX_PLAYERS,
  };
}

/** `changes`: only the statistics that changed, with their new totals. */
function describeLive(player, changes) {
  const custom = player.stats['minecraft:custom'];
  const distances = Object.keys(custom)
    .filter((identifier) => identifier.endsWith('_one_cm'))
    .map((identifier) => custom[identifier]);
  const mined = Object.values(player.stats['minecraft:mined']);
  return {
    uuid: player.uuid,
    at: now(),
    distanceCm: distances.reduce((total, value) => total + value, 0),
    blocksMined: mined.reduce((total, value) => total + value, 0),
    playTimeTicks: custom['minecraft:play_time'],
    stats: changes,
  };
}

function join(player) {
  player.joinedAt = now();
  sendToAll('player-join', describeVisit(player));
  sendToAll('player-stats', describeStats(player, 'join'));
  console.log(`${player.name} joins`);
}

function leave(player) {
  player.joinedAt = null;
  player.leftAt = now();
  sendToAll('player-stats', describeStats(player, 'leave'));
  sendToAll('player-leave', describeVisit(player));
  console.log(`${player.name} leaves`);
}

/** Two seconds of play: some statistics move each time, others now and then. */
function play(player) {
  const changes = {};
  const increase = (type, identifier, amount) => {
    if (amount === 0) {
      return;
    }
    const total = (player.stats[type][identifier] ?? 0) + amount;
    player.stats[type][identifier] = total;
    changes[type] = { ...changes[type], [identifier]: total };
  };

  increase('minecraft:custom', 'minecraft:play_time', 40);
  increase('minecraft:custom', pick(MOVES), 400 + randomBelow(800));
  increase('minecraft:custom', 'minecraft:jump', randomBelow(4));
  increase('minecraft:mined', pick(BLOCKS), randomBelow(4));
  if (randomBelow(4) === 0) {
    increase('minecraft:custom', 'minecraft:mob_kills', 1);
    increase('minecraft:killed', 'minecraft:zombie', 1);
  }
  if (randomBelow(10) === 0) {
    increase('minecraft:custom', 'minecraft:deaths', 1);
  }
  sendToAll('player-live', describeLive(player, changes));
}

function pick(values) {
  return values[randomBelow(values.length)];
}

function randomBelow(limit) {
  return Math.floor(Math.random() * limit);
}

function greet(response) {
  const hello = {
    protocol: 1,
    world: WORLD,
    minecraftVersion: '26.4.1',
    maxPlayers: MAX_PLAYERS,
    players: connectedPlayers().map(({ uuid, name, joinedAt }) => ({
      uuid,
      name,
      joinedAt,
    })),
  };
  response.write(formatEvent('hello', hello));
  for (const player of players) {
    response.write(formatEvent('player-stats', describeStats(player, 'sync')));
  }
}

function answer(request, response) {
  if (request.headers.authorization !== `Bearer ${TOKEN}`) {
    response.writeHead(401).end();
    console.log('Token refused');
    return;
  }
  if (request.url !== '/events') {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405).end();
    return;
  }

  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
  });
  greet(response);
  subscribers.add(response);
  console.log('The API is connected');
  response.on('close', () => {
    subscribers.delete(response);
    console.log('The API is gone');
  });
}

join(alix);
join(basile);

setInterval(() => connectedPlayers().forEach(play), LIVE_INTERVAL_MS);
setInterval(() => {
  if (basile.joinedAt === null) {
    join(basile);
  } else {
    leave(basile);
  }
}, VISIT_INTERVAL_MS);
setInterval(() => {
  for (const response of subscribers) {
    response.write(': ping\n\n');
  }
}, PING_INTERVAL_MS);

createServer(answer).listen(PORT, '127.0.0.1', () => {
  console.log(`Fake game server on http://127.0.0.1:${PORT}/events`);
});
