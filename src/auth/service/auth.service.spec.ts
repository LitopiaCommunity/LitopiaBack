import { BotUtilityService } from '../../bot/utils/bot-utility.service';
import { UserEntity, UserRole } from '../../models/users/user.entity';
import { UsersService } from '../../models/users/users.service';
import { UserDetails } from '../utils/authentication.types';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const details: UserDetails = {
    username: 'Steve',
    discriminator: '0',
    discordId: '42',
    avatar: 'new-avatar',
    accessToken: 'access',
    refreshToken: 'refresh',
  };
  let usersService: jest.Mocked<
    Pick<UsersService, 'findOne' | 'update' | 'create' | 'updateRole'>
  >;
  let botUtils: jest.Mocked<
    Pick<BotUtilityService, 'automaticallyConnectUserToDiscordServer'>
  >;
  let service: AuthService;

  beforeEach(() => {
    usersService = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      create: jest.fn(async (user) => Object.assign(new UserEntity(), user)),
      updateRole: jest.fn().mockResolvedValue(undefined),
    } as any;
    botUtils = {
      automaticallyConnectUserToDiscordServer: jest
        .fn()
        .mockResolvedValue(undefined),
    } as any;
    service = new AuthService(usersService as any, botUtils as any);
  });

  it('updates the Discord name and avatar of a known user, keeping the rest', async () => {
    const known = Object.assign(new UserEntity(), {
      discordID: '42',
      discordNickname: 'OldName',
      discordAvatar: 'old-avatar',
      role: UserRole.LITOPIEN,
    });
    usersService.findOne.mockResolvedValue(known);

    const user = await service.validateUser(details);

    expect(user).toMatchObject({
      discordID: '42',
      discordNickname: 'Steve',
      discordAvatar: 'new-avatar',
      role: UserRole.LITOPIEN,
    });
    expect(usersService.update).toHaveBeenCalledWith('42', user);
    expect(usersService.create).not.toHaveBeenCalled();
    expect(
      botUtils.automaticallyConnectUserToDiscordServer,
    ).not.toHaveBeenCalled();
  });

  it('adds a new user to the Discord server and creates them as a ghost', async () => {
    usersService.findOne.mockResolvedValue(null);

    const user = await service.validateUser(details);

    expect(
      botUtils.automaticallyConnectUserToDiscordServer,
    ).toHaveBeenCalledWith(details);
    expect(usersService.create).toHaveBeenCalledWith({
      discordID: '42',
      discordNickname: 'Steve',
      discordAvatar: 'new-avatar',
    });
    expect(usersService.updateRole).toHaveBeenCalledWith(user, UserRole.GHOST);
  });
});
