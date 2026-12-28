import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'timers/promises';
import { SseMessage, SseParser } from './sse-parser';

export interface GameServerClientTimings {
  minRetryDelayMs: number;
  maxRetryDelayMs: number;
  /** The game server writes at least a comment every 15 s: after this silence, the link is dead. */
  silenceTimeoutMs: number;
}

const DEFAULT_TIMINGS: GameServerClientTimings = {
  minRetryDelayMs: 1_000,
  maxRetryDelayMs: 30_000,
  silenceTimeoutMs: 45_000,
};

export interface GameServerClientOptions {
  eventsUrl: string;
  token: string;
  /** Called in order, one message at a time. */
  onMessage: (message: SseMessage) => void;
  /** Called at the end of each connection, and after each failed attempt. */
  onDisconnected: () => void;
  timings?: Partial<GameServerClientTimings>;
  logger?: Pick<Logger, 'log' | 'warn' | 'error'>;
}

interface ConnectionEnd {
  reason: string;
  connectedForMs: number;
}

/**
 * Stays connected to the event stream (SSE) of the Minecraft server until `stop`.
 * The token never appears in the logs.
 */
export class GameServerClient {
  private readonly timings: GameServerClientTimings;
  private readonly logger: Pick<Logger, 'log' | 'warn' | 'error'>;
  private readonly stopController = new AbortController();
  private running: Promise<void> = Promise.resolve();
  private lastLoggedReason = '';

  constructor(private readonly options: GameServerClientOptions) {
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.logger = options.logger ?? new Logger(GameServerClient.name);
  }

  start() {
    this.running = this.stayConnected();
  }

  /** Resolves once the connection is closed. */
  async stop() {
    this.stopController.abort();
    await this.running;
  }

  private get stopped() {
    return this.stopController.signal.aborted;
  }

  private async stayConnected() {
    let delayMs = this.timings.minRetryDelayMs;
    while (!this.stopped) {
      const end = await this.readStream();
      this.callSafely(() => this.options.onDisconnected());
      if (this.stopped) {
        return;
      }

      this.logOnce(end.reason);
      // A server that accepts then drops the connection at once must not be called every second
      if (end.connectedForMs >= this.timings.maxRetryDelayMs) {
        delayMs = this.timings.minRetryDelayMs;
      }
      await this.wait(delayMs);
      delayMs = Math.min(delayMs * 2, this.timings.maxRetryDelayMs);
    }
  }

  /** One connection, from the request to its end. Never throws. */
  private async readStream(): Promise<ConnectionEnd> {
    const connection = new AbortController();
    const abort = () => connection.abort();
    this.stopController.signal.addEventListener('abort', abort);
    let silent = false;
    const silenceTimer = setTimeout(() => {
      silent = true;
      connection.abort();
    }, this.timings.silenceTimeoutMs);

    let connectedAt: number | null = null;
    let reason = 'the game server closed the connection';
    try {
      const response = await this.connect(connection.signal);
      connectedAt = Date.now();
      this.lastLoggedReason = '';
      this.logger.log('Connected to the game server');

      const parser = new SseParser(() =>
        this.logger.warn('Event of the game server ignored: too long'),
      );
      const reader = response.body.getReader();
      let chunk = await reader.read();
      while (!chunk.done) {
        silenceTimer.refresh();
        for (const message of parser.push(chunk.value)) {
          this.callSafely(() => this.options.onMessage(message));
        }
        chunk = await reader.read();
      }
    } catch (error) {
      reason = silent
        ? `nothing received for ${this.timings.silenceTimeoutMs / 1000} s`
        : describeError(error);
    } finally {
      clearTimeout(silenceTimer);
      this.stopController.signal.removeEventListener('abort', abort);
      connection.abort();
    }
    const connectedForMs = connectedAt === null ? 0 : Date.now() - connectedAt;
    return { reason, connectedForMs };
  }

  private async connect(signal: AbortSignal): Promise<Response> {
    const response = await fetch(this.options.eventsUrl, {
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${this.options.token}`,
      },
      // The token is for this server only
      redirect: 'error',
      signal,
    });
    if (response.status === 401) {
      throw new Error(
        'the game server refuses GAME_SERVER_TOKEN (401), both sides must have the same token',
      );
    }
    if (response.status !== 200) {
      throw new Error(`unexpected HTTP status ${response.status}`);
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.startsWith('text/event-stream')) {
      throw new Error(
        'the answer is not an event stream, check GAME_SERVER_URL',
      );
    }
    return response;
  }

  /** A mistake in the handling of one event must not end the stream. */
  private callSafely(callback: () => void) {
    try {
      callback();
    } catch (error) {
      this.logger.error(
        `Event of the game server not handled: ${describeError(error)}`,
      );
    }
  }

  /** The game server may be off for hours: the same reason is only logged once. */
  private logOnce(reason: string) {
    if (reason === this.lastLoggedReason) {
      return;
    }
    this.lastLoggedReason = reason;
    this.logger.error(
      `Not connected to the game server: ${reason}. Trying again until it works.`,
    );
  }

  private async wait(delayMs: number) {
    try {
      await sleep(delayMs, undefined, { signal: this.stopController.signal });
    } catch {
      // Stopped while waiting
    }
  }
}

/** `fetch` only says "fetch failed": the useful part (ECONNREFUSED…) is in the cause. */
function describeError(error: any): string {
  return (
    error?.cause?.code ??
    error?.cause?.message ??
    error?.message ??
    'unknown error'
  );
}
