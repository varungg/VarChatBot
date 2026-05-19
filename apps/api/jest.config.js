/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: '<rootDir>/tsconfig.jest.json',
    }],
  },
  moduleNameMapper: {
    '^@chatbot/db$': '<rootDir>/../../packages/db/src/index.ts',
    '^@chatbot/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    // Strip .js extensions from local imports (NodeNext tsconfig → ts-jest compat)
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/__tests__/**',
    '!src/index.ts',
  ],
};
