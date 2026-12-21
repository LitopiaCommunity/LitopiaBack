import { TypeormStore } from 'connect-typeorm';
import { ISession } from 'connect-typeorm';
import { Repository } from 'typeorm';

type Callback = (error?: unknown) => void;
type StoreOptions = ConstructorParameters<typeof TypeormStore>[0];

const ONE_DAY_SECONDS = 24 * 60 * 60;

/**
 * connect-typeorm 2.0.0 with two of its bugs fixed:
 * - `touch` calls its callback twice when the cookie has an expiry date (always the case here),
 *   so express-session ends the response twice;
 * - `destroy` doesn't wait for the database and leaves its error unhandled: under Node 15+ an
 *   unhandled rejection stops the process, so a database hiccup during a logout would stop the API.
 * `get` and `set` (with the cleanup of expired sessions) are the library's.
 */
export class SessionStore extends TypeormStore {
  private sessions: Repository<ISession>;

  constructor(options?: StoreOptions) {
    super(options);

    this.touch = (sid: string, sess: any, fn?: Callback) => {
      this.sessions
        .createQueryBuilder()
        .update()
        .set({ expiredAt: Date.now() + ttlSeconds(sess) * 1000 })
        .whereInIds([sid])
        .execute()
        .then(
          () => fn?.(),
          (error) => fn?.(error),
        );
    };

    this.destroy = (sid: string | string[], fn?: Callback) => {
      const ids = Array.isArray(sid) ? sid : [sid];
      Promise.all(ids.map((id) => this.sessions.softDelete({ id }))).then(
        () => fn?.(),
        (error) => fn?.(error),
      );
    };
  }

  connect(repository: Repository<ISession>): this {
    this.sessions = repository;
    return super.connect(repository);
  }
}

/** Same lifetime as connect-typeorm's: what is left of the cookie, or one day. */
function ttlSeconds(sess: any): number {
  const maxAge = sess?.cookie?.maxAge;
  return typeof maxAge === 'number'
    ? Math.floor(maxAge / 1000)
    : ONE_DAY_SECONDS;
}
