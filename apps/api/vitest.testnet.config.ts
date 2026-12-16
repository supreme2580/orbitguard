import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.testnet.test.ts'],
    globals: true,
    testTimeout: 60000,
    hookTimeout: 30000,
    // Only run if explicitly enabled
    // Run with: ENABLE_TESTNET_SPEND=true pnpm test:testnet
  },
});
