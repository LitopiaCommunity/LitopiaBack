import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { SessionsModule } from './models/sessions/sessions.module';
import * as passport from 'passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { UsersModule } from './models/users/users.module';
import { AuthModule } from './auth/auth.module';
import { MinecraftUsersModule } from './models/minecraft-users/minecraft-users.module';
import { CandidatureProcessModule } from './models/candidature-process/candidature-process.module';
import { MinecraftApiModule } from './api/minecraft-api/minecraft-api.module';
import { DiscordModule } from '@discord-nestjs/core';
import { GatewayIntentBits } from 'discord.js';
import { BotModule } from './bot/src/bot.module';
import { BotFunctionModule } from './bot/utils/bot.function.module';
import { ScheduleModule } from '@nestjs/schedule';
import { LitopiaSchedulerModule } from './scheduler/litopia-scheduler.module';
import { SessionsService } from './models/sessions/sessions.service';
import { createSessionMiddleware } from './auth/session/session.config';
import { createTypeOrmOptions } from './database/typeorm-options';
import { GameServerModule } from './game-server/game-server.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot(),
    PassportModule.register({ session: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: createTypeOrmOptions,
      inject: [ConfigService],
    }),
    DiscordModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        token: configService.get<string>('DISCORD_CLIENT_TOKEN'),
        discordClientOptions: {
          intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.GuildMessageReactions,
            GatewayIntentBits.GuildMembers,
            GatewayIntentBits.DirectMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildVoiceStates,
          ],
        },
      }),
    }),
    BotModule,
    BotFunctionModule,
    CandidatureProcessModule,
    UsersModule,
    MinecraftUsersModule,
    MinecraftApiModule,
    AuthModule,
    SessionsModule,
    LitopiaSchedulerModule,
    GameServerModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  constructor(
    private readonly configService: ConfigService,
    private readonly sessionsService: SessionsService,
  ) {}

  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(
        createSessionMiddleware(
          this.configService,
          this.sessionsService.sessionsRepository,
        ),
        passport.initialize(),
        passport.session(),
      )
      .forRoutes('*');
  }
}
