import { UserEntity, UserRole } from './user.entity';

/**
 * Who may see what in the member API. Anything not listed here stays in the database:
 * a new column is private until someone adds it to PublicUser.
 */

/** Roles whose accounts only the staff may list: never admitted, or excluded. */
export const HIDDEN_ROLES: readonly UserRole[] = [
  UserRole.GHOST,
  UserRole.BAN,
  UserRole.REFUSED,
];

/**
 * Players whose candidature was accepted. Their own candidature is public, and they may
 * read the pending ones.
 */
export const ACCEPTED_ROLES: readonly UserRole[] = [
  UserRole.PRETOPIEN,
  UserRole.LITOPIEN,
  UserRole.ACTIVE_LITOPIEN,
  UserRole.INACTIVE_LITOPIEN,
  UserRole.LITOGOD,
  UserRole.UNIQUE_GOD,
];

const STAFF: readonly UserRole[] = [UserRole.LITOGOD, UserRole.UNIQUE_GOD];

export type PublicUser = Pick<
  UserEntity,
  | 'discordID'
  | 'discordNickname'
  | 'discordAvatar'
  | 'role'
  | 'candidatureProposalAt'
  | 'candidatureAcceptedAt'
  | 'lastActivity'
> & {
  minecraftUser: { minecraftUUID: string; minecraftNickname: string } | null;
  candidature?: string;
};

/** The logged-in user of the request, if any. */
export type Viewer = Pick<UserEntity, 'discordID' | 'role'> | undefined;

export function canSeeHiddenAccounts(viewer: Viewer): boolean {
  return !!viewer && STAFF.includes(viewer.role);
}

export function toPublicUser(user: UserEntity, viewer: Viewer): PublicUser {
  const result: PublicUser = {
    discordID: user.discordID,
    discordNickname: user.discordNickname,
    discordAvatar: user.discordAvatar,
    role: user.role,
    candidatureProposalAt: user.candidatureProposalAt,
    candidatureAcceptedAt: user.candidatureAcceptedAt,
    lastActivity: user.lastActivity,
    minecraftUser: user.minecraftUser
      ? {
          minecraftUUID: user.minecraftUser.minecraftUUID,
          minecraftNickname: user.minecraftUser.minecraftNickname,
        }
      : null,
  };

  const mayReadCandidature =
    ACCEPTED_ROLES.includes(user.role) ||
    (!!viewer &&
      (viewer.discordID === user.discordID ||
        ACCEPTED_ROLES.includes(viewer.role)));
  if (mayReadCandidature) {
    result.candidature = user.candidature;
  }

  return result;
}
