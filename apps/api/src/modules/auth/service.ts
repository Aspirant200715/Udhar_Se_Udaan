import { Prisma } from '@prisma/client';
import type { User } from '@udaan/shared';
import { prisma } from '../../lib/db';
import { AppError } from '../../lib/errors';
import type { AuthContext } from '../../lib/jwt';

export type LoginResult = { auth: AuthContext; user: User };

const withLinks = { merchant: { select: { id: true } }, customer: { select: { id: true } } } as const;

/**
 * Resolves the account for a verified phone number.
 * - Existing user: log in.
 * - No user, but a merchant already added this phone as a customer: create the CUSTOMER user and
 *   link it to that Customer row (first app login of a khata customer).
 * - Neither: no account. Merchant sign-up is part of onboarding (#8).
 */
export async function loginWithPhone(phone: string): Promise<LoginResult> {
  const existing = await prisma.user.findUnique({ where: { phone }, include: withLinks });
  if (existing) return toResult(existing);

  const customer = await prisma.customer.findUnique({ where: { phone } });
  if (!customer) {
    throw new AppError('UNAUTHENTICATED', 'No account for this number yet. Ask your shop to add you, or sign up as a shop.');
  }

  try {
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { phone, role: 'CUSTOMER', name: customer.name } });
      // Only link a customer that has no login yet; a concurrent first login loses the unique race above.
      const linked = await tx.customer.updateMany({ where: { id: customer.id, userId: null }, data: { userId: created.id } });
      if (linked.count !== 1) throw new AppError('CONFLICT', 'This customer is already linked to another login');
      return tx.user.findUniqueOrThrow({ where: { id: created.id }, include: withLinks });
    });
    return toResult(user);
  } catch (e) {
    // Two first logins at the same moment: the loser hits the unique phone constraint, so read the winner's user.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return toResult(await prisma.user.findUniqueOrThrow({ where: { phone }, include: withLinks }));
    }
    throw e;
  }
}

function toResult(u: Prisma.UserGetPayload<{ include: typeof withLinks }>): LoginResult {
  return {
    auth: { userId: u.id, role: u.role, merchantId: u.merchant?.id ?? null, customerId: u.customer?.id ?? null },
    user: { id: u.id, phone: u.phone, role: u.role, name: u.name },
  };
}
