import { Injectable, NotFoundException } from '@nestjs/common';
import { defer, filter, map, Observable, startWith, takeUntil } from 'rxjs';
import {
  canSeeHiddenAccounts,
  HIDDEN_ROLES,
  Viewer,
} from '../models/users/user-visibility';
import { LivePlayerStatsDto } from './dto/live-player-stats.dto';
import { PlayerStatsDto } from './dto/player-stats.dto';
import { GameServerService, LivePlayer } from './game-server.service';
import { PlayerAccountsService } from './player-accounts.service';
import { findLiveChanges } from './player-stats-changes';
import { computeSummary, MinecraftStats } from './player-stats-totals';
import { PlayerStatsStore } from './player-stats.store';
import { PlayerWorldStatsEntity } from './player-world-stats.entity';

/** The statistics of a player as visitors see them: the saved ones, completed by the live ones. */
@Injectable()
export class PlayerStatsService {
  constructor(
    private readonly store: PlayerStatsStore,
    private readonly gameServer: GameServerService,
    private readonly accounts: PlayerAccountsService,
  ) {}

  /** Statistics in `world`, by default the last one played. */
  async getStats(
    uuid: string,
    world: string | undefined,
    viewer: Viewer,
  ): Promise<PlayerStatsDto> {
    await this.checkVisible(uuid, viewer);
    const player = this.gameServer.getLivePlayer(uuid);
    const worlds = addWorldOf(player, await this.store.findWorlds(uuid));
    if (worlds.length === 0) {
      throw unknownPlayer();
    }
    const wanted = world ?? worlds[0];
    const saved = await this.store.findStats(uuid, wanted);
    const notSavedYet = player?.world === wanted ? toStatsRow(player) : null;
    if (!saved && !notSavedYet) {
      throw unknownPlayer();
    }
    return toPlayerStats(saved ?? notSavedYet, worlds, player);
  }

  /**
   * The last known values, if any, then each new one with only the entries that changed.
   * Throws before the stream opens when the visitor may not see this player, and ends the stream
   * if the account becomes hidden later: the browser then comes back and gets the 404.
   * The database is only read here, once, never for each new value.
   */
  async watchStats(
    uuid: string,
    viewer: Viewer,
  ): Promise<Observable<LivePlayerStatsDto>> {
    await this.checkVisible(uuid, viewer);
    const saved = this.gameServer.getLivePlayer(uuid)
      ? null
      : await this.store.findLastStats(uuid);

    const stats = defer(() => {
      const updates = this.gameServer
        .watchLivePlayer(uuid)
        .pipe(map(({ player, changes }) => toLiveStats(player, changes)));
      const current =
        this.gameServer.getLivePlayer(uuid) ?? (saved && toLivePlayer(saved));
      if (!current) {
        return updates;
      }
      const everything = findLiveChanges({}, current.stats);
      return updates.pipe(startWith(toLiveStats(current, everything)));
    });
    return canSeeHiddenAccounts(viewer)
      ? stats
      : stats.pipe(takeUntil(this.watchHiding(uuid)));
  }

  private watchHiding(uuid: string): Observable<void> {
    return this.accounts
      .watchChanges()
      .pipe(filter(() => this.accounts.isHidden(uuid)));
  }

  /** A hidden account answers like a player who never came. */
  private async checkVisible(uuid: string, viewer: Viewer) {
    if (canSeeHiddenAccounts(viewer)) {
      return;
    }
    const role = await this.store.findAccountRole(uuid);
    if (role && HIDDEN_ROLES.includes(role)) {
      throw unknownPlayer();
    }
  }
}

function unknownPlayer() {
  return new NotFoundException('No statistics for this player');
}

function toPlayerStats(
  saved: PlayerWorldStatsEntity,
  worlds: string[],
  player: LivePlayer | undefined,
): PlayerStatsDto {
  const live =
    player?.world === saved.world && player.at >= saved.lastSeenAt
      ? player
      : null;
  const stats = live?.stats ?? saved.stats;
  return {
    minecraftUUID: saved.minecraftUUID,
    minecraftNickname: saved.minecraftNickname,
    world: saved.world,
    worlds,
    online: player?.online ?? false,
    vitals: player?.vitals ?? null,
    lastSeenAt: live?.at ?? saved.lastSeenAt,
    updatedAt: live && live.at > saved.updatedAt ? live.at : saved.updatedAt,
    summary: computeSummary(stats, live?.totals ?? saved),
    stats,
  };
}

/** A player who has just arrived in a new world may not be in the database yet. */
function addWorldOf(player: LivePlayer | undefined, worlds: string[]) {
  return player && !worlds.includes(player.world)
    ? [player.world, ...worlds]
    : worlds;
}

function toStatsRow(player: LivePlayer): PlayerWorldStatsEntity {
  return {
    minecraftUUID: player.uuid,
    minecraftNickname: player.name,
    world: player.world,
    stats: player.stats,
    ...player.totals,
    lastSeenAt: player.at,
    updatedAt: player.at,
  };
}

function toLivePlayer(saved: PlayerWorldStatsEntity): LivePlayer {
  return {
    uuid: saved.minecraftUUID,
    name: saved.minecraftNickname,
    world: saved.world,
    online: false,
    vitals: null,
    at: saved.lastSeenAt,
    stats: saved.stats,
    totals: {
      distanceCm: saved.distanceCm,
      blocksMined: saved.blocksMined,
      playTimeTicks: saved.playTimeTicks,
    },
  };
}

function toLiveStats(
  player: LivePlayer,
  changes: MinecraftStats,
): LivePlayerStatsDto {
  return {
    minecraftUUID: player.uuid,
    world: player.world,
    online: player.online,
    at: player.at,
    vitals: player.vitals,
    ...computeSummary(player.stats, player.totals),
    stats: changes,
  };
}
