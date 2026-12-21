import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { UserEntity } from '../../models/users/user.entity';
import { RequireSessionGuard } from '../guards/require-session.guard';
import { IssuedToken, TOKEN_AUDIENCES, TokenService } from './token.service';

@ApiTags('auth')
@Controller('api')
export class TokenController {
  constructor(private readonly tokenService: TokenService) {}

  /**
   * GET /api/auth/token?audience=archive
   * A 10-minute token telling another Litopia API who the logged-in player is.
   */
  @Get('auth/token')
  @ApiCookieAuth()
  @ApiOperation({
    summary:
      'A short signed token (JWT ES256, 10 minutes) for another Litopia API. ' +
      'Verify it with /api/.well-known/jwks.json.',
  })
  @ApiQuery({ name: 'audience', enum: TOKEN_AUDIENCES })
  @ApiResponse({ status: 200, description: '{ token, expiresIn }' })
  @ApiResponse({ status: 400, description: 'Unknown audience' })
  @ApiResponse({ status: 401, description: 'Not logged in' })
  @ApiResponse({ status: 503, description: 'Tokens are not configured' })
  @Header('Cache-Control', 'no-store')
  @UseGuards(RequireSessionGuard)
  token(@Req() req: Request, @Query('audience') audience: string): IssuedToken {
    return this.tokenService.issue(<UserEntity>req.user, audience);
  }

  /**
   * GET /api/.well-known/jwks.json
   * The public keys that verify the tokens.
   */
  @Get('.well-known/jwks.json')
  @ApiOperation({ summary: 'Public keys (JWKS) that verify the tokens.' })
  @ApiResponse({ status: 503, description: 'Tokens are not configured' })
  @Header('Cache-Control', 'public, max-age=300')
  jwks() {
    return this.tokenService.jwks();
  }
}
