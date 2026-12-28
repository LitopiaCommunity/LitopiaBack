import { Controller, Get, MessageEvent, Req, Res, Sse } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { Viewer } from '../models/users/user-visibility';
import { OnlinePlayersDto } from './dto/online-players.dto';
import { GameServerService } from './game-server.service';
import { PublicStreamsService } from './public-streams.service';

@ApiTags('game-server')
@ApiExtraModels(OnlinePlayersDto)
@Controller('api/game-server')
export class GameServerController {
  constructor(
    private readonly gameServer: GameServerService,
    private readonly publicStreams: PublicStreamsService,
  ) {}

  @Get('players')
  @ApiOperation({ summary: 'Players connected to the Minecraft server' })
  @ApiResponse({
    status: 200,
    description: 'Number and list of the connected players',
    type: OnlinePlayersDto,
  })
  getOnlinePlayers(@Req() req: Request): OnlinePlayersDto {
    return this.gameServer.getPlayers(<Viewer>req.user);
  }

  @Sse('players/stream')
  @ApiOperation({
    summary: 'Players connected to the Minecraft server, live',
    description:
      'Server-sent events: `players` (at once, then at each change) and `ping` every 20 s.',
  })
  @ApiResponse({
    status: 200,
    description: 'Data of each `players` event',
    content: {
      'text/event-stream': {
        schema: { $ref: getSchemaPath(OnlinePlayersDto) },
      },
    },
  })
  streamOnlinePlayers(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Observable<MessageEvent> {
    return this.publicStreams.open(
      'players',
      this.gameServer.watchPlayers(<Viewer>req.user),
      res,
    );
  }
}
