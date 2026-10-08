const { PrismaClient } = require('@prisma/client');

// Singleton pattern – avoid multiple Prisma Client instances during hot-reload in dev
const globalForPrisma = globalThis;

const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = prisma;
}

module.exports = prisma;
