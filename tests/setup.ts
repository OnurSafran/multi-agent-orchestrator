import { vi, beforeAll, afterAll, beforeEach } from 'vitest';

// Mocking Prisma to avoid actual DB connections during unit tests
vi.mock('@/core/db', () => ({
  db: {
    run: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    runSnapshot: {
      create: vi.fn(),
      upsert: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    projectMemory: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

// Mocking some process/env settings if needed
beforeAll(() => {
  process.env.NODE_ENV = 'test';
});

beforeEach(() => {
  vi.clearAllMocks();
});
