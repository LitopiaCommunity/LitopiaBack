import { ConfigService } from '@nestjs/config';

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);

/**
 * Environment variables are always strings ("false" is truthy in JavaScript), so a boolean
 * variable must be parsed, never read with `configService.get<boolean>()`.
 * Only "true", "1", "yes" and "on" (any case) are true; anything else, or no value, is false.
 */
export function parseBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value !== 'string') {
    return false;
  }
  return TRUE_VALUES.has(value.trim().toLowerCase());
}

/** True when the app runs in production (`PRODUCTION=true`). */
export function isProduction(configService: ConfigService): boolean {
  return parseBoolean(configService.get<string>('PRODUCTION'));
}
