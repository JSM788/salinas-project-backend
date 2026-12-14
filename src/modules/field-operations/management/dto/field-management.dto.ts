import { z } from 'zod';
import { paginationQuerySchema, pageResultSchema } from '../../../../common/pagination';
import {
  agendaResponseSchema,
  scheduleSchema,
} from '../../visits/dto/visit.dto';
import { workdayResponseSchema } from '../../workdays/dto/workday.dto';

export const fieldRoleSchema = z.enum(['commercial', 'merchandiser']);
export const fieldMemberSchema = z.object({
  displayName: z.string().nullable().optional(),
  dni: z.string().nullable().optional(),
  id: z.uuid(),
  email: z.email(),
  role: fieldRoleSchema,
});
export const fieldCustomersSchema = z.array(
  z.object({
    id: z.uuid(),
    name: z.string(),
    branchName: z.string().optional(),
    address: z.string(),
    visitCount: z.number().int().nonnegative().optional(),
    visitLimit: z.number().int().min(1).nullable().optional(),
    visitLimitPeriod: z.enum(['none', 'weekly', 'monthly']).optional(),
    visitLimitMode: z.enum(['block', 'approval']).optional(),
    pendingRequestedLimit: z.number().int().min(1).nullable().optional(),
  }),
);
export const fieldFiltersSchema = paginationQuerySchema.extend({
    membershipId: z.uuid().optional(),
    role: fieldRoleSchema.optional(),
    date: z.iso.date().optional(),
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    workdayDate: z.iso.date().optional(),
    status: z.enum(['pending', 'active', 'completed', 'cancelled']).optional(),
  })
  .strict();
export const syncWeeklyRoutesSchema = z
  .object({
    membershipId: z.uuid(),
    days: z
      .array(
        z
          .object({
            date: z.iso.date(),
            customerIds: z.array(z.uuid()),
          })
          .strict(),
      )
      .min(1)
      .max(7),
  })
  .strict();
export const syncWeeklyRoutesResponseSchema = z.object({
  scheduled: z.number().int().nonnegative(),
});
export type SyncWeeklyRoutesDto = z.infer<typeof syncWeeklyRoutesSchema>;
export const teamScheduleSchema = scheduleSchema
  .extend({ membershipId: z.uuid() })
  .strict();
const memberIdentity = {
  member_email: z.email(),
  member_role: fieldRoleSchema.nullable(),
};
export const teamAgendaSchema = z.array(
  agendaResponseSchema.element.extend(memberIdentity),
);
export const teamWorkdaysSchema = z.array(
  workdayResponseSchema.extend({ ...memberIdentity,
    completed_visits: z.number().int().nonnegative(),
    total_visits: z.number().int().nonnegative(),
  }),
);
export type FieldFilters = z.infer<typeof fieldFiltersSchema>;
export type TeamSchedule = z.infer<typeof teamScheduleSchema>;
export const rescheduleVisitSchema = z.object({
  scheduledAt: z.iso.datetime({ offset: true }),
  expectedVersion: z.number().int().nonnegative(),
}).strict();
export const cancelVisitSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(1000).optional(),
}).strict();
export type RescheduleVisit = z.infer<typeof rescheduleVisitSchema>;
export type CancelVisit = z.infer<typeof cancelVisitSchema>;
export const fieldMembersPageSchema = pageResultSchema(fieldMemberSchema);
export const fieldCustomersPageSchema = pageResultSchema(fieldCustomersSchema.element);
export const teamAgendaPageSchema = pageResultSchema(teamAgendaSchema.element);
export const teamWorkdaysPageSchema = pageResultSchema(teamWorkdaysSchema.element);

export const createQuotaRequestSchema = z
  .object({
    branchIds: z.array(z.uuid()).min(1).max(100),
    requestedLimit: z.coerce.number().int().min(2).max(31),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type CreateQuotaRequestDto = z.infer<typeof createQuotaRequestSchema>;

export const quotaRequestQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(['pending', 'approved', 'rejected']).optional(),
  })
  .strict();
export type QuotaRequestQueryDto = z.infer<typeof quotaRequestQuerySchema>;

export const reviewQuotaRequestSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    approvedBranchIds: z.array(z.uuid()).optional(),
    reviewNotes: z.string().trim().max(500).optional(),
  })
  .strict();
export type ReviewQuotaRequestDto = z.infer<typeof reviewQuotaRequestSchema>;

export const reviewQuotaRequestItemSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    reviewNotes: z.string().trim().max(500).optional(),
  })
  .strict();
export type ReviewQuotaRequestItemDto = z.infer<typeof reviewQuotaRequestItemSchema>;

export const quotaRequestItemResponseSchema = z.object({
  id: z.uuid(),
  customerId: z.uuid(),
  branchId: z.uuid(),
  customerName: z.string(),
  branchName: z.string(),
  district: z.string().nullable(),
  previousLimit: z.number().int().min(1),
  approvedLimit: z.number().int().min(1).nullable(),
  status: z.enum(['pending', 'approved', 'rejected']),
  reviewedAt: z.iso.datetime({ offset: true }).nullable(),
  reviewedByName: z.string().nullable(),
  reviewedByEmail: z.email().nullable(),
  reviewNotes: z.string().nullable(),
});

export const quotaRequestResponseSchema = z.object({
  id: z.uuid(),
  membershipId: z.uuid(),
  requesterName: z.string(),
  requesterEmail: z.email(),
  requesterRole: fieldRoleSchema,
  requestedLimit: z.number().int().min(2),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  reviewedAt: z.iso.datetime({ offset: true }).nullable(),
  reviewNotes: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  items: z.array(quotaRequestItemResponseSchema),
});

export const quotaRequestItemRowSchema = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  membershipId: z.uuid(),
  requesterName: z.string(),
  requesterEmail: z.email(),
  requesterRole: fieldRoleSchema,
  customerId: z.uuid(),
  branchId: z.uuid(),
  customerName: z.string(),
  branchName: z.string(),
  district: z.string().nullable(),
  previousLimit: z.number().int().min(1),
  requestedLimit: z.number().int().min(2),
  approvedLimit: z.number().int().min(1).nullable(),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  createdAt: z.iso.datetime({ offset: true }),
  reviewedAt: z.iso.datetime({ offset: true }).nullable(),
  reviewedByName: z.string().nullable(),
  reviewedByEmail: z.email().nullable(),
  reviewNotes: z.string().nullable(),
});

export const quotaRequestsPageSchema = pageResultSchema(quotaRequestResponseSchema);
export const quotaRequestItemsPageSchema = pageResultSchema(quotaRequestItemRowSchema);
