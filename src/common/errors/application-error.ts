export const errorMessages = {
  web_access_denied: 'This account is not enabled for the web application. Use the mobile application.',
  company_selection_required: 'This account has more than one company. Sign in through the company web address.',
  invitation_invalid: 'This invitation is invalid or has already been used.',
  invitation_expired: 'This invitation has expired. Request a new invitation.',
  invitation_unavailable: 'The company or user is not available for activation.',
  mail_not_configured: 'Invitation email delivery has not been configured.',
  visit_version_conflict: 'This visit has changed. Review the latest planning before saving.',
  platform_forbidden:
    'Only the global platform owner can perform this operation.',
  platform_scope_only: 'The global platform account cannot access company operations.',
  platform_company_not_found: 'The selected company was not found.',
  platform_company_suspended: 'This company is suspended. Reactivate it before changing its users.',
  platform_member_not_found:
    'The membership was not found within the selected company.',
  platform_role_in_use:
    'Remove customer assignments and finish open visits and workdays before changing this role.',
  platform_identity_exists:
    'An account already exists with this email address.',
  platform_hostname_exists: 'This hostname is already assigned or reserved.',
  platform_owner_protected:
    'A platform owner membership cannot be modified here.',
  team_forbidden: 'This membership cannot inspect the company team.',
  team_shared_identity: 'This identity belongs to more than one company. Contact the platform owner to update it.',
  field_role_required:
    'This account uses the web management application, not field execution.',
  field_management_forbidden:
    'This membership cannot manage company field operations.',
  field_member_not_found:
    'The active field member was not found within this company.',
  audit_required:
    'An exhibition audit is required for an attended Merchandiser visit.',
  invalid_audit: 'The exhibition audit contains invalid fields.',
  audit_photo_required:
    'An exhibition photograph is required for an attended Merchandiser visit.',
  audit_not_allowed:
    'Exhibition audits apply only to attended Merchandiser visits.',
  customer_management_forbidden:
    'This membership cannot manage the company customer portfolio.',
  customer_assignee_not_found:
    'The active assignee was not found within this company.',
  customer_not_found: 'A selected customer was not found within this company.',
  transaction_conflict:
    'The operation conflicted with another update. Retry the operation.',
  planning_forbidden: 'Only commercial members can plan their own visits.',
  customer_not_assigned:
    'The customer was not found within your assigned scope.',
  visit_slot_taken: 'A visit is already scheduled at this instant.',
  workday_date_completed:
    'Visits cannot be scheduled for a completed workday date.',
  customer_already_scheduled_this_week:
    'A customer cannot be scheduled more than once in the same week.',
  visit_frequency_limit_reached:
    'Visit frequency limit reached for this customer in the selected period.',
  quota_request_not_found:
    'The visit frequency request was not found within this company.',
  quota_request_already_reviewed:
    'This visit frequency request has already been reviewed.',
  quota_request_pending_exists:
    'Ya existe una solicitud pendiente para uno o más de los locales seleccionados.',
  quota_request_limit_not_higher:
    'El límite solicitado debe superar el límite actual de todos los locales seleccionados.',
  quota_request_item_not_found:
    'El detalle de la solicitud no fue encontrado en esta empresa.',
  quota_request_item_already_reviewed:
    'Este cliente de la solicitud ya fue respondido.',
  quota_request_limit_changed:
    'El límite actual del local ya no coincide con el límite anterior de la solicitud. No se aplicó el cambio.',
  close_reason_not_found: 'Close reason was not found within this company.',
  close_reason_exists: 'A close reason with this name already exists.',
  invalid_evidence:
    'Evidence must be a matching JPEG, PNG or WebP image of at most 1 MiB.',
  tenant_host_unknown: 'The request hostname is not assigned to a company.',
  invalid_credentials:
    'Correo o contraseña incorrectos.',
  account_locked:
    'Cuenta bloqueada temporalmente por demasiados intentos fallidos.',
  authentication_required: 'A valid active session is required.',
  existing_identity_password_mismatch:
    'The existing identity could not be verified.',
  invalid_time_zone: 'The company time zone is not supported.',
  idempotency_key_reused:
    'This operation key was already used with different input.',
  workday_already_started: 'A workday is already active.',
  active_workday_required: 'An active workday is required.',
  visit_not_found: 'The visit was not found within your authorized scope.',
  visit_not_pending: 'Only a pending visit can be checked into.',
  visit_scheduled_in_future:
    'This visit is scheduled for a future business date.',
  another_visit_active: 'Another visit is active. Close it before checking in.',
  visit_not_active: 'Only an active visit can be closed.',
  visits_remaining: 'Complete the visits due before closing the workday.',
  digital_disconnection_active: 'Field operations are closed after 19:00 hrs for digital disconnection.',
  outside_geofence: 'Check-in must be performed within 50 meters of the customer location.',
  storage_upload_failed: 'Failed to upload photo evidence to Cloudflare R2.',
  rate_limited: 'Too many requests. Try again later.',
  integration_unauthorized: 'Invalid or inactive integration API key.',
  integration_signature_invalid: 'Invalid or expired integration webhook signature.',
  order_not_found: 'The tracked order was not found within this company.',
  orders_forbidden: 'This membership cannot manage company order tracking.',
  customer_visit_today_conflict:
    'This customer already has a visit scheduled or completed today for your role.',
  customer_branch_exists:
    'A branch with this name already exists for this customer.',
  pause_already_active: 'A pause is already active for this workday.',
  active_pause_required: 'An active pause is required.',
  pause_reason_not_found:
    'The selected pause reason was not found or is inactive.',
  pause_reason_exists: 'A pause reason with this name already exists.',
  visit_active_pause_blocked:
    'Close the active visit before starting a pause.',
  pause_in_progress: 'End the active pause before checking into a visit.',
} as const;

export type ErrorCode = keyof typeof errorMessages;

export interface FieldErrorDetail {
  path: (string | number)[];
  code: string;
  message: string;
}

/** Business/application rejection. HTTP mapping belongs to the transport adapter. */
export class ApplicationError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly details?: FieldErrorDetail[],
    message?: string,
  ) {
    super(message ?? errorMessages[code]);
    this.name = 'ApplicationError';
  }
}

export function reject(
  code: ErrorCode,
  details?: FieldErrorDetail[],
  message?: string,
): never {
  throw new ApplicationError(code, details, message);
}

export function rejectField(code: ErrorCode, path: (string | number)[]): never {
  return reject(code, [{ path, code, message: errorMessages[code] }]);
}

/** Match only named database constraints; never infer fields from error text. */
export function isUniqueConstraint(
  error: unknown,
  model: string,
  fields: string[],
  index: string,
): boolean {
  if (
    typeof error !== 'object' || error === null ||
    !('code' in error) || error.code !== 'P2002'
  ) return false;
  const meta = 'meta' in error ? error.meta : undefined;
  if (typeof meta !== 'object' || meta === null) return false;
  if ('modelName' in meta && meta.modelName !== model) return false;
  const target = 'target' in meta ? meta.target : undefined;
  if (target === index) return true;
  if (
    Array.isArray(target) && 'modelName' in meta &&
    target.length === fields.length && fields.every(field => target.includes(field))
  ) return true;
  const adapter = 'driverAdapterError' in meta ? meta.driverAdapterError : undefined;
  const cause = typeof adapter === 'object' && adapter !== null && 'cause' in adapter
    ? adapter.cause : undefined;
  const constraint = typeof cause === 'object' && cause !== null && 'constraint' in cause
    ? cause.constraint : undefined;
  return typeof constraint === 'object' && constraint !== null &&
    'index' in constraint && constraint.index === index;
}
