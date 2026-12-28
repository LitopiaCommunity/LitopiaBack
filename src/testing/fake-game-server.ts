import { createServer, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

/** The event stream of the Minecraft mod, driven by a test. */
export class FakeGameServer {
  readonly token = 'token-for-tests';
  /** Date of each request received. */
  readonly requests: number[] = [];
  private server: Server;
  private subscribers: ServerResponse[] = [];

  /** Sent to each new subscriber. */
  onSubscribe: (server: FakeGameServer) => void = () => undefined;

  async start(port = 0) {
    this.server = createServer((req, res) => {
      this.requests.push(Date.now());
      if (req.headers.authorization !== `Bearer ${this.token}`) {
        res.writeHead(401).end();
        return;
      }
      if (req.url !== '/events') {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
      });
      res.flushHeaders();
      this.subscribers.push(res);
      res.on('close', () => {
        this.subscribers = this.subscribers.filter((other) => other !== res);
      });
      this.onSubscribe(this);
    });
    await new Promise<void>((resolve) =>
      this.server.listen(port, '127.0.0.1', resolve),
    );
  }

  get port() {
    return (this.server.address() as AddressInfo).port;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  get subscriberCount() {
    return this.subscribers.length;
  }

  send(event: string, data: unknown) {
    this.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  write(text: string | Buffer) {
    this.subscribers.forEach((res) => res.write(text));
  }

  /** Cuts the connections without ending the answers properly. */
  dropSubscribers() {
    this.subscribers.forEach((res) => res.destroy());
  }

  async stop() {
    const closed = new Promise((resolve) => this.server.close(resolve));
    this.server.closeAllConnections();
    await closed;
  }
}

/** Waits until `condition` is true, two seconds at most. */
export async function waitFor(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 2_000;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(`Never happened: ${condition}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
