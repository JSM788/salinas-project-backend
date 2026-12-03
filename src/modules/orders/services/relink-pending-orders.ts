import { Transaction } from '../../../database/prisma.service';

/**
 * Links unassociated Brango orders (`pending_link`) to a commercial membership
 * whenever a user is created or their phone number is updated.
 */
export async function relinkPendingOrdersByPhone(
  tx: Transaction,
  params: {
    companyId: string;
    membershipId: string;
    phone?: string | null;
    displayName?: string | null;
    email?: string | null;
  },
): Promise<number> {
  const rawPhone = params.phone?.trim() || '';
  const digitsOnly = rawPhone.replace(/\D/g, '');
  const nationalNumber =
    digitsOnly.length >= 9 ? digitsOnly.slice(-9) : digitsOnly;
  if (!nationalNumber) return 0;

  const phoneVariants = Array.from(
    new Set([
      nationalNumber,
      rawPhone,
      digitsOnly,
      `+${digitsOnly}`,
      `+51${nationalNumber}`,
      `51${nationalNumber}`,
    ]),
  ).filter(Boolean);

  const commercialName =
    params.displayName?.trim() || params.email?.trim() || null;

  const result = await tx.trackedOrder.updateMany({
    where: {
      companyId: params.companyId,
      linkStatus: 'pending_link',
      membershipId: null,
      OR: [
        ...phoneVariants.map((p) => ({ reportedCommercialPhone: p })),
        { reportedCommercialPhone: { endsWith: nationalNumber } },
      ],
    },
    data: {
      membershipId: params.membershipId,
      linkStatus: 'linked',
      linkReason: null,
      ...(commercialName ? { reportedCommercialName: commercialName } : {}),
    },
  });

  return result.count;
}
