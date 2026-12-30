/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  projects: [
    '<rootDir>/packages/core',
    '<rootDir>/packages/cli',
    '<rootDir>/packages/relay'
  ]
};
