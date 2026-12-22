import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from './user.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let usersService: jest.Mocked<
    Pick<UsersService, 'updateLastUpdate' | 'getAllUsersWithRoles'>
  >;
  let controller: UsersController;

  beforeEach(() => {
    usersService = {
      updateLastUpdate: jest.fn().mockResolvedValue({ discordID: '42' }),
      getAllUsersWithRoles: jest.fn().mockResolvedValue([]),
    } as any;
    controller = new UsersController(
      usersService as unknown as UsersService,
      new ConfigService({ API_LOCAL_KEY: 'the-local-key' }),
    );
  });

  describe('last-update (called by the Minecraft server)', () => {
    it('updates the player with the right API key', async () => {
      await controller.updateLastUpdate('uuid', { apiKey: 'the-local-key' });

      expect(usersService.updateLastUpdate).toHaveBeenCalledWith('uuid');
    });

    it('refuses a wrong or missing API key', async () => {
      await expect(
        controller.updateLastUpdate('uuid', { apiKey: 'wrong' }),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        controller.updateLastUpdate('uuid', { apiKey: undefined }),
      ).rejects.toThrow(UnauthorizedException);
      expect(usersService.updateLastUpdate).not.toHaveBeenCalled();
    });
  });

  it('by-roles accepts a single role as well as a list', async () => {
    await controller.getUserByRoles(
      { userRoles: UserRole.LITOPIEN as any },
      {} as any,
    );
    await controller.getUserByRoles(
      {
        userRoles: [UserRole.LITOPIEN, UserRole.LITOGOD],
      },
      {} as any,
    );

    expect(usersService.getAllUsersWithRoles).toHaveBeenNthCalledWith(1, [
      UserRole.LITOPIEN,
    ]);
    expect(usersService.getAllUsersWithRoles).toHaveBeenNthCalledWith(2, [
      UserRole.LITOPIEN,
      UserRole.LITOGOD,
    ]);
  });
});
