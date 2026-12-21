import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isProduction } from '../../config/env';
import { UserEntity, UserRole } from '../../models/users/user.entity';
import {
  loadSigningKey,
  PublicJwk,
  SigningKey,
  TOKEN_ALGORITHM,
} from './signing-key';

/** The services allowed to receive a token (the `aud` claim). */
export const TOKEN_AUDIENCES = ['archive', 'elytra'] as const;
export type TokenAudience = typeof TOKEN_AUDIENCES[number];

export const TOKEN_LIFETIME_SECONDS = 10 * 60;
export const DEFAULT_TOKEN_ISSUER = 'https://litopia.fr';

/** What a token says about a player. */
export interface TokenClaims {
  iss: string;
  aud: TokenAudience;
  /** Discord ID */
  sub: string;
  /** Discord nickname */
  name: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface IssuedToken {
  token: string;
  /** Seconds */
  expiresIn: number;
}

const NOT_CONFIGURED =
  'Tokens are not configured on this server (JWT_PRIVATE_KEY)';

/**
 * Short signed tokens that let the other Litopia APIs (archive, game) know who a player is,
 * without sharing any secret: they check the signature with the public keys of the JWKS.
 */
@Injectable()
export class TokenService {
  private readonly key: SigningKey | null;
  readonly issuer: string;

  constructor(
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    this.key = loadSigningKey(
      configService.get<string>('JWT_PRIVATE_KEY'),
      isProduction(configService),
    );
    this.issuer =
      configService.get<string>('JWT_ISSUER')?.trim() || DEFAULT_TOKEN_ISSUER;
  }

  static isAudience(value: unknown): value is TokenAudience {
    return (TOKEN_AUDIENCES as readonly unknown[]).includes(value);
  }

  issue(user: UserEntity, audience: unknown): IssuedToken {
    if (!this.key) {
      throw new ServiceUnavailableException(NOT_CONFIGURED);
    }
    if (!TokenService.isAudience(audience)) {
      throw new BadRequestException(
        `audience must be one of: ${TOKEN_AUDIENCES.join(', ')}`,
      );
    }
    const token = this.jwtService.sign(
      { name: user.discordNickname, role: user.role },
      {
        algorithm: TOKEN_ALGORITHM,
        privateKey: this.key.privateKeyPem,
        keyid: this.key.kid,
        issuer: this.issuer,
        audience,
        subject: user.discordID,
        expiresIn: TOKEN_LIFETIME_SECONDS,
      },
    );
    return { token, expiresIn: TOKEN_LIFETIME_SECONDS };
  }

  jwks(): { keys: PublicJwk[] } {
    if (!this.key) {
      throw new ServiceUnavailableException(NOT_CONFIGURED);
    }
    return { keys: [this.key.publicJwk] };
  }
}
