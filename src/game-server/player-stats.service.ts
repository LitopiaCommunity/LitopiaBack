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
import { HiddenPlayersService } from './hidden-players.service';
import { computeSummary } from './player-stats-totals';
import { PlayerStatsStore } from './player-stats.store';
import { PlayerWorldStatsEntity } from './player-world-stats.entity';

/** The statistics of a player as visitors see them: the saved ones, completed by the live ones. */
@Injectable()
export class PlayerStatsService {
  constructor(
    private readonly store: PlayerStatsStore,
    private readonly gameServer: GameServerService,
    private readonly hiddenPlayers: HiddenPlayersService,
  ) {}

  /** Statistics in `world`, by default the last one played. */
  async getStats(
    uuid: string,
    world: string | undefined,
    viewer: Viewer,
  ): Promise<PlayerStatsDto> {
    await this.checkVisible(uuid, viewer);
    const worlds = await this.store.findWorlds(uuid);
    if (worlds.length === 0) {
      throw unknownPlayer();
    }
    const saved = await this.store.findStats(uuid, world ?? worlds[0]);
    if (!saved) {
      throw unknownPlayer();
    }
    return toPlayerStats(saved, worlds, this.gameServer.getLivePlayer(uuid));
  }

  /**
   * The last known values, if any, then each new one.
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
      : await this.store.findLastTotals(uuid);

    const stats = defer(() => {
      const changes = this.gameServer.watchLivePlayer(uuid);
      const current =
        this.gameServer.getLivePlayer(uuid) ?? (saved && toLivePlayer(saved));
      const values = current ? changes.pipe(startWith(current)) : changes;
      return values.pipe(map(toLiveStats));
    });
    return canSeeHiddenAccounts(viewer)
      ? stats
      : stats.pipe(takeUntil(this.watchHiding(uuid)));
  }

  private watchHiding(uuid: string): Observable<void> {
    return this.hiddenPlayers
      .watchChanges()
      .pipe(filter(() => this.hiddenPlayers.isHidden(uuid)));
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
  return {
    minecraftUUID: saved.minecraftUUID,
    minecraftNickname: saved.minecraftNickname,
    world: saved.world,
    worlds,
    online: player?.online ?? false,
    lastSeenAt: live?.at ?? saved.lastSeenAt,
    updatedAt: live && live.at > saved.updatedAt ? live.at : saved.updatedAt,
    summary: computeSummary(saved.stats, live?.totals ?? saved),
    stats: saved.stats,
  };
}

function toLivePlayer(saved: PlayerWorldStatsEntity): LivePlayer {
  return {
    uuid: saved.minecraftUUID,
    world: saved.world,
    online: false,
    at: saved.lastSeenAt,
    totals: {
      distanceCm: saved.distanceCm,
      blocksMined: saved.blocksMined,
      playTimeTicks: saved.playTimeTicks,
    },
  };
}

function toLiveStats(player: LivePlayer): LivePlayerStatsDto {
  return {
    minecraftUUID: player.uuid,
    online: player.online,
    at: player.at,
    ...player.totals,
  };
}
