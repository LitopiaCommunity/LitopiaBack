import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BehaviorSubject, filter, Observable, Subject } from 'rxjs';
import { isDeepStrictEqual } from 'util';
import { canSeeHiddenAccounts, Viewer } from '../models/users/user-visibility';
import { GameServerClient } from './client/game-server-client';
import { SseMessage } from './client/sse-parser';
import { OnlinePlayersDto } from './dto/online-players.dto';
import { PlayerVitalsDto } from './dto/player-vitals.dto';
import {
  HelloEvent,
  OnlinePlayer,
  parseGameServerEvent,
  PlayerJoinEvent,
  PlayerLeaveEvent,
  PlayerLiveEvent,
  PlayerStatsEvent,
} from './game-server-events';
import { PlayerAccountsService } from './player-accounts.service';
import { findLiveChanges, mergeStats } from './player-stats-changes';
import { computeLiveTotals, MinecraftStats } from './player-stats-totals';
import { PlayerStatsRecorder } from './player-stats.recorder';
import { PlayerSnapshot } from './player-stats.store';

/** The last values received for a player. Shared with the recorder and the streams: never modified. */
export interface LivePlayer extends PlayerSnapshot {
  online: boolean;
  /** Health and armor, never saved: null for a player who is not connected. */
  vitals: PlayerVitalsDto | null;
}

export interface LivePlayerUpdate {
  player: LivePlayer;
  /** The entries to show again, computed once for all the visitors. */
  changes: MinecraftStats;
}

/**
 * What happens on the Minecraft server right now: listens to its event stream, keeps who is
 * connected and their last values in memory, and gives them to the recorder.
 */
@Injectable()
export class GameServerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(GameServerService.name);
  private client: GameServerClient | null = null;

  private connected = false;
  private world = '';
  private maxPlayers: number | null = null;
  private readonly onlinePlayers = new Map<string, OnlinePlayer>();
  /** Every player seen since the API started, connected or not. */
  private readonly livePlayers = new Map<string, LivePlayer>();
  private loggedProblems = new Set<string>();

  /** Everyone, for the staff. */
  private readonly playersChanges = new BehaviorSubject<OnlinePlayersDto>(
    this.describePlayers([]),
  );
  /** Without the hidden accounts, neither listed nor counted. */
  private readonly publicPlayersChanges = new BehaviorSubject<OnlinePlayersDto>(
    this.describePlayers([]),
  );
  private readonly liveChanges = new Subject<LivePlayerUpdate>();

  constructor(
    private readonly configService: ConfigService,
    private readonly recorder: PlayerStatsRecorder,
    private readonly accounts: PlayerAccountsService,
  ) {
    this.accounts.watchChanges().subscribe(() => this.publishPlayers());
  }

  onApplicationBootstrap() {
    const eventsUrl = readEventsUrl(
      this.configService.get<string>('GAME_SERVER_URL'),
    );
    const token = this.configService.get<string>('GAME_SERVER_TOKEN')?.trim();
    if (!eventsUrl || !isToken(token)) {
      this.logger.warn(
        'Minecraft server not followed: GAME_SERVER_URL or GAME_SERVER_TOKEN is missing or invalid',
      );
      return;
    }
    this.client = new GameServerClient({
      eventsUrl,
      token,
      onMessage: (message) => this.handleMessage(message),
      onDisconnected: () => this.handleDisconnection(),
    });
    this.client.start();
  }

  async onModuleDestroy() {
    await this.client?.stop();
  }

  getPlayers(viewer?: Viewer): OnlinePlayersDto {
    return this.playersChangesFor(viewer).value;
  }

  /** The current list, then each change. */
  watchPlayers(viewer: Viewer): Observable<OnlinePlayersDto> {
    return this.playersChangesFor(viewer).asObservable();
  }

  getLivePlayer(uuid: string): LivePlayer | undefined {
    return this.livePlayers.get(uuid);
  }

  /** Each new value of this player from now on. */
  watchLivePlayer(uuid: string): Observable<LivePlayerUpdate> {
    return this.liveChanges.pipe(filter(({ player }) => player.uuid === uuid));
  }

  handleMessage(message: SseMessage) {
    try {
      this.applyMessage(message);
    } catch (error) {
      this.logProblemOnce(
        `Event "${message.event.slice(0, 50)}" of the game server ignored: ${
          error.message
        }`,
      );
    }
  }

  handleDisconnection() {
    if (!this.connected) {
      return;
    }
    this.connected = false;
    this.onlinePlayers.clear();
    this.publishPlayers();
    for (const player of this.livePlayers.values()) {
      this.markOffline(player, player.at);
    }
  }

  private applyMessage(message: SseMessage) {
    const event = parseGameServerEvent(message);
    if (!event) {
      return;
    }
    if (event.type === 'hello') {
      this.applyHello(event);
      return;
    }
    if (!this.connected) {
      throw new Error('received before a valid "hello"');
    }
    switch (event.type) {
      case 'player-join':
        return this.applyJoin(event);
      case 'player-stats':
        return this.applyStats(event);
      case 'player-live':
        return this.applyLive(event);
      case 'player-leave':
        return this.applyLeave(event);
    }
  }

  private applyHello(event: HelloEvent) {
    this.loggedProblems = new Set();
    this.connected = true;
    this.world = event.world;
    this.maxPlayers = event.maxPlayers;
    this.onlinePlayers.clear();
    for (const player of event.players) {
      this.onlinePlayers.set(player.uuid, player);
    }
    this.publishPlayers();
  }

  private applyJoin(event: PlayerJoinEvent) {
    this.maxPlayers = event.maxPlayers;
    this.onlinePlayers.set(event.uuid, {
      uuid: event.uuid,
      name: event.name,
      joinedAt: event.at,
    });
    this.publishPlayers();
  }

  private applyLeave(event: PlayerLeaveEvent) {
    this.maxPlayers = event.maxPlayers;
    this.onlinePlayers.delete(event.uuid);
    this.publishPlayers();
    const player = this.livePlayers.get(event.uuid);
    if (player) {
      this.markOffline(player, event.at);
    }
  }

  private applyStats(event: PlayerStatsEvent) {
    this.reportIgnoredEntries(event);
    const previous = this.livePlayers.get(event.uuid);
    const player: LivePlayer = {
      uuid: event.uuid,
      name: event.name,
      world: event.world,
      online: event.online,
      at: latest(event.at, previous?.at),
      vitals: event.vitals,
      stats: event.stats,
      totals: computeLiveTotals(event.stats),
    };
    this.publishLivePlayer(player);
    this.recorder.recordVisit(player);
  }

  /**
   * The stream is in order, whatever the dates say: skipping an event would lose its changes.
   * Changes alone mean nothing without the full statistics of this world, always sent before.
   */
  private applyLive(event: PlayerLiveEvent) {
    const previous = this.livePlayers.get(event.uuid);
    if (previous?.world !== this.world || !this.onlinePlayers.has(event.uuid)) {
      return;
    }
    this.reportIgnoredEntries(event);
    const player: LivePlayer = {
      ...previous,
      online: true,
      at: latest(event.at, previous.at),
      vitals: event.vitals,
      stats: mergeStats(previous.stats, event.changes),
      totals: event.totals,
    };
    this.publishLivePlayer(player);
    this.recorder.recordLive(player);
  }

  private markOffline(player: LivePlayer, at: Date) {
    if (!player.online) {
      return;
    }
    this.publishLivePlayer({
      ...player,
      online: false,
      at: latest(at, player.at),
      vitals: null,
    });
  }

  private publishLivePlayer(player: LivePlayer) {
    const previous = this.livePlayers.get(player.uuid);
    const knownStats = previous?.world === player.world ? previous.stats : {};
    const changes = findLiveChanges(knownStats, player.stats);
    this.livePlayers.set(player.uuid, player);
    this.liveChanges.next({ player, changes });
  }

  private playersChangesFor(viewer: Viewer) {
    return canSeeHiddenAccounts(viewer)
      ? this.playersChanges
      : this.publicPlayersChanges;
  }

  /** The visitors receive nothing when only a hidden player came or left. */
  private publishPlayers() {
    const players = [...this.onlinePlayers.values()];
    const publicPlayers = players.filter(
      (player) => !this.accounts.isHidden(player.uuid),
    );
    this.publishIfChanged(this.playersChanges, players);
    this.publishIfChanged(this.publicPlayersChanges, publicPlayers);
  }

  private publishIfChanged(
    changes: BehaviorSubject<OnlinePlayersDto>,
    players: OnlinePlayer[],
  ) {
    const previous = changes.value;
    const current = this.describePlayers(players);
    const { updatedAt } = previous;
    if (!isDeepStrictEqual({ ...current, updatedAt }, previous)) {
      changes.next(current);
    }
  }

  private describePlayers(players: OnlinePlayer[]): OnlinePlayersDto {
    return {
      serverOnline: this.connected,
      online: players.length,
      max: this.maxPlayers,
      updatedAt: new Date(),
      players: players.map((player) => ({
        minecraftUUID: player.uuid,
        minecraftNickname: player.name,
        joinedAt: player.joinedAt,
        guest: this.accounts.isGuest(player.uuid),
      })),
    };
  }

  private reportIgnoredEntries(event: PlayerStatsEvent | PlayerLiveEvent) {
    if (event.ignoredEntries > 0) {
      this.logProblemOnce('Some statistics are not Minecraft ones: left out');
    }
  }

  /** The same problem may come back every two seconds: once per connection is enough. */
  private logProblemOnce(problem: string) {
    if (this.loggedProblems.has(problem)) {
      return;
    }
    this.loggedProblems.add(problem);
    this.logger.warn(problem);
  }
}

function latest(date: Date, other: Date | undefined): Date {
  return other && other > date ? other : date;
}

/** `<GAME_SERVER_URL>/events`, or null when the variable is empty or is not an HTTP address. */
function readEventsUrl(baseUrl: string | undefined): string | null {
  try {
    const url = new URL(baseUrl?.trim());
    const usable = /^https?:$/.test(url.protocol) && !url.username;
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/events`;
    return usable ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Other characters are refused in a header, with an error that shows the whole value. */
function isToken(token: string | undefined): token is string {
  return /^[\x21-\x7e]+$/.test(token ?? '');
}
