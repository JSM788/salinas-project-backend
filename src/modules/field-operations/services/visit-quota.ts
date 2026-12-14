import { Transaction } from '../../../database/prisma.service';
import { businessDate } from '../../../common/business-date';
import {
  businessMonthKey,
  businessMonthWindow,
  businessWeekKey,
  businessWeekWindow,
} from '../management/services/business-date-window';

export type VisitLimitPeriod = 'none' | 'weekly' | 'monthly';
export type VisitLimitMode = 'block' | 'approval';

export interface CompanyVisitPolicy {
  period: VisitLimitPeriod;
  defaultLimit: number;
  mode: VisitLimitMode;
}

export function normalizeVisitPolicy(company: {
  visitLimitPeriod?: string | null;
  visitLimitDefault?: number | null;
  visitLimitMode?: string | null;
}): CompanyVisitPolicy {
  const period: VisitLimitPeriod =
    company.visitLimitPeriod === 'none' ||
    company.visitLimitPeriod === 'weekly' ||
    company.visitLimitPeriod === 'monthly'
      ? company.visitLimitPeriod
      : 'monthly';
  const defaultLimit =
    typeof company.visitLimitDefault === 'number' &&
    company.visitLimitDefault >= 1
      ? company.visitLimitDefault
      : 1;
  const mode: VisitLimitMode =
    company.visitLimitMode === 'block' ? 'block' : 'approval';
  return { period, defaultLimit, mode };
}

export function periodKeyForDate(dateStr: string, period: VisitLimitPeriod): string {
  if (period === 'weekly') return businessWeekKey(dateStr);
  if (period === 'monthly') return businessMonthKey(dateStr);
  return 'all';
}

export function periodWindowForDate(
  dateStr: string,
  period: VisitLimitPeriod,
  timeZone: string,
): { gte: Date; lt: Date } | null {
  if (period === 'weekly') return businessWeekWindow(dateStr, timeZone);
  if (period === 'monthly') return businessMonthWindow(dateStr, timeZone);
  return null;
}

export function resolveEffectiveLimit(params: {
  policy: CompanyVisitPolicy;
  memberOverride?: number | null;
  assignmentLimit?: number | null;
}): number | null {
  if (params.policy.period === 'none') return null;
  return (
    params.assignmentLimit ??
    params.memberOverride ??
    params.policy.defaultLimit
  );
}

/**
 * Computes period usage counts per branchId for a given membership and reference date.
 */
export async function getMemberBranchUsageInPeriod(
  tx: Transaction,
  params: {
    companyId: string;
    membershipId: string;
    branchIds: string[];
    referenceDate: string;
    timeZone: string;
    period: VisitLimitPeriod;
    excludeVisitId?: string;
  },
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (params.period === 'none' || params.branchIds.length === 0) return counts;

  const window = periodWindowForDate(
    params.referenceDate,
    params.period,
    params.timeZone,
  );
  if (!window) return counts;

  const grouped = await tx.visit.groupBy({
    by: ['branchId'],
    where: {
      companyId: params.companyId,
      membershipId: params.membershipId,
      branchId: { in: params.branchIds },
      status: { not: 'cancelled' },
      scheduledAt: { gte: window.gte, lt: window.lt },
      ...(params.excludeVisitId ? { id: { not: params.excludeVisitId } } : {}),
    },
    _count: { _all: true },
  });

  for (const row of grouped) {
    counts.set(row.branchId, row._count._all);
  }
  return counts;
}

/**
 * Resolves the effective policy, per-branch visit limits, current period usage,
 * and pending quota request overrides for a list of branches.
 */
export async function getBranchQuotaSnapshots(
  tx: Transaction,
  params: {
    companyId: string;
    membershipId: string;
    branchIds: string[];
    referenceDate?: string;
    timeZone: string;
  },
) {
  const [company, member] = await Promise.all([
    tx.company.findUniqueOrThrow({
      where: { id: params.companyId },
      select: {
        visitLimitPeriod: true,
        visitLimitDefault: true,
        visitLimitMode: true,
      },
    }),
    tx.membership.findUnique({
      where: { id: params.membershipId },
      select: { visitLimitOverride: true },
    }),
  ]);

  const policy = normalizeVisitPolicy(company);
  const refDate =
    params.referenceDate ?? businessDate(new Date(), params.timeZone);

  const [assignments, usageMap, pendingItems] = await Promise.all([
    params.branchIds.length > 0
      ? tx.customerAssignment.findMany({
          where: {
            companyId: params.companyId,
            membershipId: params.membershipId,
            branchId: { in: params.branchIds },
          },
          select: { branchId: true, monthlyVisitLimit: true },
        })
      : Promise.resolve([]),
    getMemberBranchUsageInPeriod(tx, {
      companyId: params.companyId,
      membershipId: params.membershipId,
      branchIds: params.branchIds,
      referenceDate: refDate,
      timeZone: params.timeZone,
      period: policy.period,
    }),
    params.branchIds.length > 0
      ? tx.visitQuotaRequestItem.findMany({
          where: {
            companyId: params.companyId,
            branchId: { in: params.branchIds },
            status: 'pending',
            request: {
              membershipId: params.membershipId,
              status: 'pending',
            },
          },
          select: {
            branchId: true,
            request: { select: { requestedLimit: true } },
          },
          orderBy: { request: { createdAt: 'desc' } },
        })
      : Promise.resolve([]),
  ]);

  const assignmentMap = new Map(
    assignments.map((a) => [a.branchId, a.monthlyVisitLimit]),
  );
  const pendingMap = new Map<string, number>();
  for (const item of pendingItems) {
    if (!pendingMap.has(item.branchId)) {
      pendingMap.set(item.branchId, item.request.requestedLimit);
    }
  }

  return {
    policy,
    memberOverride: member?.visitLimitOverride ?? null,
    getSnapshot(branchId: string) {
      const assignmentLimit = assignmentMap.get(branchId) ?? null;
      const limit = resolveEffectiveLimit({
        policy,
        memberOverride: member?.visitLimitOverride ?? null,
        assignmentLimit,
      });
      const used = usageMap.get(branchId) ?? 0;
      const pendingRequestedLimit = pendingMap.get(branchId) ?? null;
      return {
        period: policy.period,
        mode: policy.mode,
        limit,
        used,
        assignmentLimit,
        pendingRequestedLimit,
      };
    },
  };
}

/**
 * Computes batched period usage counts across all members for a page of branches
 * (used by Manager customer directory to show live usage per assigned commercial/merchandiser).
 */
export async function getBranchesAssignmentsQuotaLookup(
  tx: Transaction,
  params: {
    companyId: string;
    branchIds: string[];
    timeZone: string;
    referenceDate?: string;
  },
) {
  const refDate =
    params.referenceDate ?? businessDate(new Date(), params.timeZone || 'America/Lima');

  const company = await tx.company.findUnique({
    where: { id: params.companyId },
    select: {
      visitLimitPeriod: true,
      visitLimitDefault: true,
      visitLimitMode: true,
    },
  });
  const policy = normalizeVisitPolicy(company ?? {});
  const usageMap = new Map<string, number>();

  if (policy.period !== 'none' && params.branchIds.length > 0) {
    const window = periodWindowForDate(refDate, policy.period, params.timeZone);
    if (window) {
      const grouped = await tx.visit.groupBy({
        by: ['membershipId', 'branchId'],
        where: {
          companyId: params.companyId,
          branchId: { in: params.branchIds },
          status: { not: 'cancelled' },
          scheduledAt: { gte: window.gte, lt: window.lt },
        },
        _count: { _all: true },
      });
      for (const row of grouped) {
        usageMap.set(`${row.membershipId}:${row.branchId}`, row._count._all);
      }
    }
  }

  return {
    policy,
    getAssignmentQuota(params2: {
      membershipId: string;
      branchId: string;
      memberOverride?: number | null;
      assignmentLimit?: number | null;
    }) {
      return {
        visitCount:
          usageMap.get(`${params2.membershipId}:${params2.branchId}`) ?? 0,
        visitLimit: resolveEffectiveLimit({
          policy,
          memberOverride: params2.memberOverride ?? null,
          assignmentLimit: params2.assignmentLimit ?? null,
        }),
        visitLimitPeriod: policy.period,
      };
    },
  };
}
