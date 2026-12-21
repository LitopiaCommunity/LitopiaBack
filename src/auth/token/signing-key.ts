import { Logger } from '@nestjs/common';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  JsonWebKey,
  KeyObject,
} from 'crypto';

export const TOKEN_ALGORITHM = 'ES256';

/** The public half of a signing key, as published in the JWKS. */
export interface PublicJwk extends JsonWebKey {
  kid: string;
  use: 'sig';
  alg: typeof TOKEN_ALGORITHM;
}

export interface SigningKey {
  kid: string;
  /** PEM (PKCS#8) of the private key */
  privateKeyPem: string;
  publicJwk: PublicJwk;
}

/**
 * The key that signs short tokens for the other Litopia APIs, from JWT_PRIVATE_KEY: an EC P-256
 * private key in PEM, encoded in base64 on one line (so it fits in a .env file).
 *
 * Tokens are a new feature, so a missing or broken key never stops the app: it returns null and
 * the token routes answer 503. Outside production a missing key is replaced by a throwaway one
 * (tokens then stop verifying at the next restart).
 */
export function loadSigningKey(
  encodedKey: string | undefined,
  production: boolean,
  logger: Pick<Logger, 'warn' | 'error'> = new Logger('Tokens'),
): SigningKey | null {
  const value = encodedKey?.trim();
  if (!value) {
    if (production) {
      logger.error(
        'JWT_PRIVATE_KEY is not set: /api/auth/token and /api/.well-known/jwks.json answer 503.',
      );
      return null;
    }
    logger.warn(
      'JWT_PRIVATE_KEY is not set: using a throwaway key until the next restart (development only).',
    );
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    return toSigningKey(privateKey);
  }

  try {
    const pem = Buffer.from(value, 'base64').toString('utf8');
    const privateKey = createPrivateKey(pem);
    if (
      privateKey.asymmetricKeyType !== 'ec' ||
      privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    ) {
      throw new Error('it is not an EC P-256 key (ES256)');
    }
    return toSigningKey(privateKey);
  } catch (error) {
    logger.error(
      `JWT_PRIVATE_KEY can't be read (${
        (error as Error).message
      }): the token routes answer 503. ` +
        'It must be an EC P-256 private key in PEM, encoded in base64 (see the README).',
    );
    return null;
  }
}

function toSigningKey(privateKey: KeyObject): SigningKey {
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  const kid = thumbprint(jwk);
  return {
    kid,
    privateKeyPem: privateKey
      .export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    publicJwk: {
      kty: jwk.kty,
      crv: jwk.crv,
      x: jwk.x,
      y: jwk.y,
      kid,
      use: 'sig',
      alg: TOKEN_ALGORITHM,
    },
  };
}

/** RFC 7638 thumbprint: the kid changes only when the key changes. */
function thumbprint(jwk: JsonWebKey): string {
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  return createHash('sha256').update(canonical).digest('base64url');
}
