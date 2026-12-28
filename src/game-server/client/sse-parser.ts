export interface SseMessage {
  event: string;
  data: string;
}

/** Complete statistics of a player take a few hundred kB: anything longer than this is not ours. */
const DEFAULT_MAX_MESSAGE_LENGTH = 8 * 1024 * 1024;

const LINE_END = /\r\n|\n|\r/;

/**
 * Reads a text/event-stream, whatever the size of the chunks: a chunk may end in the middle of a
 * line, of a CRLF or of a UTF-8 character.
 * `id` and `retry` are ignored: the game server sends everything again at each connection.
 */
export class SseParser {
  private readonly decoder = new TextDecoder('utf-8');
  private pendingLine = '';
  private endedWithCarriageReturn = false;

  private eventName = '';
  private dataLines: string[] = [];
  private dataLength = 0;
  private skipping = false;

  constructor(
    private readonly onSkipped: () => void = () => undefined,
    private readonly maxMessageLength = DEFAULT_MAX_MESSAGE_LENGTH,
  ) {}

  /** Returns the messages completed by this chunk, in order. */
  push(chunk: Uint8Array): SseMessage[] {
    let text = this.decoder.decode(chunk, { stream: true });
    if (text === '') {
      return [];
    }

    // The line already ended with the "\r" of the previous chunk
    if (this.endedWithCarriageReturn && text.startsWith('\n')) {
      text = text.slice(1);
    }
    this.endedWithCarriageReturn = text.endsWith('\r');

    const lines = text.split(LINE_END);
    lines[0] = this.pendingLine + lines[0];
    this.pendingLine = lines.pop();
    this.limitPendingLine();

    const messages: SseMessage[] = [];
    for (const line of lines) {
      const message = this.readLine(line);
      if (message) {
        messages.push(message);
      }
    }
    return messages;
  }

  private readLine(line: string): SseMessage | null {
    if (line === '') {
      return this.endMessage();
    }
    if (this.skipping || line.startsWith(':')) {
      return null;
    }

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') {
      this.eventName = value;
    }
    if (field === 'data') {
      this.addData(value);
    }
    return null;
  }

  private addData(value: string) {
    this.dataLength += value.length;
    if (this.dataLength > this.maxMessageLength) {
      this.skipMessage();
      return;
    }
    this.dataLines.push(value);
  }

  private endMessage(): SseMessage | null {
    const message = {
      event: this.eventName || 'message',
      data: this.dataLines.join('\n'),
    };
    const complete = this.dataLines.length > 0 && !this.skipping;

    this.eventName = '';
    this.dataLines = [];
    this.dataLength = 0;
    this.skipping = false;
    return complete ? message : null;
  }

  private limitPendingLine() {
    if (this.pendingLine.length <= this.maxMessageLength) {
      return;
    }
    this.skipMessage();
    // Not an empty string: the rest of this line would then look like the end of the message
    this.pendingLine = ':';
  }

  private skipMessage() {
    if (!this.skipping) {
      this.onSkipped();
    }
    this.skipping = true;
    this.dataLines = [];
  }
}
