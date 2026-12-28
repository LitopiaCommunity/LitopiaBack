import { MessageEvent } from '@nestjs/common';
import { EventEmitter } from 'events';
import { Response } from 'express';
import { Subject } from 'rxjs';
import {
  PING_INTERVAL_MS,
  PublicStreamsService,
} from './public-streams.service';

describe('PublicStreamsService', () => {
  let streams: PublicStreamsService;
  let values: Subject<{ n: number }>;
  let response: any;
  let received: MessageEvent[];
  let completed: boolean;

  const open = () =>
    streams.open('stats', values, response as Response).subscribe({
      next: (event) => received.push(event),
      complete: () => (completed = true),
    });

  beforeEach(() => {
    // Jest 28 can't put `performance` back under Node 22
    jest.useFakeTimers({ doNotFake: ['performance'] });
    streams = new PublicStreamsService();
    values = new Subject();
    response = Object.assign(new EventEmitter(), {
      destroyed: false,
      closed: false,
      writableNeedDrain: false,
      req: { method: 'GET' },
      destroy: jest.fn(() => response.emit('close')),
      socket: { end: jest.fn() },
    });
    received = [];
    completed = false;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sends the values, and a ping every 20 s', () => {
    open();
    values.next({ n: 1 });
    jest.advanceTimersByTime(2 * PING_INTERVAL_MS);

    expect(PING_INTERVAL_MS).toBe(20_000);
    expect(received).toEqual([
      { type: 'stats', data: { n: 1 } },
      { type: 'ping', data: {} },
      { type: 'ping', data: {} },
    ]);
  });

  it('leaves nothing behind when the browser goes away', () => {
    open();
    response.emit('close');

    expect(completed).toBe(true);
    expect(values.observed).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('opens nothing for a browser that is already gone', () => {
    response.destroyed = true;
    open();

    expect(completed).toBe(true);
    expect(values.observed).toBe(false);
  });

  it('stops the pings when there will be no more values', () => {
    open();
    values.complete();

    expect(completed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('drops a client that no longer reads', () => {
    open();
    response.writableNeedDrain = true;
    jest.advanceTimersByTime(PING_INTERVAL_MS);

    expect(response.destroy).toHaveBeenCalled();
    expect(values.observed).toBe(false);
  });

  it('ends every stream when the API stops, even one opened later', () => {
    open();
    streams.onModuleDestroy();
    response.emit('finish');
    expect(completed).toBe(true);
    expect(values.observed).toBe(false);
    expect(response.socket.end).toHaveBeenCalled();

    completed = false;
    open();
    expect(completed).toBe(true);
  });
});
