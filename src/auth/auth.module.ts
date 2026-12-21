import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TokenController } from './token/token.controller';
import { TokenService } from './token/token.service';
import { AuthController } from './controller/auth.controller';
import { AuthService } from './service/auth.service';
import { DiscordStrategy } from './utils/discord.stretegie';
import { ConfigModule } from '@nestjs/config';
import { UsersModule } from '../models/users/users.module';
import { SessionSerializer } from './utils/session.serializer';
import { BotFunctionModule } from '../bot/utils/bot.function.module';

@Module({
  imports: [
    BotFunctionModule,
    ConfigModule,
    UsersModule,
    JwtModule.register({}),
  ],
  controllers: [AuthController, TokenController],
  providers: [
    DiscordStrategy,
    SessionSerializer,
    TokenService,
    {
      provide: 'AUTH_SERVICE',
      useClass: AuthService,
    },
  ],
  exports: [
    {
      provide: 'AUTH_SERVICE',
      useClass: AuthService,
    },
  ],
})
export class AuthModule {}
