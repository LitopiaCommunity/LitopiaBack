import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserEntity, UserRole } from '../users/user.entity';
import { CandidatureProcessService } from './candidature-process.service';

/** The checks made before a candidature is posted on Discord. */
describe('CandidatureProcessService.postCandidature', () => {
  const candidature = {
    minecraftUUID: '069a79f4-44e9-4726-a5be-fca90e38aaf5',
    candidature: 'x'.repeat(1024),
  };
  const ghost = () =>
    Object.assign(new UserEntity(), { discordID: '42', role: UserRole.GHOST });

  let mcAPIService: { getMcProfileFromUUID: jest.Mock };
  let mcUserService: { isMcUserExist: jest.Mock; createUser: jest.Mock };
  let userService: { create: jest.Mock };
  let service: CandidatureProcessService;

  beforeEach(() => {
    mcAPIService = { getMcProfileFromUUID: jest.fn() };
    mcUserService = {
      isMcUserExist: jest.fn().mockResolvedValue(false),
      createUser: jest.fn(),
    };
    userService = { create: jest.fn() };
    service = new CandidatureProcessService(
      mcAPIService as any,
      mcUserService as any,
      userService as any,
      {} as any,
      {} as any,
      new ConfigService({}),
    );
  });

  it.each([
    UserRole.CANDIDATE,
    UserRole.LITOPIEN,
    UserRole.REFUSED,
    UserRole.BAN,
  ])('refuses a user who is not a ghost (%p)', async (role) => {
    const user = Object.assign(ghost(), { role });

    expect(await service.postCandidature(user, candidature)).toEqual({
      code: HttpStatus.BAD_REQUEST,
      message: 'You can not candidate if you already have been candidate',
    });
    expect(userService.create).not.toHaveBeenCalled();
  });

  it('refuses a Minecraft account already used by someone else', async () => {
    mcUserService.isMcUserExist.mockResolvedValue(true);

    expect(await service.postCandidature(ghost(), candidature)).toMatchObject({
      code: HttpStatus.BAD_REQUEST,
      message: 'This minecraft user is already used',
    });
    expect(userService.create).not.toHaveBeenCalled();
  });

  it('refuses an unknown Minecraft UUID', async () => {
    mcAPIService.getMcProfileFromUUID.mockResolvedValue(undefined);

    expect(await service.postCandidature(ghost(), candidature)).toMatchObject({
      code: HttpStatus.BAD_REQUEST,
      message: 'The provided minecraft UUID is not found',
    });
    expect(mcUserService.createUser).not.toHaveBeenCalled();
  });
});
