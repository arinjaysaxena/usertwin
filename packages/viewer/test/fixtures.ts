import type { Trajectory } from '@usertwin/core/schema';

export function session(id: string, overrides: Partial<Trajectory> = {}): Trajectory {
  return {
    version: 1,
    id,
    task: 'Sign up',
    startUrl: 'http://localhost/',
    persona: 'novice',
    startedAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T10:00:04.000Z',
    status: 'done',
    steps: [],
    ...overrides,
  };
}
