// No @prisma/client import, not even a type: isOfficerRole is called from client
// components (the users table, team rosters, the detail sheets), which would drag
// the ORM into their bundles. RoleValue is the same string union, kept honest
// against the schema by lib/enums.prisma-sync.ts.
import { ROLE, type RoleValue } from "@/lib/enums";

export type OfficerRoleValue =
  typeof ROLE.NORTHEASTERN_ADMIN | typeof ROLE.SUPER_ADMIN;

/**
 * The officer roles. Also the roles someone can be promoted to, since every
 * promotion lands on one of them (see promotableRoles in accountPolicy.ts).
 */
export const OFFICER_ROLES: OfficerRoleValue[] = [
  ROLE.NORTHEASTERN_ADMIN,
  ROLE.SUPER_ADMIN,
];

/** Every role from lowest to highest. Promoting moves a person rightwards. */
export const ROLES_LOW_TO_HIGH = [
  ROLE.NORTHEASTERN_STUDENT,
  ROLE.NORTHEASTERN_ADMIN,
  ROLE.SUPER_ADMIN,
] as const satisfies readonly RoleValue[];

/**
 * Fails to compile when a role is missing from ROLES_LOW_TO_HIGH. A missing
 * role has no rank, so promotableRoles would quietly offer that person nothing.
 */
export type EveryRoleRanked = Assert<
  [Exclude<RoleValue, (typeof ROLES_LOW_TO_HIGH)[number]>] extends [never]
    ? true
    : false
>;
type Assert<T extends true> = T;

export function isOfficer(user: { role: RoleValue }) {
  return isOfficerRole(user.role);
}

/**
 * {@link isOfficer} keyed on a plain string.
 *
 * The denormalized UI shapes in types/dashboard.ts widen every enum to `string`,
 * so a roster row cannot be passed to isOfficer directly. Both read the same
 * OFFICER_ROLES list, which is the point: the officer badge shown in the UI can
 * never disagree with the gate that requireOfficer actually enforces.
 */
export function isOfficerRole(role: string): boolean {
  return (OFFICER_ROLES as string[]).includes(role);
}

/**
 * The narrower tier inside {@link isOfficer}. The club starts it with the
 * president, vice president and website lead, and any super admin can promote
 * others to it (promotableRoles in accountPolicy.ts).
 *
 * Nothing distinguished SUPER_ADMIN from NORTHEASTERN_ADMIN before this -- both
 * were just "officer" -- so this is the first place the two diverge. It exists
 * for invite-only teams (see lib/auth/teamPolicy.ts), where "any officer" is
 * too wide a door.
 */
export function isSuperAdmin(user: { role: RoleValue }) {
  return user.role === ROLE.SUPER_ADMIN;
}

/** {@link isSuperAdmin} keyed on a plain string, for the same reason as {@link isOfficerRole}. */
export function isSuperAdminRole(role: string): boolean {
  return role === ROLE.SUPER_ADMIN;
}
