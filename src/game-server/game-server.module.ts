import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from '../models/users/user.entity';
import { GameServerController } from './game-server.controller';
import { GameServerService } from './game-server.service';
import { PlayerAccountsService } from './player-accounts.service';
import { PlayerStatsController } from './player-stats.controller';
import { PlayerStatsRecorder } from './player-stats.recorder';
import { PlayerStatsService } from './player-stats.service';
import { PlayerStatsStore } from './player-stats.store';
import { PlayerWorldStatsEntity } from './player-world-stats.entity';
import { PublicStreamsService } from './public-streams.service';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([PlayerWorldStatsEntity, UserEntity]),
  ],
  providers: [
    GameServerService,
    PlayerAccountsService,
    PlayerStatsRecorder,
    PlayerStatsService,
    PlayerStatsStore,
    PublicStreamsService,
  ],
  controllers: [GameServerController, PlayerStatsController],
})
export class GameServerModule {}
