import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Observable, Subject } from 'rxjs';
import { isDeepStrictEqual } from 'util';
import { HIDDEN_ROLES } from '../models/users/user-visibility';
import { PlayerStatsStore } from './player-stats.store';

const REFRESH_INTERVAL_MS = 60_000;

type AccountVisibility = 'visible' | 'hidden';

/**
 * Which players have an account on the site, and which of these accounts are hidden (HIDDEN_ROLES).
 * Kept in memory: the live streams need the answer for each value, without a query. A new account
 * or a change of role is taken into account within a minute.
 */
@Injectable()
export class PlayerAccountsService implements OnModuleInit {
  private readonly logger = new Logger(PlayerAccountsService.name);
  /** By player UUID. Null until the first successful reading. */
  private accounts: ReadonlyMap<string, AccountVisibility> | null = null;
  private readonly changes = new Subject<void>();

  constructor(private readonly store: PlayerStatsStore) {}

  async onModuleInit() {
    await this.refresh();
  }

  /** Reads the accounts again. Never throws: without the database, the last known ones stay. */
  @Interval(REFRESH_INTERVAL_MS)
  async refresh() {
    try {
      const accounts = await this.readAccounts();
      if (isDeepStrictEqual(accounts, this.accounts)) {
        return;
      }
      this.accounts = accounts;
    } catch (error) {
      this.logger.error(`Player accounts not read: ${error.message}`);
      return;
    }
    this.changes.next();
  }

  /** As long as the accounts are unknown, every player is hidden. */
  isHidden(uuid: string): boolean {
    if (!this.accounts) {
      return true;
    }
    return this.accounts.get(uuid) === 'hidden';
  }

  /** A player without any account, not even a hidden one. Nobody as long as the accounts are unknown. */
  isGuest(uuid: string): boolean {
    if (!this.accounts) {
      return false;
    }
    return !this.accounts.has(uuid);
  }

  /** Emits each time a player gets or loses an account, or is hidden or shown again. */
  watchChanges(): Observable<void> {
    return this.changes.asObservable();
  }

  private async readAccounts() {
    const accounts = new Map<string, AccountVisibility>();
    for (const { uuid, role } of await this.store.findAccounts()) {
      accounts.set(uuid, HIDDEN_ROLES.includes(role) ? 'hidden' : 'visible');
    }
    return accounts;
  }
}
