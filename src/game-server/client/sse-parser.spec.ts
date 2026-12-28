import { SseMessage, SseParser } from './sse-parser';

const encode = (text: string) => new TextEncoder().encode(text);

function parseInChunks(text: string, chunkSize: number): SseMessage[] {
  const parser = new SseParser();
  const bytes = encode(text);
  const messages: SseMessage[] = [];
  for (let start = 0; start < bytes.length; start += chunkSize) {
    messages.push(...parser.push(bytes.slice(start, start + chunkSize)));
  }
  return messages;
}

describe('SseParser', () => {
  const stream =
    ': ping\n\n' +
    'event: hello\ndata: {"name":"Éloïse 🐉"}\n\n' +
    'event:no-space\ndata:1\ndata:  2\ndata\nid: 7\nretry: 10\n\n' +
    'event: without-data\n\n' +
    'data: default name\n\n';
  const expected = [
    { event: 'hello', data: '{"name":"Éloïse 🐉"}' },
    { event: 'no-space', data: '1\n 2\n' },
    { event: 'message', data: 'default name' },
  ];

  // Chunks of 1 to 7 bytes cut every line end and every multi-byte character
  it.each([1, 2, 3, 4, 5, 6, 7, 10_000])(
    'reads the same messages in chunks of %p bytes, with LF, CRLF or CR',
    (chunkSize) => {
      expect(parseInChunks(stream, chunkSize)).toEqual(expected);
      expect(parseInChunks(stream.replace(/\n/g, '\r\n'), chunkSize)).toEqual(
        expected,
      );
      expect(parseInChunks(stream.replace(/\n/g, '\r'), chunkSize)).toEqual(
        expected,
      );
    },
  );

  it('keeps an unfinished message for later', () => {
    const parser = new SseParser();

    expect(parser.push(encode('event: a\ndata: 1\n'))).toEqual([]);
    expect(parser.push(encode('\n'))).toEqual([{ event: 'a', data: '1' }]);
  });

  it.each([1, 8, 10_000])(
    'skips a message that is too long, then goes on (chunks of %p bytes)',
    (chunkSize) => {
      const skipped = jest.fn();
      const parser = new SseParser(skipped, 20);
      const bytes = encode(
        `event: big\ndata: ${'x'.repeat(100)}\ndata: y\n\n` +
          `event: long\n${'data: 1234567\n'.repeat(5)}\n` +
          'event: small\ndata: ok\n\n',
      );
      const messages: SseMessage[] = [];
      for (let start = 0; start < bytes.length; start += chunkSize) {
        messages.push(...parser.push(bytes.slice(start, start + chunkSize)));
      }

      expect(messages).toEqual([{ event: 'small', data: 'ok' }]);
      expect(skipped).toHaveBeenCalledTimes(2);
    },
  );
});
