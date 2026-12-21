import { ISession } from 'connect-typeorm';
import {
  Column,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/** A login session, stored by connect-typeorm (see src/auth/session). */
@Entity({ name: 'sessions' })
export class SessionEntity implements ISession {
  @Index()
  @Column('bigint')
  expiredAt: number;

  @PrimaryColumn('varchar', { length: 255 })
  id: string;

  @Column('text')
  json: string;

  // connect-typeorm looks for `destroyedAt`; the column keeps its original name
  @DeleteDateColumn({ name: 'deleteAt' })
  destroyedAt: Date;
}
