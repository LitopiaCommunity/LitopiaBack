import { ISession } from 'connect-typeorm';
import { DataSource, Repository } from 'typeorm';
import { SessionEntity } from '../../models/sessions/session.entity';
import { createTestDataSource } from '../../testing/test-database';
import { SessionStore } from './session-store';

const DAY_MS = 24 * 60 * 60 * 1000;
const call = <T>(fn: (cb: (error?: unknown, result?: T) => void) => void) =>
  new Promise<T>((resolve, reject) =>
    fn((error, result) => (error ? reject(error) : resolve(result))),
  );

describe('SessionStore', () => {
  let dataSource: DataSource;
  let repository: Repository<ISession>;
  let store: SessionStore;
  const session = (discordID: string) => ({
    cookie: { maxAge: 30 * DAY_MS },
    passport: { user: { discordID } },
  });

  beforeEach(async () => {
    dataSource = await createTestDataSource();
    await dataSource.runMigrations();
    repository = dataSource.getRepository(SessionEntity);
    store = new SessionStore({ cleanupLimit: 100 }).connect(repository);
  });

  afterEach(() => dataSource.destroy());

  it('saves a session and reads it back', async () => {
    await call((cb) => store.set('sid', session('42'), cb));

    expect(await call((cb) => store.get('sid', cb))).toEqual(session('42'));
    const row = await repository.findOneBy({ id: 'sid' });
    expect(Number(row.expiredAt)).toBeGreaterThan(Date.now() + 29 * DAY_MS);
  });

  it('removes expired sessions when saving one', async () => {
    await repository.insert({
      id: 'expired',
      json: '{}',
      expiredAt: Date.now() - 1000,
    });

    await call((cb) => store.set('sid', session('42'), cb));

    const ids = (await repository.find({ withDeleted: true })).map((r) => r.id);
    expect(ids).toEqual(['sid']);
  });

  it('does not return an expired session', async () => {
    await repository.insert({
      id: 'sid',
      json: '{}',
      expiredAt: Date.now() - 1000,
    });

    expect(await call((cb) => store.get('sid', cb))).toBeUndefined();
  });

  it('touch extends the session and calls back exactly once', async () => {
    await repository.insert({
      id: 'sid',
      json: '{}',
      expiredAt: Date.now() + 1000,
    });
    const callback = jest.fn();

    await new Promise<void>((resolve) =>
      store.touch('sid', session('42'), (error) => {
        callback(error);
        setTimeout(resolve, 20);
      }),
    );

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(undefined);
    const row = await repository.findOneBy({ id: 'sid' });
    expect(Number(row.expiredAt)).toBeGreaterThan(Date.now() + 29 * DAY_MS);
  });

  it('destroy logs the session out', async () => {
    await call((cb) => store.set('sid', session('42'), cb));

    await call((cb) => store.destroy('sid', cb));

    expect(await call((cb) => store.get('sid', cb))).toBeUndefined();
  });

  it('destroy hands a database error to its callback instead of leaving it unhandled', async () => {
    const failing = {
      softDelete: jest.fn().mockRejectedValue(new Error('database down')),
    } as unknown as Repository<ISession>;
    const brokenStore = new SessionStore().connect(failing);

    await expect(call((cb) => brokenStore.destroy('sid', cb))).rejects.toThrow(
      'database down',
    );
  });
});
