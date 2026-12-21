import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../models/users/user.entity';

export const ROLES_KEY = 'litopia:roles';

/** The Litopia roles allowed on a route or a controller; checked by RolesGuard. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** People who run the server (LitoGods and founders). */
export const STAFF_ROLES: readonly UserRole[] = [
  UserRole.LITOGOD,
  UserRole.UNIQUE_GOD,
];
