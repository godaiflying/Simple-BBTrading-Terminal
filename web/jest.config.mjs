import nextJest from 'next/jest.js'

const withNext = nextJest({ dir: './' })

export default withNext({
  testEnvironment: 'jsdom',
  testMatch: ['<rootDir>/tests/**/*.test.{ts,tsx}'],
  setupFilesAfterEnv: ['<rootDir>/tests/support/setup.ts'],
  moduleNameMapper: {
    // Drawing needs a real canvas. The browser tests cover the real library.
    '^lightweight-charts$': '<rootDir>/tests/support/charts.ts',
    '^next/navigation$': '<rootDir>/tests/support/navigation.ts',
    '^@/(.*)$': '<rootDir>/$1',
  },
  collectCoverageFrom: ['{app,components,lib,monitor}/**/*.{ts,tsx}', '!lib/types.ts', '!monitor/main.ts'],
  coverageReporters: ['text', 'json-summary'],
  // Every function needs a test. Raise these if you like; never lower them to pass.
  coverageThreshold: { global: { statements: 98, branches: 98, functions: 100, lines: 98 } },
})
