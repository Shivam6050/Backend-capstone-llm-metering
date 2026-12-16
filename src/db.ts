import { PrismaClient } from '@prisma/client';

const { applicationUri } = require('../scripts/mongo-uri.cjs');

const globalForPrisma = global as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    ...(process.env.MONGODB_URI && { datasourceUrl: applicationUri() }),
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
