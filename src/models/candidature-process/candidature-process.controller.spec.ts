import { HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { UserEntity, UserRole } from '../users/user.entity';
import { CandidatureProcessController } from './candidature-process.controller';
import { CandidatureProcessService } from './candidature-process.service';

describe('CandidatureProcessController', () => {
  const user = Object.assign(new UserEntity(), {
    discordID: '42',
    role: UserRole.GHOST,
  });
  const candidature = {
    minecraftUUID: '069a79f4-44e9-4726-a5be-fca90e38aaf5',
    candidature: 'x'.repeat(1024),
  };
  const response = () => {
    const res = { status: jest.fn(), json: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  };

  const controllerReturning = (result: unknown) =>
    new CandidatureProcessController({
      postCandidature: jest.fn().mockResolvedValue(result),
    } as unknown as CandidatureProcessService);

  it('answers 200 with the updated user', async () => {
    const updated = Object.assign(new UserEntity(), {
      ...user,
      role: UserRole.CANDIDATE,
    });
    const res = response();

    await controllerReturning(updated).postCandidature(
      { user } as unknown as Request,
      res as unknown as Response,
      candidature,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(updated);
  });

  it('answers with the code of a refused candidature', async () => {
    const error = { code: HttpStatus.BAD_REQUEST, message: 'refused' };
    const res = response();

    await controllerReturning(error).postCandidature(
      { user } as unknown as Request,
      res as unknown as Response,
      candidature,
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(error);
  });
});
