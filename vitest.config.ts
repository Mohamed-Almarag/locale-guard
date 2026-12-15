import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    clearMocks: true,
    // The git tests can pass the default 5 seconds on a busy machine
    testTimeout: 30_000
  }
})
