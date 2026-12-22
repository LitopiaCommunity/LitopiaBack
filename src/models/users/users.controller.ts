import {
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { UsersService } from './users.service';
import {
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserEntity, UserRole } from './user.entity';
import { ConfigService } from '@nestjs/config';
import {
  canSeeHiddenAccounts,
  HIDDEN_ROLES,
  PublicUser,
  toPublicUser,
  Viewer,
} from './user-visibility';

@ApiTags('users')
@Controller('api/users')
export class UsersController {
  private readonly API_LOCAL_KEY =
    this.configService.get<string>('API_LOCAL_KEY');
  private readonly logger = new Logger(UsersController.name);

  constructor(
    private usersService: UsersService,
    private configService: ConfigService,
  ) {}

  @Get()
  @ApiResponse({
    status: 200,
    description: 'List of user is loaded',
    type: UserEntity,
    isArray: true,
  })
  async getAllUser(@Req() req: Request): Promise<PublicUser[]> {
    const viewer = <Viewer>req.user;
    const everyAccount = canSeeHiddenAccounts(viewer);
    const users = await this.usersService.findAll();
    return users
      .filter((user) => everyAccount || !HIDDEN_ROLES.includes(user.role))
      .map((user) => toPublicUser(user, viewer));
  }

  @Get('by-roles')
  @ApiQuery({
    name: 'userRoles',
    enum: UserRole,
    isArray: true,
  })
  @ApiResponse({
    status: 200,
    description: 'List of user is loaded',
    type: UserEntity,
    isArray: true,
  })
  async getUserByRoles(
    @Query() userRoles: { userRoles: UserRole[] },
    @Req() req: Request,
  ): Promise<PublicUser[]> {
    if (typeof userRoles.userRoles !== 'object') {
      userRoles.userRoles = [userRoles.userRoles];
    }
    const viewer = <Viewer>req.user;
    const roles = userRoles.userRoles.filter(
      (role) => canSeeHiddenAccounts(viewer) || !HIDDEN_ROLES.includes(role),
    );
    const users = await this.usersService.getAllUsersWithRoles(roles);
    return users.map((user) => toPublicUser(user, viewer));
  }

  @Get('by-nickname')
  @ApiQuery({
    name: 'nickname',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'User is loaded',
    type: UserEntity,
  })
  async getUserByNickname(
    @Query() minecraftPseudo: { nickname: string },
    @Req() req: Request,
  ): Promise<PublicUser | null> {
    const viewer = <Viewer>req.user;
    const user = await this.usersService.getUserByNickname(
      minecraftPseudo.nickname,
    );
    // A hidden account answers like an unknown nickname
    if (
      !user ||
      (HIDDEN_ROLES.includes(user.role) && !canSeeHiddenAccounts(viewer))
    ) {
      return null;
    }
    return toPublicUser(user, viewer);
  }

  @Post(':uuid/last-update')
  @ApiParam({ name: 'uuid', required: true })
  @ApiBody({ description: 'API Key', required: true })
  @ApiResponse({
    status: 200,
    description: 'User last update timestamp has been updated',
    type: UserEntity,
  })
  async updateLastUpdate(
    @Param('uuid') uuid: string,
    @Body() { apiKey }: { apiKey: string },
  ): Promise<UserEntity> {
    if (apiKey !== this.API_LOCAL_KEY) {
      this.logger.warn(`Invalid API Key: ${apiKey}`);
      throw new UnauthorizedException('Invalid API Key');
    }

    return this.usersService.updateLastUpdate(uuid);
  }
}
