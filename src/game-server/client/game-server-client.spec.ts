import { FakeGameServer, waitFor } from '../../testing/fake-game-server';
import {
  GameServerClient,
  GameServerClientOptions,
} from './game-server-client';
import { SseMessage } from './sse-parser';

/** The client against a real HTTP server, with short delays. */
describe('GameServerClient', () => {
  let server: FakeGameServer;
  let client: GameServerClient;
  let messages: SseMessage[];
  let disconnections: number;
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };

  const startClient = (options: Partial<GameServerClientOptions> = {}) => {
    client = new GameServerClient({
      eventsUrl: options.eventsUrl ?? `${server.url}/events`,
      token: server.token,
      onMessage: (message) => messages.push(message),
      onDisconnected: () => (disconnections += 1),
      timings: {
        minRetryDelayMs: 20,
        maxRetryDelayMs: 80,
        silenceTimeoutMs: 1_000,
      },
      logger,
      ...options,
    });
    client.start();
  };
  const names = () => messages.map((message) => message.event);

  beforeEach(async () => {
    messages = [];
    disconnections = 0;
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    server = new FakeGameServer();
    await server.start();
  });

  afterEach(async () => {
    await client.stop();
    await server.stop();
  });

  it('receives the events in order', async () => {
    startClient();
    await waitFor(() => server.subscriberCount === 1);

    server.send('a', { n: 1 });
    server.write(': ping\n\n');
    server.send('b', { n: 2 });
    server.send('c', { n: 3 });

    await waitFor(() => messages.length === 3);
    expect(names()).toEqual(['a', 'b', 'c']);
  });

  it('goes on after an error in the handling of an event', async () => {
    startClient({
      onMessage: (message) => {
        if (message.event === 'bad') {
          throw new Error('boom');
        }
        messages.push(message);
      },
    });
    await waitFor(() => server.subscriberCount === 1);

    server.send('bad', {});
    server.send('good', {});

    await waitFor(() => messages.length === 1);
    expect(names()).toEqual(['good']);
    expect(server.requests).toHaveLength(1);
  });

  it('comes back after a cut', async () => {
    startClient();
    await waitFor(() => server.subscriberCount === 1);
    server.send('before', {});
    await waitFor(() => messages.length === 1);

    server.dropSubscribers();

    await waitFor(() => server.requests.length === 2);
    await waitFor(() => server.subscriberCount === 1);
    expect(disconnections).toBe(1);
    server.send('after', {});
    await waitFor(() => messages.length === 2);
    expect(names()).toEqual(['before', 'after']);
  });

  it('waits for a server that is off, then connects', async () => {
    const { port, url } = server;
    await server.stop();
    startClient({ eventsUrl: `${url}/events` });
    await waitFor(() => disconnections >= 3);
    // The same problem is logged once, not at each attempt
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toContain('ECONNREFUSED');

    await server.start(port);

    await waitFor(() => server.subscriberCount === 1);
  });

  it('waits longer and longer, up to the maximum', async () => {
    startClient({ token: 'wrong' });

    await waitFor(() => server.requests.length === 6);
    const delays = server.requests
      .slice(1)
      .map((date, index) => date - server.requests[index]);
    [20, 40, 80, 80, 80].forEach((expected, index) => {
      // Timers may fire a little early or late
      expect(delays[index]).toBeGreaterThanOrEqual(expected - 5);
    });
  });

  it('says clearly that the token is refused, without showing it', async () => {
    startClient({ token: 'a-secret-that-is-wrong' });

    await waitFor(() => server.requests.length === 3);

    const logged = JSON.stringify([
      logger.log.mock.calls,
      logger.warn.mock.calls,
      logger.error.mock.calls,
    ]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logged).toContain('refuses GAME_SERVER_TOKEN (401)');
    expect(logged).not.toContain('a-secret-that-is-wrong');
    expect(messages).toEqual([]);
  });

  it('cuts a connection that stays silent, but not one that only pings', async () => {
    startClient({
      timings: {
        minRetryDelayMs: 20,
        maxRetryDelayMs: 80,
        silenceTimeoutMs: 150,
      },
    });
    await waitFor(() => server.subscriberCount === 1);
    for (let ping = 0; ping < 6; ping += 1) {
      server.write(': ping\n\n');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(server.requests).toHaveLength(1);

    await waitFor(() => server.requests.length === 2);
    expect(logger.error.mock.calls[0][0]).toContain('nothing received');
  });

  it('stops at once, connected or waiting to try again', async () => {
    startClient();
    await waitFor(() => server.subscriberCount === 1);
    await client.stop();
    await waitFor(() => server.subscriberCount === 0);

    startClient({
      token: 'wrong',
      timings: { minRetryDelayMs: 60_000, maxRetryDelayMs: 60_000 },
    });
    await waitFor(() => disconnections === 2);
    await client.stop();
    expect(server.requests).toHaveLength(2);
  });
});
