import { UserEntity } from '../../models/users/user.entity';
import { AuthenticationTypes } from './authentication.types';
import { SessionSerializer } from './session.serializer';

describe('SessionSerializer', () => {
  const user = Object.assign(new UserEntity(), {
    discordID: '42',
    discordNickname: 'Steve',
    candidature: 'a long text that must not go into the session',
  });
  const authService = { findUser: jest.fn() };
  const serializer = new SessionSerializer(
    authService as unknown as AuthenticationTypes,
  );

  it('keeps only the Discord ID in the session', () => {
    const done = jest.fn();

    serializer.serializeUser(user, done);

    expect(done).toHaveBeenCalledWith(null, { discordID: '42' });
  });

  it('reloads the user from the database on each request', async () => {
    authService.findUser.mockResolvedValue(user);
    const done = jest.fn();

    await serializer.deserializeUser({ discordID: '42' }, done);

    expect(authService.findUser).toHaveBeenCalledWith('42');
    expect(done).toHaveBeenCalledWith(null, user);
  });

  it('logs out a session whose user no longer exists', async () => {
    authService.findUser.mockResolvedValue(undefined);
    const done = jest.fn();

    await serializer.deserializeUser({ discordID: 'gone' }, done);

    expect(done).toHaveBeenCalledWith(null, null);
  });
});
