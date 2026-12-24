import { defineConfig } from 'vitest/config';
// Browser-driven tests share a loaded CI runner; the 5 s default is too tight for them.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 } });
