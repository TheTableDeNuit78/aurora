/** The built app (`web:serve-static`) in place of the dev server. */
export const isStaticPwaE2E = process.env['IPTVNATOR_E2E_STATIC_PWA'] === '1';

/**
 * Where the app under test answers. One place for `playwright.config.ts` and
 * the mocked backend, which allows this origin only: they disagreed for the
 * built app without BASE_URL, and no provider could be read (22 Dec 2026).
 */
export const APP_URL =
    process.env['BASE_URL'] ||
    (isStaticPwaE2E
        ? `http://localhost:${process.env['IPTVNATOR_E2E_STATIC_PORT'] ?? '4300'}`
        : 'http://localhost:4200');
