import { HttpException } from '@nestjs/common';
import { Request, Response } from 'express';
import { UserEntity, UserRole } from '../../models/users/user.entity';
import { AuthController } from './auth.controller';

const response = () => {
  const res: Partial<Response> & { body?: unknown } = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn((body) => {
    res.body = body;
    return res as Response;
  });
  res.end = jest.fn().mockReturnValue(res);
  return res as Response & { body?: any };
};

describe('AuthController', () => {
  const controller = new AuthController();

  describe('redirect (end of the Discord login, in the popup)', () => {
    // The login flow is fragile (see commit 3c01d6b): Discord's Cross-Origin-Opener-Policy cuts
    // the popup from the site, which is told through BroadcastChannel / localStorage instead.
    it('tells the site the login is done, then closes or goes home', () => {
      const res = response();

      controller.redirect(res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.body).toContain(
        "new BroadcastChannel('litopia-auth').postMessage('login')",
      );
      expect(res.body).toContain("localStorage.setItem('litopia-auth'");
      expect(res.body).toContain('window.close()');
      expect(res.body).toContain("window.location.replace('/')");
    });
  });

  it('status returns the logged-in user', () => {
    const user = Object.assign(new UserEntity(), {
      discordID: '1',
      role: UserRole.GHOST,
    });

    expect(controller.status({ user } as unknown as Request)).toBe(user);
  });

  describe('logout', () => {
    it('destroys the session', () => {
      const destroy = jest.fn((cb) => cb());
      const res = response();

      controller.logout({ session: { destroy } } as unknown as Request, res);

      expect(destroy).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith({
        statusCode: 200,
        message: 'Logout successful',
      });
    });

    it('fails with 400 when the session cannot be destroyed', () => {
      const destroy = jest.fn((cb) => cb(new Error('store down')));

      expect(() =>
        controller.logout(
          { session: { destroy } } as unknown as Request,
          response(),
        ),
      ).toThrow(HttpException);
    });
  });
});
