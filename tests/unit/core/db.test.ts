import { describe, it, expect, vi } from 'vitest';

// db.js exports an instance from @prisma/client
vi.mock('@prisma/client', () => {
    return {
        PrismaClient: class {
            $connect = vi.fn();
            $disconnect = vi.fn();
        }
    };
});

describe('Database Instance', () => {
    it('should export a db instance', async () => {
        const { db } = await import('@/core/db.js');
        expect(db).toBeDefined();
    });
});
