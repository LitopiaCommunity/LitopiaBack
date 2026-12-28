import {
  BadRequestException,
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  Sse,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { Viewer } from '../models/users/user-visibility';
import { LivePlayerStatsDto } from './dto/live-player-stats.dto';
import { PlayerStatsDto } from './dto/player-stats.dto';
import { isWorldName } from './game-server-events';
import { PlayerStatsService } from './player-stats.service';
import { PublicStreamsService } from './public-streams.service';

@ApiTags('minecraft-users')
@ApiExtraModels(LivePlayerStatsDto)
@Controller('api/minecraft-users')
export class PlayerStatsController {
  constructor(
    private readonly playerStats: PlayerStatsService,
    private readonly publicStreams: PublicStreamsService,
  ) {}

  @Get(':uuid/stats')
  @ApiOperation({ summary: 'Statistics of a player on the Minecraft server' })
  @ApiParam({
    name: 'uuid',
    required: true,
    description: 'The unique identifier of minecraft user',
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'world',
    required: false,
    description: 'World (season), by default the last one played',
    schema: { type: 'string' },
  })
  @ApiResponse({
    status: 200,
    description: 'Statistics of the player in this world',
    type: PlayerStatsDto,
  })
  @ApiResponse({
    status: 400,
    description: 'The provided string is not a valid uuid or world',
  })
  @ApiResponse({ status: 404, description: 'No statistics for this player' })
  getPlayerStats(
    @Param('uuid', new ParseUUIDPipe()) uuid: string,
    @Query('world') world: unknown,
    @Req() req: Request,
  ): Promise<PlayerStatsDto> {
    return this.playerStats.getStats(
      uuid.toLowerCase(),
      readWorld(world),
      <Viewer>req.user,
    );
  }

  @Sse(':uuid/stats/stream')
  @ApiOperation({
    summary: 'Statistics of a player on the Minecraft server, live',
    description:
      'Server-sent events: `stats` (at once if the player is known, then at each new value, with ' +
      'only the entries that changed) and `ping` every 20 s. Before the first visit of a player, ' +
      'only `ping` is sent.',
  })
  @ApiParam({
    name: 'uuid',
    required: true,
    description: 'The unique identifier of minecraft user',
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiResponse({
    status: 200,
    description: 'Data of each `stats` event',
    content: {
      'text/event-stream': {
        schema: { $ref: getSchemaPath(LivePlayerStatsDto) },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'The provided string is not a valid uuid',
  })
  @ApiResponse({ status: 404, description: 'This player is not public' })
  async streamPlayerStats(
    @Param('uuid', new ParseUUIDPipe()) uuid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Observable<MessageEvent>> {
    const stats = await this.playerStats.watchStats(
      uuid.toLowerCase(),
      <Viewer>req.user,
    );
    return this.publicStreams.open('stats', stats, res);
  }
}

function readWorld(world: unknown): string | undefined {
  if (world === undefined || world === '') {
    return undefined;
  }
  if (!isWorldName(world)) {
    throw new BadRequestException('Invalid world');
  }
  return world;
}
