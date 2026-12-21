import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SessionEntity } from './session.entity';
import { ISession } from 'connect-typeorm';

@Injectable()
export class SessionsService {
  // Only gives the repository to the session store (src/auth/session/session-store.ts)
  constructor(
    @InjectRepository(SessionEntity)
    public sessionsRepository: Repository<ISession>,
  ) {}
}
