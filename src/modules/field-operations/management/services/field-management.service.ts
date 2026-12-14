import { Injectable } from '@nestjs/common';
import {
  PrismaService,
  Transaction,
} from '../../../../database/prisma.service';
import { Principal } from '../../../../common/types/principal';
import { reject, rejectField } from '../../../../common/errors/application-error';
import { isFieldOperatorRole } from '../../../../common/web-access-policy';
import { businessDate, databaseDate, localTimeToUtc } from '../../../../common/business-date';
import { FieldCommandsService } from '../../services/field-commands.service';
import { visitResponse } from '../../visits/dto/visit.dto';
import { workdayResponse } from '../../workdays/dto/workday.dto';
import {
  CreatePauseReasonDto,
  pauseReasonResponse,
  UpdatePauseReasonDto,
  workdayPauseResponse,
} from '../../workdays/dto/pause.dto';
import {
  FieldFilters,
  TeamSchedule,
  fieldMemberSchema,
  SyncWeeklyRoutesDto,
  CreateQuotaRequestDto,
  QuotaRequestQueryDto,
  ReviewQuotaRequestDto,
  ReviewQuotaRequestItemDto,
  quotaRequestItemRowSchema,
  quotaRequestResponseSchema,
} from '../dto/field-management.dto';
import {
  businessDateWindow,
  businessWeekKey,
  businessWeekWindow,
} from './business-date-window';
import {
  getBranchQuotaSnapshots,
  getMemberBranchUsageInPeriod,
  normalizeVisitPolicy,
  periodKeyForDate,
  resolveEffectiveLimit,
} from '../../services/visit-quota';
import { Prisma } from '../../../../generated/prisma/client';
import { pageResult } from '../../../../common/pagination';
import { RescheduleVisit, CancelVisit } from '../dto/field-management.dto';
import { workdayStatistics } from '../../workdays/services/workday-statistics';

@Injectable()
export class FieldManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly commands: FieldCommandsService,
  ) {}

  private isFieldRole(principal: Principal): boolean {
    return isFieldOperatorRole(principal.role);
  }

  private async authorize(
    tx: Transaction,
    principal: Principal,
    allowFieldSelfRead = false,
  ) {
    const session = await tx.session.findFirst({
      where: {
        tokenHash: principal.tokenHash,
        companyId: principal.companyId,
        membershipId: principal.membershipId,
        expiresAt: { gt: new Date() },
        membership: { active: true },
      },
    });
    if (!session) reject('authentication_required');
    const manager = await tx.membership.findFirst({
      where: {
        id: principal.membershipId,
        companyId: principal.companyId,
        active: true,
        OR: [
          { canManageFieldOperations: true },
          { user: { isPlatformOwner: true } },
          ...(allowFieldSelfRead
            ? [{ role: { in: ['commercial', 'merchandiser'] } }]
            : []),
        ],
      },
    });
    if (!manager) reject('field_management_forbidden');
  }

  private async read<T>(
    principal: Principal,
    query: (tx: Transaction) => Promise<T>,
    allowFieldSelfRead = false,
  ) {
    return this.prisma.readTransaction(async (tx) => {
      await this.authorize(tx, principal, allowFieldSelfRead);
      return query(tx);
    });
  }

  private async target(tx: Transaction, principal: Principal, id: string) {
    const member = await tx.membership.findFirst({
      where: {
        id,
        companyId: principal.companyId,
        active: true,
        role: { in: ['commercial', 'merchandiser'] },
      },
    });
    if (!member) rejectField('field_member_not_found', ['membershipId']);
    return member;
  }

  members(principal: Principal, filters: FieldFilters) {
    return this.read(principal, async (tx) => {
      const isField = this.isFieldRole(principal);
      const where: Prisma.MembershipWhereInput = {
        companyId: principal.companyId, active: true,
        ...(isField ? { id: principal.membershipId } : {}),
        role: filters.role ?? { in: ['commercial', 'merchandiser'] },
        ...(filters.search ? { user: { OR: [
          { email: { contains: filters.search, mode: 'insensitive' } },
          { displayName: { contains: filters.search, mode: 'insensitive' } },
        ] } } : {}),
      };
      const total = await tx.membership.count({ where });
      const members = await tx.membership.findMany({
        where,
        include: { user: { select: { email: true, displayName: true, dni: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      });
      return pageResult(members.map((member) =>
        fieldMemberSchema.parse({
          id: member.id,
          email: member.user.email,
          displayName: member.user.displayName,
          dni: member.user.dni,
          role: member.role,
        }),
      ), total, filters);
    }, true);
  }

  customers(principal: Principal, membershipId: string, filters: FieldFilters) {
    if (this.isFieldRole(principal) && membershipId !== principal.membershipId) {
      reject('field_management_forbidden');
    }
    return this.read(principal, async (tx) => {
      await this.target(tx, principal, membershipId);
      const where: Prisma.CustomerBranchWhereInput = {
          companyId: principal.companyId,
          active: true,
          assignments: {
            some: { companyId: principal.companyId, membershipId },
          },
          ...(filters.search ? { OR: [
            { name: { contains: filters.search, mode: 'insensitive' } },
            { customer: { name: { contains: filters.search, mode: 'insensitive' } } },
            { customer: { ruc: { contains: filters.search } } },
          ] } : {}),
        };
      const total = await tx.customerBranch.count({ where });
      const branches = await tx.customerBranch.findMany({
        where,
        select: { id: true, name: true, address: true, customer: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      });
      const quotaLookup = await getBranchQuotaSnapshots(tx, {
        companyId: principal.companyId,
        membershipId,
        branchIds: branches.map((b) => b.id),
        referenceDate: filters.date,
        timeZone: principal.timeZone,
      });
      return pageResult(
        branches.map((b) => {
          const snap = quotaLookup.getSnapshot(b.id);
          return {
            id: b.id,
            name: b.customer.name,
            branchName: b.name,
            address: b.address,
            visitCount: snap.used,
            visitLimit: snap.limit,
            visitLimitPeriod: snap.period,
            visitLimitMode: snap.mode,
            pendingRequestedLimit: snap.pendingRequestedLimit,
          };
        }),
        total,
        filters,
      );
    }, true);
  }

  agenda(principal: Principal, filters: FieldFilters) {
    return this.read(principal, async (tx) => {
      const scopedMembershipId = this.isFieldRole(principal)
        ? principal.membershipId
        : filters.membershipId;
      const conditions: Prisma.VisitWhereInput[] = [];
      if (filters.role) conditions.push({ OR: [
        { executionRole: filters.role },
        { executionRole: null, plannedRole: filters.role },
      ] });
      if (filters.search) conditions.push({ OR: [
        { customer: { name: { contains: filters.search, mode: 'insensitive' } } },
        { membership: { user: { email: { contains: filters.search, mode: 'insensitive' } } } },
      ] });
      let scheduledAtFilter: Prisma.DateTimeFilter | undefined;
      if (filters.date) {
        scheduledAtFilter = businessDateWindow(filters.date, principal.timeZone);
      } else if (filters.dateFrom || filters.dateTo) {
        const gte = filters.dateFrom
          ? businessDateWindow(filters.dateFrom, principal.timeZone).gte
          : undefined;
        const lt = filters.dateTo
          ? businessDateWindow(filters.dateTo, principal.timeZone).lt
          : undefined;
        scheduledAtFilter = { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
      }

      const where: Prisma.VisitWhereInput = {
        companyId: principal.companyId,
        ...(scopedMembershipId ? { membershipId: scopedMembershipId } : {}),
        ...(scheduledAtFilter ? { scheduledAt: scheduledAtFilter } : {}),
        ...(filters.workdayDate ? { workday: { businessDate: databaseDate(filters.workdayDate) } } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(conditions.length ? { AND: conditions } : {}),
      };
      const total = await tx.visit.count({ where });
      const visits = await tx.visit.findMany({
        where,
        include: {
          customer: true,
          branch: true,
          evidence: { select: { visitId: true } },
          membership: { include: { user: { select: { email: true } } } },
        },
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      });
      return pageResult(visits.map((visit) => ({
        ...visitResponse(visit),
        branch_id: visit.branchId,
        branch_name: visit.branch.name,
        customer_name: visit.customer.name,
        customer_address: visit.branch.address,
        customer_ruc: visit.customer.ruc,
        customer_district: visit.branch.district,
        customer_latitude: visit.branch.latitude,
        customer_longitude: visit.branch.longitude,
        has_evidence: visit.evidence.length > 0,
        member_email: visit.membership.user.email,
        member_role: visit.executionRole ?? visit.plannedRole,
      })), total, filters);
    }, true);
  }

  workdays(principal: Principal, filters: FieldFilters) {
    return this.read(principal, async (tx) => {
      const scopedMembershipId = this.isFieldRole(principal)
        ? principal.membershipId
        : filters.membershipId;
      const where: Prisma.WorkdayWhereInput = {
        companyId: principal.companyId,
        ...(scopedMembershipId ? { membershipId: scopedMembershipId } : {}),
        ...(filters.role ? { role: filters.role } : {}),
        ...(filters.date
          ? { businessDate: databaseDate(filters.date) }
          : filters.dateFrom || filters.dateTo
          ? {
              businessDate: {
                ...(filters.dateFrom ? { gte: databaseDate(filters.dateFrom) } : {}),
                ...(filters.dateTo ? { lte: databaseDate(filters.dateTo) } : {}),
              },
            }
          : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.search ? { membership: { user: { email: { contains: filters.search, mode: 'insensitive' } } } } : {}),
      };
      const total = await tx.workday.count({ where });
      const days = await tx.workday.findMany({
        where,
        include: {
          membership: { include: { user: { select: { email: true } } } },
        },
        orderBy: [{ businessDate: 'desc' }, { id: 'desc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      });
      const statistics = await workdayStatistics(tx, days.map((day) => day.id));
      return pageResult(days.map((day) => ({
        ...workdayResponse(day, statistics.get(day.id)!),
        member_email: day.membership.user.email,
        member_role: day.role,
      })), total, filters);
    }, true);
  }

  evidence(principal: Principal, id: string) {
    return this.read(principal, async (tx) => {
      const visit = await tx.visit.findFirst({
        where: {
          id,
          companyId: principal.companyId,
          ...(this.isFieldRole(principal) ? { membershipId: principal.membershipId } : {}),
        },
        include: { evidence: true },
      });
      if (!visit) reject('visit_not_found');
      const evidence = visit.evidence[0];
      if (!evidence) return null;
      const content = Buffer.from(evidence.content);
      const str = content.toString('utf-8');
      const isUrl = str.startsWith('http://') || str.startsWith('https://');
      return {
        mimeType: evidence.mimeType,
        base64: isUrl ? str : content.toString('base64'),
      };
    }, true);
  }

  schedule(principal: Principal, key: string, input: TeamSchedule) {
    return this.commands.execute(
      principal,
      key,
      'schedule_team_visit',
      input,
      async (tx) => {
        const member = await this.target(tx, principal, input.membershipId);
        const where = {
          companyId: principal.companyId,
          membershipId: input.membershipId,
        };
        let branch = await tx.customerBranch.findFirst({
          where: { id: input.customerId, companyId: principal.companyId },
          select: { id: true, customerId: true },
        });
        if (!branch) {
          branch = await tx.customerBranch.findFirst({
            where: { customerId: input.customerId, companyId: principal.companyId },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            select: { id: true, customerId: true },
          });
        }
        if (!branch) rejectField('customer_not_found', ['customerId']);
        const assigned = await tx.customerAssignment.findUnique({
          where: {
            companyId_branchId_membershipId: {
              ...where,
              branchId: branch.id,
            },
          },
        });
        if (!assigned) rejectField('customer_not_assigned', ['customerId']);
        const scheduledAt = new Date(input.scheduledAt);
        const date = databaseDate(
          businessDate(scheduledAt, principal.timeZone),
        );
        if (
          await tx.workday.findFirst({
            where: { ...where, OR: [
              { businessDate: date },
              { status: 'active', businessDate: { gte: date } },
            ] },
          })
        )
          rejectField('workday_already_started', ['scheduledAt']);
        if (await tx.visit.findFirst({ where: { ...where, scheduledAt, status: { not: 'cancelled' } } }))
          rejectField('visit_slot_taken', ['scheduledAt']);
        const quota = await getBranchQuotaSnapshots(tx, {
          companyId: principal.companyId,
          membershipId: input.membershipId,
          branchIds: [branch.id],
          referenceDate: businessDate(scheduledAt, principal.timeZone),
          timeZone: principal.timeZone,
        });
        const snap = quota.getSnapshot(branch.id);
        if (snap.limit !== null && snap.used + 1 > snap.limit) {
          rejectField('visit_frequency_limit_reached', ['customerId']);
        }
        return visitResponse(
          await tx.visit.create({
            data: {
              ...where,
              customerId: branch.customerId,
              branchId: branch.id,
              scheduledAt,
              plannedRole: member.role,
            },
          }),
        );
      },
      {
        requiredPermission: 'manage_field_operations',
        targetMembershipId: input.membershipId,
        allowSelfPlanning: true,
      },
    );
  }

  private async assertPlanningOpen(tx: Transaction, principal: Principal,
    membershipId: string, scheduledAt: Date, field?: string) {
    const date = databaseDate(businessDate(scheduledAt, principal.timeZone));
    if (await tx.workday.findFirst({ where: {
      companyId: principal.companyId, membershipId,
      OR: [{ businessDate: date }, { status: 'active', businessDate: { gte: date } }],
    } })) {
      if (field) rejectField('workday_already_started', [field]);
      reject('workday_already_started');
    }
  }

  private async visitOwner(principal: Principal, id: string) {
    const visit = await this.read(principal, (tx) => tx.visit.findFirst({
      where: {
        id,
        companyId: principal.companyId,
        ...(this.isFieldRole(principal) ? { membershipId: principal.membershipId } : {}),
      },
      select: { membershipId: true },
    }), true);
    if (!visit) reject('visit_not_found');
    return visit.membershipId;
  }

  async reschedule(principal: Principal, key: string, id: string, input: RescheduleVisit) {
    const membershipId = await this.visitOwner(principal, id);
    return this.commands.execute(principal, key, 'reschedule_team_visit', [id, input], async (tx, context) => {
      const visit = await tx.visit.findFirst({ where: { id, companyId: principal.companyId, membershipId } });
      if (!visit) reject('visit_not_found');
      if (visit.version !== input.expectedVersion) reject('visit_version_conflict');
      await this.assertPlanningOpen(tx, principal, membershipId, visit.scheduledAt);
      if (visit.status !== 'pending') reject('visit_not_pending');
      const scheduledAt = new Date(input.scheduledAt);
      await this.assertPlanningOpen(tx, principal, membershipId, scheduledAt, 'scheduledAt');
      if (!await tx.customerAssignment.findUnique({ where: {
        companyId_branchId_membershipId: { companyId: principal.companyId, branchId: visit.branchId, membershipId },
      } })) reject('customer_not_assigned');
      if (await tx.visit.findFirst({ where: {
        companyId: principal.companyId, membershipId, scheduledAt,
        id: { not: id }, status: { not: 'cancelled' },
      } })) rejectField('visit_slot_taken', ['scheduledAt']);
      const targetDate = businessDate(scheduledAt, principal.timeZone);
      const company = await tx.company.findUniqueOrThrow({
        where: { id: principal.companyId },
        select: { visitLimitPeriod: true, visitLimitDefault: true, visitLimitMode: true },
      });
      const memberRow = await tx.membership.findUniqueOrThrow({
        where: { id: membershipId },
        select: { visitLimitOverride: true },
      });
      const assignmentRow = await tx.customerAssignment.findUnique({
        where: {
          companyId_branchId_membershipId: {
            companyId: principal.companyId,
            branchId: visit.branchId,
            membershipId,
          },
        },
        select: { monthlyVisitLimit: true },
      });
      const policy = normalizeVisitPolicy(company);
      const limit = resolveEffectiveLimit({
        policy,
        memberOverride: memberRow.visitLimitOverride,
        assignmentLimit: assignmentRow?.monthlyVisitLimit ?? null,
      });
      if (limit !== null) {
        const usageMap = await getMemberBranchUsageInPeriod(tx, {
          companyId: principal.companyId,
          membershipId,
          branchIds: [visit.branchId],
          referenceDate: targetDate,
          timeZone: principal.timeZone,
          period: policy.period,
          excludeVisitId: visit.id,
        });
        if ((usageMap.get(visit.branchId) ?? 0) + 1 > limit) {
          rejectField('visit_frequency_limit_reached', ['scheduledAt']);
        }
      }
      context.recordDetails({ previousScheduledAt: visit.scheduledAt.toISOString(),
        scheduledAt: scheduledAt.toISOString(), previousVersion: visit.version,
        version: visit.version + 1 });
      return visitResponse(await tx.visit.update({ where: { id },
        data: { scheduledAt, version: { increment: 1 } },
      }));
    }, { requiredPermission: 'manage_field_operations', targetMembershipId: membershipId, allowSelfPlanning: true });
  }

  async cancel(principal: Principal, key: string, id: string, input: CancelVisit) {
    const membershipId = await this.visitOwner(principal, id);
    return this.commands.execute(principal, key, 'cancel_team_visit', [id, input], async (tx, context) => {
      const visit = await tx.visit.findFirst({ where: { id, companyId: principal.companyId, membershipId } });
      if (!visit) reject('visit_not_found');
      if (visit.version !== input.expectedVersion) reject('visit_version_conflict');
      await this.assertPlanningOpen(tx, principal, membershipId, visit.scheduledAt);
      if (visit.status !== 'pending') reject('visit_not_pending');
      context.recordDetails({ previousScheduledAt: visit.scheduledAt.toISOString(),
        scheduledAt: visit.scheduledAt.toISOString(), previousStatus: visit.status,
        status: 'cancelled', reason: input.reason ?? null,
        previousVersion: visit.version, version: visit.version + 1 });
      return visitResponse(await tx.visit.update({ where: { id }, data: {
        status: 'cancelled', cancelledAt: new Date(), cancellationReason: input.reason ?? null,
        version: { increment: 1 },
      } }));
    }, { requiredPermission: 'manage_field_operations', targetMembershipId: membershipId, allowSelfPlanning: true });
  }

  async syncWeeklyRoutes(
    principal: Principal,
    key: string,
    input: SyncWeeklyRoutesDto,
  ) {
    // Prevent repeating the same customer on the exact same calendar day.
    for (const day of input.days) {
      const seenDay = new Set<string>();
      for (const customerId of day.customerIds) {
        if (seenDay.has(customerId)) {
          rejectField('visit_slot_taken', ['days']);
        }
        seenDay.add(customerId);
      }
    }

    return this.commands.execute(
      principal,
      key,
      'sync_weekly_routes',
      input,
      async (tx, context) => {
        const member = await this.target(tx, principal, input.membershipId);
        const company = await tx.company.findUniqueOrThrow({
          where: { id: principal.companyId },
          select: { visitLimitPeriod: true, visitLimitDefault: true, visitLimitMode: true },
        });
        const policy = normalizeVisitPolicy(company);
        const todayDate = businessDate(new Date(), principal.timeZone || 'America/Lima');
        const unlockedDays: Array<{ date: string; customerIds: string[]; nonPendingIds: Set<string> }> = [];

        // Phase 1: clear replaceable pending visits on unlocked days before checking period limits.
        for (const day of input.days) {
          if (day.date < todayDate) {
            continue;
          }
          const dateObj = databaseDate(day.date);
          const workday = await tx.workday.findFirst({
            where: {
              companyId: principal.companyId,
              membershipId: input.membershipId,
              OR: [
                { businessDate: dateObj },
                { status: 'active', businessDate: { gte: dateObj } },
              ],
            },
          });
          if (workday) {
            continue;
          }

          const window = businessDateWindow(day.date, principal.timeZone);
          await tx.visit.deleteMany({
            where: {
              companyId: principal.companyId,
              membershipId: input.membershipId,
              status: 'pending',
              scheduledAt: { gte: window.gte, lt: window.lt },
            },
          });

          unlockedDays.push({
            date: day.date,
            customerIds: day.customerIds,
            nonPendingIds: new Set<string>(),
          });
        }

        // Phase 2: validate dynamic period visit frequency limits (none / weekly / monthly).
        if (policy.period !== 'none') {
          const insertingByPeriod = new Map<string, { date: string; counts: Map<string, number> }>();
          for (const day of unlockedDays) {
            const toInsert = day.customerIds.filter((id) => !day.nonPendingIds.has(id));
            if (toInsert.length === 0) continue;
            const pKey = periodKeyForDate(day.date, policy.period);
            const entry = insertingByPeriod.get(pKey) ?? { date: day.date, counts: new Map<string, number>() };
            for (const cid of toInsert) {
              entry.counts.set(cid, (entry.counts.get(cid) ?? 0) + 1);
            }
            insertingByPeriod.set(pKey, entry);
          }

          for (const { date, counts } of insertingByPeriod.values()) {
            const rawIds = Array.from(counts.keys());
            const resolvedBranches = await tx.customerBranch.findMany({
              where: {
                companyId: principal.companyId,
                OR: [
                  { id: { in: rawIds } },
                  { customerId: { in: rawIds }, isDefault: true },
                ],
              },
              select: { id: true, customerId: true },
            });
            const rawToBranch = new Map<string, string>();
            for (const b of resolvedBranches) {
              if (rawIds.includes(b.id)) rawToBranch.set(b.id, b.id);
              if (rawIds.includes(b.customerId) && !rawToBranch.has(b.customerId)) {
                rawToBranch.set(b.customerId, b.id);
              }
            }
            const incomingPerBranch = new Map<string, number>();
            for (const [rawId, count] of counts.entries()) {
              const bid = rawToBranch.get(rawId) ?? rawId;
              incomingPerBranch.set(bid, (incomingPerBranch.get(bid) ?? 0) + count);
            }
            const branchIds = Array.from(incomingPerBranch.keys());
            const quotaLookup = await getBranchQuotaSnapshots(tx, {
              companyId: principal.companyId,
              membershipId: input.membershipId,
              branchIds,
              referenceDate: date,
              timeZone: principal.timeZone,
            });
            for (const [bid, incomingCount] of incomingPerBranch.entries()) {
              const snap = quotaLookup.getSnapshot(bid);
              if (snap.limit !== null && snap.used + incomingCount > snap.limit) {
                rejectField('visit_frequency_limit_reached', ['days']);
              }
            }
          }
        }

        let scheduledCount = 0;

        for (const day of unlockedDays) {
          for (let index = 0; index < day.customerIds.length; index++) {
            const branchOrCustomerId = day.customerIds[index];
            if (day.nonPendingIds.has(branchOrCustomerId)) continue;
            let branch = await tx.customerBranch.findFirst({
              where: { id: branchOrCustomerId, companyId: principal.companyId },
            });
            if (!branch) {
              branch = await tx.customerBranch.findFirst({
                where: { customerId: branchOrCustomerId, companyId: principal.companyId },
                orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
              });
            }
            if (!branch) continue;

            const assignment = await tx.customerAssignment.findUnique({
              where: {
                companyId_branchId_membershipId: {
                  companyId: principal.companyId,
                  branchId: branch.id,
                  membershipId: input.membershipId,
                },
              },
            });
            if (!assignment) {
              if (this.isFieldRole(principal)) {
                rejectField('customer_not_assigned', ['days']);
              }
              await tx.customerAssignment.create({
                data: {
                  companyId: principal.companyId,
                  customerId: branch.customerId,
                  branchId: branch.id,
                  membershipId: input.membershipId,
                },
              });
            }

            const hour = 9 + Math.floor(index * 1.5);
            const minute = (index % 2) * 30;
            const hourStr = String(hour).padStart(2, '0');
            const minStr = String(minute).padStart(2, '0');
            const scheduledAt = localTimeToUtc(
              day.date,
              `${hourStr}:${minStr}`,
              principal.timeZone || 'America/Lima',
            );

            await tx.visit.create({
              data: {
                companyId: principal.companyId,
                membershipId: input.membershipId,
                customerId: branch.customerId,
                branchId: branch.id,
                scheduledAt,
                stopOrder: index + 1,
                plannedRole: member.role,
              },
            });
            scheduledCount++;
          }
        }

        context.recordDetails({
          membershipId: input.membershipId,
          scheduledCount,
          daysCount: input.days.length,
        });

        return { id: principal.membershipId, scheduled: scheduledCount };
      },
      {
        requiredPermission: 'manage_field_operations',
        targetMembershipId: input.membershipId,
        allowSelfPlanning: true,
      },
    );
  }

  listPauseReasons(principal: Principal) {
    return this.read(principal, async (tx) => {
      const reasons = await tx.pauseReason.findMany({
        where: { companyId: principal.companyId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return reasons.map(pauseReasonResponse);
    });
  }

  createPauseReason(
    principal: Principal,
    key: string,
    input: CreatePauseReasonDto,
  ) {
    return this.commands.execute(
      principal,
      key,
      'create_pause_reason',
      input,
      async (tx, context) => {
        const existing = await tx.pauseReason.findFirst({
          where: {
            companyId: principal.companyId,
            name: { equals: input.name, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (existing) rejectField('pause_reason_exists', ['name']);

        const created = await tx.pauseReason.create({
          data: {
            companyId: principal.companyId,
            name: input.name,
          },
        });
        context.recordDetails({ name: created.name });
        return pauseReasonResponse(created);
      },
      { requiredPermission: 'manage_field_operations' },
    );
  }

  updatePauseReason(
    principal: Principal,
    key: string,
    id: string,
    input: UpdatePauseReasonDto,
  ) {
    return this.commands.execute(
      principal,
      key,
      'update_pause_reason',
      [id, input],
      async (tx, context) => {
        const current = await tx.pauseReason.findFirst({
          where: { companyId: principal.companyId, id },
        });
        if (!current) reject('pause_reason_not_found');

        if (input.name !== undefined) {
          const duplicate = await tx.pauseReason.findFirst({
            where: {
              companyId: principal.companyId,
              id: { not: id },
              name: { equals: input.name, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (duplicate) rejectField('pause_reason_exists', ['name']);
        }

        const updated = await tx.pauseReason.update({
          where: { id: current.id },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.active !== undefined ? { active: input.active } : {}),
          },
        });
        context.recordDetails({
          ...(input.name !== undefined ? { name: updated.name } : {}),
          ...(input.active !== undefined ? { active: updated.active } : {}),
        });
        return pauseReasonResponse(updated);
      },
      { requiredPermission: 'manage_field_operations' },
    );
  }

  listCloseReasons(principal: Principal) {
    return this.read(principal, async (tx) => {
      const reasons = await tx.closeReason.findMany({
        where: { companyId: principal.companyId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return reasons.map(pauseReasonResponse);
    });
  }

  createCloseReason(
    principal: Principal,
    key: string,
    input: CreatePauseReasonDto,
  ) {
    return this.commands.execute(
      principal,
      key,
      'create_close_reason',
      input,
      async (tx, context) => {
        const existing = await tx.closeReason.findFirst({
          where: {
            companyId: principal.companyId,
            name: { equals: input.name, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (existing) rejectField('close_reason_exists', ['name']);

        const created = await tx.closeReason.create({
          data: {
            companyId: principal.companyId,
            name: input.name,
          },
        });
        context.recordDetails({ name: created.name });
        return pauseReasonResponse(created);
      },
      { requiredPermission: 'manage_field_operations' },
    );
  }

  updateCloseReason(
    principal: Principal,
    key: string,
    id: string,
    input: UpdatePauseReasonDto,
  ) {
    return this.commands.execute(
      principal,
      key,
      'update_close_reason',
      [id, input],
      async (tx, context) => {
        const current = await tx.closeReason.findFirst({
          where: { companyId: principal.companyId, id },
        });
        if (!current) reject('close_reason_not_found');

        if (input.name !== undefined) {
          const duplicate = await tx.closeReason.findFirst({
            where: {
              companyId: principal.companyId,
              id: { not: id },
              name: { equals: input.name, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (duplicate) rejectField('close_reason_exists', ['name']);
        }

        const updated = await tx.closeReason.update({
          where: { id: current.id },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.active !== undefined ? { active: input.active } : {}),
          },
        });
        context.recordDetails({
          ...(input.name !== undefined ? { name: updated.name } : {}),
          ...(input.active !== undefined ? { active: updated.active } : {}),
        });
        return pauseReasonResponse(updated);
      },
      { requiredPermission: 'manage_field_operations' },
    );
  }

  workdayPauses(principal: Principal, filters: FieldFilters) {
    return this.read(principal, async (tx) => {
      const scopedMembershipId = this.isFieldRole(principal)
        ? principal.membershipId
        : filters.membershipId;
      const where: Prisma.WorkdayPauseWhereInput = {
        companyId: principal.companyId,
        ...(scopedMembershipId ? { membershipId: scopedMembershipId } : {}),
        ...(filters.date
          ? { workday: { businessDate: databaseDate(filters.date) } }
          : filters.dateFrom || filters.dateTo
          ? {
              workday: {
                businessDate: {
                  ...(filters.dateFrom ? { gte: databaseDate(filters.dateFrom) } : {}),
                  ...(filters.dateTo ? { lte: databaseDate(filters.dateTo) } : {}),
                },
              },
            }
          : {}),
      };
      const total = await tx.workdayPause.count({ where });
      const rows = await tx.workdayPause.findMany({
        where,
        include: {
          workday: { select: { businessDate: true } },
        },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      });
      return pageResult(
        rows.map((row) => workdayPauseResponse(row, row.workday.businessDate)),
        total,
        filters,
      );
    }, true);
  }

  async createQuotaRequest(principal: Principal, input: CreateQuotaRequestDto) {
    if (!this.isFieldRole(principal)) {
      reject('field_role_required');
    }
    return this.prisma.transaction(async (tx) => {
      await this.authorize(tx, principal, true);
      const uniqueBranchIds = Array.from(new Set(input.branchIds));
      const assignments = await tx.customerAssignment.findMany({
        where: {
          companyId: principal.companyId,
          membershipId: principal.membershipId,
          branchId: { in: uniqueBranchIds },
        },
        include: {
          branch: {
            select: { id: true, customerId: true, name: true, district: true, customer: { select: { name: true } } },
          },
        },
      });
      if (assignments.length === 0) {
        reject('customer_not_assigned');
      }

      const quotaLookup = await getBranchQuotaSnapshots(tx, {
        companyId: principal.companyId,
        membershipId: principal.membershipId,
        branchIds: assignments.map((a) => a.branchId),
        timeZone: principal.timeZone,
      });

      for (const a of assignments) {
        const snap = quotaLookup.getSnapshot(a.branchId);
        if (snap.limit === null || input.requestedLimit <= snap.limit) {
          reject('quota_request_limit_not_higher');
        }
      }

      const existingPending = await tx.visitQuotaRequestItem.findFirst({
        where: {
          companyId: principal.companyId,
          membershipId: principal.membershipId,
          branchId: { in: assignments.map((a) => a.branchId) },
          status: 'pending',
        },
        select: { id: true },
      });
      if (existingPending) {
        reject('quota_request_pending_exists');
      }

      try {
        const created = await tx.visitQuotaRequest.create({
          data: {
            companyId: principal.companyId,
            membershipId: principal.membershipId,
            requestedLimit: input.requestedLimit,
            reason: input.reason,
            status: 'pending',
            items: {
              create: assignments.map((a) => {
                const snap = quotaLookup.getSnapshot(a.branchId);
                return {
                  companyId: principal.companyId,
                  membershipId: principal.membershipId,
                  customerId: a.customerId,
                  branchId: a.branchId,
                  previousLimit: snap.limit ?? 1,
                  status: 'pending',
                };
              }),
            },
          },
          include: {
            requester: { include: { user: { select: { displayName: true, email: true } } } },
            items: {
              include: {
                reviewer: { include: { user: { select: { displayName: true, email: true } } } },
                branch: { select: { name: true, district: true, customer: { select: { name: true } } } },
              },
            },
          },
        });

        return this.serializeQuotaRequest(created);
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          reject('quota_request_pending_exists');
        }
        throw err;
      }
    });
  }

  listQuotaRequestItems(principal: Principal, query: QuotaRequestQueryDto) {
    return this.read(principal, async (tx) => {
      const isField = this.isFieldRole(principal);
      const where: Prisma.VisitQuotaRequestItemWhereInput = {
        companyId: principal.companyId,
        ...(isField ? { membershipId: principal.membershipId } : {}),
        ...(query.status ? { status: query.status } : {}),
      };
      const total = await tx.visitQuotaRequestItem.count({ where });
      const rows = await tx.visitQuotaRequestItem.findMany({
        where,
        include: {
          request: {
            include: {
              requester: { include: { user: { select: { displayName: true, email: true } } } },
            },
          },
          reviewer: { include: { user: { select: { displayName: true, email: true } } } },
          branch: { select: { name: true, district: true, customer: { select: { name: true } } } },
        },
        orderBy: [{ request: { createdAt: 'desc' } }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return pageResult(rows.map((r) => this.serializeQuotaRequestItemRow(r)), total, query);
    }, true);
  }

  listQuotaRequests(principal: Principal, query: QuotaRequestQueryDto) {
    return this.read(principal, async (tx) => {
      const isField = this.isFieldRole(principal);
      const where: Prisma.VisitQuotaRequestWhereInput = {
        companyId: principal.companyId,
        ...(isField ? { membershipId: principal.membershipId } : {}),
        ...(query.status ? { status: query.status } : {}),
      };
      const total = await tx.visitQuotaRequest.count({ where });
      const rows = await tx.visitQuotaRequest.findMany({
        where,
        include: {
          requester: { include: { user: { select: { displayName: true, email: true } } } },
          items: {
            include: {
              reviewer: { include: { user: { select: { displayName: true, email: true } } } },
              branch: { select: { name: true, district: true, customer: { select: { name: true } } } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return pageResult(rows.map((r) => this.serializeQuotaRequest(r)), total, query);
    }, true);
  }

  async reviewQuotaRequestItem(
    principal: Principal,
    itemId: string,
    input: ReviewQuotaRequestItemDto,
  ) {
    return this.prisma.transaction(async (tx) => {
      await this.authorize(tx, principal, false);
      const item = await tx.visitQuotaRequestItem.findFirst({
        where: { id: itemId, companyId: principal.companyId },
        include: { request: true },
      });
      if (!item) reject('quota_request_item_not_found');
      if (item.status !== 'pending') reject('quota_request_item_already_reviewed');

      const now = new Date();
      const notes = input.reviewNotes?.trim() || null;

      if (input.decision === 'approve') {
        const quotaLookup = await getBranchQuotaSnapshots(tx, {
          companyId: principal.companyId,
          membershipId: item.membershipId,
          branchIds: [item.branchId],
          timeZone: principal.timeZone,
        });
        const currentLimit = quotaLookup.getSnapshot(item.branchId).limit;
        if (currentLimit !== item.previousLimit) {
          reject('quota_request_limit_changed');
        }

        await tx.customerAssignment.updateMany({
          where: {
            companyId: principal.companyId,
            branchId: item.branchId,
            membershipId: item.membershipId,
          },
          data: { monthlyVisitLimit: item.request.requestedLimit },
        });
      }

      const updatedItem = await tx.visitQuotaRequestItem.update({
        where: { id: item.id },
        data: {
          status: input.decision === 'approve' ? 'approved' : 'rejected',
          approvedLimit:
            input.decision === 'approve' ? item.request.requestedLimit : null,
          reviewedByMembershipId: principal.membershipId,
          reviewedAt: now,
          reviewNotes: notes,
        },
        include: {
          request: {
            include: {
              requester: { include: { user: { select: { displayName: true, email: true } } } },
            },
          },
          reviewer: { include: { user: { select: { displayName: true, email: true } } } },
          branch: { select: { name: true, district: true, customer: { select: { name: true } } } },
        },
      });

      const siblingStatuses = await tx.visitQuotaRequestItem.findMany({
        where: { requestId: item.requestId },
        select: { status: true },
      });
      const hasPending = siblingStatuses.some((s) => s.status === 'pending');
      if (!hasPending) {
        const anyApproved = siblingStatuses.some((s) => s.status === 'approved');
        await tx.visitQuotaRequest.update({
          where: { id: item.requestId },
          data: {
            status: anyApproved ? 'approved' : 'rejected',
            reviewedByMembershipId: principal.membershipId,
            reviewedAt: now,
            reviewNotes: notes,
          },
        });
      }

      await tx.auditEntry.create({
        data: {
          companyId: principal.companyId,
          membershipId: principal.membershipId,
          action:
            input.decision === 'approve'
              ? 'visit_quota_request_approved'
              : 'visit_quota_request_rejected',
          subjectId: item.id,
          details: {
            requestId: item.requestId,
            branchId: item.branchId,
            requesterMembershipId: item.membershipId,
            requestedLimit: item.request.requestedLimit,
          },
        },
      });

      return this.serializeQuotaRequestItemRow(updatedItem);
    });
  }

  async reviewQuotaRequest(
    principal: Principal,
    requestId: string,
    input: ReviewQuotaRequestDto,
  ) {
    return this.prisma.transaction(async (tx) => {
      await this.authorize(tx, principal, false);
      const req = await tx.visitQuotaRequest.findFirst({
        where: { id: requestId, companyId: principal.companyId },
        include: { items: true },
      });
      if (!req) reject('quota_request_not_found');
      if (req.status !== 'pending') reject('quota_request_already_reviewed');

      const now = new Date();
      const notes = input.reviewNotes?.trim() || null;
      if (input.decision === 'reject') {
        await tx.visitQuotaRequestItem.updateMany({
          where: { requestId: req.id, status: 'pending' },
          data: {
            status: 'rejected',
            reviewedByMembershipId: principal.membershipId,
            reviewedAt: now,
            reviewNotes: notes,
          },
        });
      } else {
        const pendingItems = req.items.filter((i) => i.status === 'pending');
        const approvedSet = new Set(
          input.approvedBranchIds && input.approvedBranchIds.length > 0
            ? input.approvedBranchIds
            : pendingItems.map((i) => i.branchId),
        );
        const quotaLookup = await getBranchQuotaSnapshots(tx, {
          companyId: principal.companyId,
          membershipId: req.membershipId,
          branchIds: pendingItems
            .filter((i) => approvedSet.has(i.branchId))
            .map((i) => i.branchId),
          timeZone: principal.timeZone,
        });
        for (const item of pendingItems) {
          const isApproved = approvedSet.has(item.branchId);
          if (isApproved) {
            const currentLimit = quotaLookup.getSnapshot(item.branchId).limit;
            if (currentLimit !== item.previousLimit) {
              reject('quota_request_limit_changed');
            }
          }
          await tx.visitQuotaRequestItem.update({
            where: { id: item.id },
            data: {
              status: isApproved ? 'approved' : 'rejected',
              approvedLimit: isApproved ? req.requestedLimit : null,
              reviewedByMembershipId: principal.membershipId,
              reviewedAt: now,
              reviewNotes: notes,
            },
          });
          if (isApproved) {
            await tx.customerAssignment.updateMany({
              where: {
                companyId: principal.companyId,
                branchId: item.branchId,
                membershipId: req.membershipId,
              },
              data: { monthlyVisitLimit: req.requestedLimit },
            });
          }
        }
      }

      const finalStatus =
        input.decision === 'reject'
          ? 'rejected'
          : input.approvedBranchIds && input.approvedBranchIds.length === 0
            ? 'rejected'
            : 'approved';

      const updated = await tx.visitQuotaRequest.update({
        where: { id: req.id },
        data: {
          status: finalStatus,
          reviewedByMembershipId: principal.membershipId,
          reviewedAt: now,
          reviewNotes: notes,
        },
        include: {
          requester: { include: { user: { select: { displayName: true, email: true } } } },
          items: {
            include: {
              reviewer: { include: { user: { select: { displayName: true, email: true } } } },
              branch: { select: { name: true, district: true, customer: { select: { name: true } } } },
            },
          },
        },
      });

      await tx.auditEntry.create({
        data: {
          companyId: principal.companyId,
          membershipId: principal.membershipId,
          action:
            finalStatus === 'approved'
              ? 'visit_quota_request_approved'
              : 'visit_quota_request_rejected',
          subjectId: req.id,
          details: {
            requesterMembershipId: req.membershipId,
            requestedLimit: req.requestedLimit,
          },
        },
      });

      return this.serializeQuotaRequest(updated);
    });
  }

  private serializeQuotaRequestItemRow(item: {
    id: string;
    requestId: string;
    membershipId: string;
    customerId: string;
    branchId: string;
    previousLimit: number;
    approvedLimit: number | null;
    status: string;
    reviewedAt: Date | null;
    reviewNotes: string | null;
    reviewer: { user: { displayName: string | null; email: string } } | null;
    request: {
      requestedLimit: number;
      reason: string;
      createdAt: Date;
      requester: { role: string; user: { displayName: string | null; email: string } };
    };
    branch: { name: string; district: string | null; customer: { name: string } };
  }) {
    return quotaRequestItemRowSchema.parse({
      id: item.id,
      requestId: item.requestId,
      membershipId: item.membershipId,
      requesterName:
        item.request.requester.user.displayName?.trim() ||
        item.request.requester.user.email,
      requesterEmail: item.request.requester.user.email,
      requesterRole: item.request.requester.role,
      customerId: item.customerId,
      branchId: item.branchId,
      customerName: item.branch.customer.name,
      branchName: item.branch.name,
      district: item.branch.district,
      previousLimit: item.previousLimit,
      requestedLimit: item.request.requestedLimit,
      approvedLimit: item.approvedLimit,
      reason: item.request.reason,
      status: item.status,
      createdAt: item.request.createdAt.toISOString(),
      reviewedAt: item.reviewedAt?.toISOString() ?? null,
      reviewedByName: item.reviewer
        ? item.reviewer.user.displayName?.trim() || item.reviewer.user.email
        : null,
      reviewedByEmail: item.reviewer?.user.email ?? null,
      reviewNotes: item.reviewNotes,
    });
  }

  private serializeQuotaRequest(row: {
    id: string;
    membershipId: string;
    requestedLimit: number;
    reason: string;
    status: string;
    reviewedAt: Date | null;
    reviewNotes: string | null;
    createdAt: Date;
    requester: { role: string; user: { displayName: string | null; email: string } };
    items: Array<{
      id: string;
      customerId: string;
      branchId: string;
      previousLimit: number;
      approvedLimit: number | null;
      status: string;
      reviewedAt: Date | null;
      reviewNotes: string | null;
      reviewer: { user: { displayName: string | null; email: string } } | null;
      branch: { name: string; district: string | null; customer: { name: string } };
    }>;
  }) {
    return quotaRequestResponseSchema.parse({
      id: row.id,
      membershipId: row.membershipId,
      requesterName:
        row.requester.user.displayName?.trim() || row.requester.user.email,
      requesterEmail: row.requester.user.email,
      requesterRole: row.requester.role,
      requestedLimit: row.requestedLimit,
      reason: row.reason,
      status: row.status,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNotes: row.reviewNotes,
      createdAt: row.createdAt.toISOString(),
      items: row.items.map((item) => ({
        id: item.id,
        customerId: item.customerId,
        branchId: item.branchId,
        customerName: item.branch.customer.name,
        branchName: item.branch.name,
        district: item.branch.district,
        previousLimit: item.previousLimit,
        approvedLimit: item.approvedLimit,
        status: item.status,
        reviewedAt: item.reviewedAt?.toISOString() ?? null,
        reviewedByName: item.reviewer
          ? item.reviewer.user.displayName?.trim() || item.reviewer.user.email
          : null,
        reviewedByEmail: item.reviewer?.user.email ?? null,
        reviewNotes: item.reviewNotes,
      })),
    });
  }
}
