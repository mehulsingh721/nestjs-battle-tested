// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Vendor SDKs are imported only in their adapter lib (one seam that meters,
// retries and records). Add one entry per vendor; allow it in the adapter's
// files with the override below.
const VENDOR_BANS = [
  {
    names: ['openai', '@anthropic-ai/sdk', 'ai'],
    patterns: ['openai/*', '@anthropic-ai/sdk/*', '@ai-sdk/*', 'ai/*'],
    message: 'Model calls go through @scope/llm, which caps and records them.',
    allowIn: ['libs/llm/src/**/*.ts'],
  },
  // { names: ['stripe'], patterns: ['stripe/*'], message: 'Use BillingProvider in apps/billing.', allowIn: ['apps/billing/src/providers/**/*.ts'] },
];

/** no-restricted-imports for every vendor except `allowed`. */
function vendorBans(allowed = []) {
  const bans = VENDOR_BANS.filter((ban) => !allowed.includes(ban));
  return [
    'error',
    {
      paths: bans.flatMap((b) => b.names.map((name) => ({ name, message: b.message }))),
      patterns: bans.map((b) => ({ group: b.patterns, message: b.message })),
    },
  ];
}

export default tseslint.config(
  { ignores: ['eslint.config.mjs', 'libs/db/src/generated/**', 'dist/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
      sourceType: 'commonjs',
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Method shorthand is checked bivariantly even under strictFunctionTypes.
      '@typescript-eslint/method-signature-style': 'error',
      // A public function's return type is its contract.
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
      'no-restricted-imports': vendorBans(),
      // The env schema is the only list of settings (references/config.md).
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'Read settings through ConfigService, or env() from @scope/contracts where DI does not reach.',
        },
      ],
    },
  },
  // Each vendor's adapter may import its own SDK, and no other.
  ...VENDOR_BANS.map((ban) => ({
    files: ban.allowIn,
    rules: { 'no-restricted-imports': vendorBans([ban]) },
  })),
  {
    // The loader reads and fills process.env; specs set it before resetEnvCache().
    files: ['libs/contracts/src/env.ts', '**/*.spec.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    // camelCase values, PascalCase types, no SCREAMING_CASE (constants live in
    // @scope/constants), no I-prefix. Nest decorator factories are PascalCase.
    files: ['apps/**/*.ts', 'libs/**/*.ts', 'test/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: {
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
        { selector: 'variable', modifiers: ['destructured'], format: null },
        { selector: 'import', format: null },
        { selector: 'typeLike', format: ['PascalCase'] },
        { selector: 'interface', format: ['PascalCase'], custom: { regex: '^I[A-Z]', match: false } },
        { selector: 'variable', types: ['function'], format: ['camelCase', 'PascalCase'] },
        {
          selector: ['objectLiteralProperty', 'typeProperty', 'objectLiteralMethod', 'typeMethod'],
          format: null,
        },
      ],
    },
  },
);
