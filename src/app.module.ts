import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { SessionsModule } from './models/sessions/sessions.module';
import * as session from 'express-session';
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
import { isProduction } from './config/env';
import { SessionStore } from './auth/session/session-store';
import {
  buildSessionOptions,
  resolveSessionSecret,
  SESSION_CLEANUP_LIMIT,
} from './auth/session/session.config';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot(),
    PassportModule.register({ session: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        name: 'nestTypeOrm',
        type: 'postgres' as const,
        host: configService.get<string>('DATABASE_HOST'),
        port: parseInt(configService.get<string>('DATABASE_PORT')),
        username: configService.get<string>('DATABASE_USER'),
        password: configService.get<string>('DATABASE_PASS'),
        database: configService.get<string>('DATABASE_NAME'),
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        // The schema only changes through migrations (src/database/migrations), never at startup
        synchronize: false,
        logging: [],
      }),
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
    const production = isProduction(this.configService);
    const secret = resolveSessionSecret(
      this.configService.get<string>('SESSION_SECRET'),
      production,
    );
    // Sessions live in Postgres: they survive restarts and deployments
    const store = new SessionStore({
      cleanupLimit: SESSION_CLEANUP_LIMIT,
    }).connect(this.sessionsService.sessionsRepository);

    consumer
      .apply(
        session(buildSessionOptions({ secret, production, store })),
        passport.initialize(),
        passport.session(),
      )
      .forRoutes('*');
  }
}
