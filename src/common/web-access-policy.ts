const allowedWebRoles: ReadonlySet<string> = new Set([
  'platform_owner',
  'manager',
  'commercial',
  'merchandiser',
]);

export const FIELD_OPERATOR_ROLES = ['commercial', 'merchandiser'] as const;
const fieldOperatorRoleSet: ReadonlySet<string> = new Set(FIELD_OPERATOR_ROLES);

/** New roles are denied until explicitly approved for this channel. */
export function canAccessWebRole(role: string): boolean {
  return allowedWebRoles.has(role);
}

/** Commercial & merchandiser execute field work and plan their own routes. */
export function isFieldOperatorRole(role: string): boolean {
  return fieldOperatorRoleSet.has(role);
}

/** Company manager oversees setup, associations, quota approvals and audit. */
export function isCompanyManagerRole(role: string): boolean {
  return role === 'manager';
}
