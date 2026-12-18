// Demo data for local dev and the pitch demo. Full seed (customers, 90 days of khata) lands in issue #1.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const merchantUser = await prisma.user.upsert({
    where: { phone: '+919900000001' },
    update: {},
    create: { phone: '+919900000001', role: 'MERCHANT', name: 'Ganesh Rao' },
  });
  await prisma.merchant.upsert({
    where: { userId: merchantUser.id },
    update: {},
    create: { userId: merchantUser.id, shopName: 'Shree Ganesh Kirana', city: 'Tumakuru', qrCode: 'upi://pay?pa=ganeshkirana@demo' },
  });
  const customerUser = await prisma.user.upsert({
    where: { phone: '+919900000002' },
    update: {},
    create: { phone: '+919900000002', role: 'CUSTOMER', name: 'Sunita Devi' },
  });
  await prisma.customer.upsert({
    where: { phone: '+919900000002' },
    update: {},
    create: { phone: '+919900000002', name: 'Sunita Devi', userId: customerUser.id },
  });
}

main().finally(() => prisma.$disconnect());
