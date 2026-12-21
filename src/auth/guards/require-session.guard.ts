import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

/**
 * Same check as AuthenticatedGuard (a logged-in session), but answers 401 instead of 403.
 * For new routes only: existing routes keep AuthenticatedGuard and its 403, which the Front expects.
 */
@Injectable()
export class RequireSessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (!req.isAuthenticated?.() || !req.user) {
      throw new UnauthorizedException('You must be logged in');
    }
    return true;
  }
}
