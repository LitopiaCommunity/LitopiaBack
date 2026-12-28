import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PlayerSnapshot, PlayerStatsStore } from './player-stats.store';

const FLUSH_INTERVAL_MS = 60_000;

interface PendingWrite {
  snapshot: PlayerSnapshot;
  /** The last activity to give to the account, or null to leave the account alone. */
  activityAt: Date | null;
}

/**
 * Writes what the game server sends, one query at a time and in order, without making the live
 * stream wait for the database.
 * An arrival or a departure is written at once, live values at most once a minute per player. What
 * could not be written stays here until the next minute, or until newer values replace it.
 */
@Injectable()
export class PlayerStatsRecorder implements OnModuleDestroy {
  private readonly logger = new Logger(PlayerStatsRecorder.name);
  private readonly pendingWrites = new Map<string, PendingWrite>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly store: PlayerStatsStore) {}

  /** A player joins, leaves, or was there while the API was off: also moves the last activity. */
  recordVisit(snapshot: PlayerSnapshot) {
    const key = keyOf(snapshot);
    this.pendingWrites.set(key, { snapshot, activityAt: snapshot.at });
    this.enqueue(() => this.writeAll([key]));
  }

  recordLive(snapshot: PlayerSnapshot) {
    const key = keyOf(snapshot);
    // The last visit may still be waiting for the database: its activity must not be lost
    const activityAt = this.pendingWrites.get(key)?.activityAt ?? null;
    this.pendingWrites.set(key, { snapshot, activityAt });
  }

  /** Writes everything that is waiting. */
  @Interval(FLUSH_INTERVAL_MS)
  flush(): Promise<void> {
    return this.enqueue(() => this.writeAll([...this.pendingWrites.keys()]));
  }

  async onModuleDestroy() {
    await this.flush();
  }

  private enqueue(write: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(write);
    return this.queue;
  }

  /** Writes the last value of each key, and forgets those that were written. Never throws. */
  private async writeAll(keys: string[]) {
    let failures = 0;
    let lastError: Error;
    for (const key of keys) {
      try {
        await this.writeOne(key);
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

  private async writeOne(key: string) {
    const pending = this.pendingWrites.get(key);
    if (!pending) {
      return;
    }
    const { snapshot, activityAt } = pending;
    await this.store.saveSnapshot(snapshot);
    if (activityAt) {
      await this.store.recordActivity(snapshot.uuid, activityAt);
    }
    // A newer value may have come during the queries
    if (this.pendingWrites.get(key) === pending) {
      this.pendingWrites.delete(key);
    }
  }
}

function keyOf({ uuid, world }: PlayerSnapshot): string {
  return `${uuid} ${world}`;
}
