import playwright from 'eslint-plugin-playwright';
import baseConfig from '../../eslint.config.mjs';

export default [
  playwright.configs['flat/recommended'],
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.js'],
    // Override or add rules here
    rules: {},
  },
  {
    // The benchmarks' errors name the rule that broke, never a value, and an
    // AggregateError there keeps the first failure as its cause.
    files: ['**/src/performance/**/*.ts'],
    rules: { 'preserve-caught-error': 'off' },
  },
];
