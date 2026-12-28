import { Injectable, MessageEvent, OnModuleDestroy } from '@nestjs/common';
import { Response } from 'express';
import {
  EMPTY,
  fromEvent,
  interval,
  map,
  merge,
  Observable,
  ReplaySubject,
  takeUntil,
  tap,
} from 'rxjs';

/** Traefik and browsers cut a connection that stays silent for too long. */
export const PING_INTERVAL_MS = 20_000;

/** Turns values into an event stream (@Sse) for browsers, which may stay open for hours. */
@Injectable()
export class PublicStreamsService implements OnModuleDestroy {
  private readonly shutdown = new ReplaySubject<void>(1);

  /** An open stream would keep the HTTP server from closing. */
  onModuleDestroy() {
    this.shutdown.next();
  }

  /** Each value as an event named `type`, plus pings, until the browser leaves or `values` ends. */
  open<T extends object>(
    type: string,
    values: Observable<T>,
    response: Response,
  ): Observable<MessageEvent> {
    // The browser may have left during the queries made before this call. Nest only waits for the
    // "close" event, already gone: the subscription would then never end.
    if (response.destroyed || response.closed) {
      return EMPTY;
    }

    // Express also sends HEAD requests here. Never ended, the answer would block the next request
    // of the same connection.
    if (response.req.method === 'HEAD') {
      return EMPTY;
    }

    const valuesEnd = new ReplaySubject<void>(1);
    const events = values.pipe(
      tap({ complete: () => valuesEnd.next() }),
      map((data) => ({ type, data })),
    );
    const pings = interval(PING_INTERVAL_MS).pipe(
      tap(() => dropStalledClient(response)),
      map(() => ({ type: 'ping', data: {} })),
      takeUntil(valuesEnd),
    );
    return merge(events, pings).pipe(
      takeUntil(fromEvent(response, 'close')),
      takeUntil(this.shutdown.pipe(tap(() => closeConnectionAfter(response)))),
    );
  }
}

/** Kept alive, the connection would delay the end of the HTTP server by several seconds. */
function closeConnectionAfter(response: Response) {
  const { socket } = response;
  response.once('finish', () => socket.end());
}

/** A client that no longer reads would pile up messages in memory. EventSource comes back alone. */
function dropStalledClient(response: Response) {
  if (response.writableNeedDrain) {
    response.destroy();
  }
}
