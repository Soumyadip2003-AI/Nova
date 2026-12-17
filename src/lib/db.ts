import 'dotenv/config';
import { PrismaClient } from '@/generated/prisma';
import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaPg } from '@prisma/adapter-pg';

const globalForPrisma = global as unknown as {
    prisma: PrismaClient;
};

function isNeonUrl(connectionString: string): boolean {
    try {
        const host = new URL(connectionString).hostname.toLowerCase();
        return host.endsWith('.neon.tech') || host.endsWith('.neon.build');
    } catch {
        return false;
    }
}

function createPrismaClient() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
        throw new Error('DATABASE_URL environment variable is not set');
    }

    const adapter = isNeonUrl(connectionString)
        ? new PrismaNeon({ connectionString })
        : new PrismaPg({ connectionString });

    return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma || createPrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

