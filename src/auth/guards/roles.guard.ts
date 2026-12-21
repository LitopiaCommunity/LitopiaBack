import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserEntity, UserRole } from '../../models/users/user.entity';
import { ROLES_KEY } from './roles.decorator';

/**
 * Lets through a logged-in user whose Litopia role is in the route's @Roles(...).
 * Not logged in: 401. Logged in with another role: 403.
 * Without @Roles, any logged-in user goes through.
 *
 * @example
 *   @UseGuards(RolesGuard)
 *   @Roles(...STAFF_ROLES)
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const user = <UserEntity | undefined>req.user;
    if (!req.isAuthenticated?.() || !user) {
      throw new UnauthorizedException('You must be logged in');
    }

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!roles || roles.length === 0) {
      return true;
    }
    if (!roles.includes(user.role)) {
      throw new ForbiddenException('Your Litopia role does not allow this');
    }
    return true;
  }
}
