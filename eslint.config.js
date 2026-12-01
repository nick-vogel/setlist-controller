// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/', 'test-results/', 'playwright-report/'] },
  {
    files: ['**/*.{js,ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    // The code the leader iPad and the band's phones run. Safari before iPadOS 15.4 has no
    // Array.prototype.at, and a call to it blanked the leader page's Timeline view
    // (setlist-controller#45).
    files: ['web/**/*.{ts,tsx}', 'src/shared/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'at', message: 'Index the array instead: Safari before iPadOS 15.4 has no Array.prototype.at.' },
      ],
    },
  },
);
