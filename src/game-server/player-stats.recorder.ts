import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import {
  PlayerSnapshot,
  PlayerStatsStore,
  PlayerTotals,
} from './player-stats.store';

const FLUSH_INTERVAL_MS = 60_000;

/**
 * Writes what the game server sends, one query at a time and in order, without making the live
 * stream wait for the database.
 * Full statistics are written at once, live totals at most once a minute per player. What could
 * not be written stays here until the next minute, or until newer values replace it.
 */
@Injectable()
export class PlayerStatsRecorder implements OnModuleDestroy {
  private readonly logger = new Logger(PlayerStatsRecorder.name);
  private readonly pendingSnapshots = new Map<string, PlayerSnapshot>();
  private readonly pendingTotals = new Map<string, PlayerTotals>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly store: PlayerStatsStore) {}

  recordSnapshot(snapshot: PlayerSnapshot) {
    const key = keyOf(snapshot);
    this.pendingSnapshots.set(key, snapshot);
    // The totals waiting there are older
    this.pendingTotals.delete(key);
    this.enqueue(() => this.writeSnapshots());
  }

  recordTotals(totals: PlayerTotals) {
    this.pendingTotals.set(keyOf(totals), totals);
  }

  /** Writes everything that is waiting. */
  @Interval(FLUSH_INTERVAL_MS)
  flush(): Promise<void> {
    return this.enqueue(async () => {
      await this.writeSnapshots();
      await this.writeTotals();
    });
  }

  async onModuleDestroy() {
    await this.flush();
  }

  private enqueue(write: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(write);
    return this.queue;
  }

  private async writeSnapshots() {
    await this.writeAll(this.pendingSnapshots, async (snapshot) => {
      await this.store.saveSnapshot(snapshot);
      await this.store.recordActivity(snapshot.uuid, snapshot.at);
    });
  }

  private async writeTotals() {
    const writable = new Map(this.pendingTotals);
    for (const key of this.pendingSnapshots.keys()) {
      // Written first, these totals would make the full statistics look out of date
      writable.delete(key);
    }
    await this.writeAll(
      this.pendingTotals,
      (totals) => this.store.saveTotals(totals),
      writable,
    );
  }

  /** Writes each value, and forgets those that were written. Never throws. */
  private async writeAll<T>(
    pending: Map<string, T>,
    write: (value: T) => Promise<void>,
    selection = new Map(pending),
  ) {
    let failures = 0;
    let lastError: Error;
    for (const [key, value] of selection) {
      try {
        await write(value);
        // A newer value may have come during the query
        if (pending.get(key) === value) {
          pending.delete(key);
        }
      } catch (error) {
        failures += 1;
        lastError = error;
      }
    }
    if (failures > 0) {
      this.logger.error(
        `Statistics of ${failures} player(s) not saved, next try within a minute: ${lastError.message}`,
      );
    }
  }
}

function keyOf({ uuid, world }: { uuid: string; world: string }): string {
  return `${uuid} ${world}`;
}
