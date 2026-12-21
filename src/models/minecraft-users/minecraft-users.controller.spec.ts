import { Response } from 'express';
import { MinecraftUsersController } from './minecraft-users.controller';
import { MinecraftUsersService } from './minecraft-users.service';

describe('MinecraftUsersController', () => {
  const response = () => {
    const res = { status: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  };

  it.each([
    [true, 200],
    [false, 404],
  ])('a known player (%p) answers %p', async (exists, status) => {
    const service = { isMcUserExist: jest.fn().mockResolvedValue(exists) };
    const controller = new MinecraftUsersController(
      service as unknown as MinecraftUsersService,
    );
    const res = response();

    await controller.isMinecraftUserExist(
      '069a79f4-44e9-4726-a5be-fca90e38aaf5',
      res as unknown as Response,
    );

    expect(res.status).toHaveBeenCalledWith(status);
  });
});
