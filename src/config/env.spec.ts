import { ConfigService } from '@nestjs/config';
import { isProduction, parseBoolean } from './env';

describe('parseBoolean', () => {
  it.each(['true', 'TRUE', ' True ', '1', 'yes', 'on'])(
    'reads %p as true',
    (value) => {
      expect(parseBoolean(value)).toBe(true);
    },
  );

  it.each(['false', 'FALSE', '0', 'no', 'off', '', 'nope'])(
    'reads %p as false',
    (value) => {
      expect(parseBoolean(value)).toBe(false);
    },
  );

  it('reads a missing value as false', () => {
    expect(parseBoolean(undefined)).toBe(false);
    expect(parseBoolean(null)).toBe(false);
  });

  it('keeps real booleans', () => {
    expect(parseBoolean(true)).toBe(true);
    expect(parseBoolean(false)).toBe(false);
  });
});

describe('isProduction', () => {
  const config = (env: Record<string, string>) => new ConfigService(env);

  it('is true with PRODUCTION=true', () => {
    expect(isProduction(config({ PRODUCTION: 'true' }))).toBe(true);
  });

  it('is false with PRODUCTION=false (a non-empty string)', () => {
    expect(isProduction(config({ PRODUCTION: 'false' }))).toBe(false);
  });

  it('is false without PRODUCTION', () => {
    expect(isProduction(config({}))).toBe(false);
  });
});
