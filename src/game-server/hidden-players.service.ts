import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Observable, Subject } from 'rxjs';
import { isDeepStrictEqual } from 'util';
import { PlayerStatsStore } from './player-stats.store';

const REFRESH_INTERVAL_MS = 60_000;

/**
 * The players linked to a hidden account (HIDDEN_ROLES), kept in memory: the live streams need the
 * answer for each value, without a query. A change of role is taken into account within a minute.
 */
@Injectable()
export class HiddenPlayersService implements OnModuleInit {
  private readonly logger = new Logger(HiddenPlayersService.name);
  /** Null until the first successful reading. */
  private uuids: ReadonlySet<string> | null = null;
  private readonly changes = new Subject<void>();

  constructor(private readonly store: PlayerStatsStore) {}

  async onModuleInit() {
    await this.refresh();
  }

  /** Reads the list again. Never throws: without the database, the last known list stays. */
  @Interval(REFRESH_INTERVAL_MS)
  async refresh() {
    try {
      const uuids = new Set(await this.store.findHiddenPlayers());
      if (isDeepStrictEqual(uuids, this.uuids)) {
        return;
      }
      this.uuids = uuids;
    } catch (error) {
      this.logger.error(`Hidden players not read: ${error.message}`);
      return;
    }
    this.changes.next();
  }

  /** As long as the list is unknown, every player is hidden. */
  isHidden(uuid: string): boolean {
    return this.uuids?.has(uuid) ?? true;
  }

  /** Emits each time the list of hidden players changes. */
  watchChanges(): Observable<void> {
    return this.changes.asObservable();
  }
}
