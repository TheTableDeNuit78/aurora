import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';
import { machineFaultRetries } from '@iptvnator/shared/testing';
import { APP_URL, isStaticPwaE2E } from './src/app-url';

// For CI, you may want to set BASE_URL to the deployed application.
const baseURL = APP_URL;
// The dev server without hot reload (`web:serve:e2e`, 3O-E2E-WEB-SERVE-SANS-HMR-F4):
// with it, a page load asked for 193 `@ng/component` modules of its 422
// requests (the trace of add-source-forms, 16 Dec 2026) and loaded every
// `@defer` block eagerly (NG0751): the specs never met a real `@defer`.
const webServerCommand = isStaticPwaE2E
    ? `pnpm nx run web:serve-static --port=${new URL(baseURL).port || '4300'}`
    : process.env['BASE_URL']
      ? `pnpm nx run web:serve:e2e --port=${new URL(baseURL).port || '4200'}`
      : 'node apps/web-e2e/servir-construite.mjs';
const reuseExistingWebServer = isStaticPwaE2E ? false : !process.env['CI'];
const webBackendPort = process.env['WEB_BACKEND_PORT'] ?? '3333';
const storageBackendPort = process.env['STORAGE_BACKEND_PORT'] ?? '3334';
// Path only; the backend creates it. A new pid gives every run an empty store.
const storageBackendDataDir = join(
    tmpdir(),
    `iptvnator-web-e2e-storage-${process.pid}`
);
// Aurora's phone specs keep their accounts apart (the third backend below).
// 3336, never 3335: a TV probes 3335 for an IPTVnator server.
const auroraStorageBackendPort =
    process.env['AURORA_STORAGE_BACKEND_PORT'] ?? '3336';
const auroraStorageBackendDataDir = join(
    tmpdir(),
    `iptvnator-web-e2e-aurora-storage-${process.pid}`
);

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
    ...nxE2EPreset(__filename, { testDir: './src' }),
    testMatch: ['**/*.e2e.ts'],
    /* Nx's preset replays every failure twice on CI; here, only when the
     * machine let go (libs/shared/testing, machine-fault-retries.ts) */
    retries: machineFaultRetries(),
    reporter: [
        ['list'],
        [
            'html',
            {
                outputFolder: '../../dist/playwright-report/web-e2e',
            },
        ],
        [
            'json',
            {
                outputFile: '../../dist/test-results/web-e2e/results.json',
            },
        ],
    ],
    /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
    use: {
        baseURL,
        /* A light trace from the first attempt, kept only when it fails: actions, console,
         * network and sources, without DOM snapshots or the screencast (those doubled the
         * run time, 21 Dec 2026). See https://playwright.dev/docs/trace-viewer */
        trace: {
            mode: 'retain-on-first-failure',
            snapshots: false,
            screenshots: false,
            sources: true,
        },
    },
    /* Run local dev servers before starting the tests.
     * Both the Angular app and the Stalker mock server start in parallel.
     *
     * MOCK_PORT / XTREAM_MOCK_PORT relocate a mock for the whole run: the
     * health checks below and the specs' MOCK_SERVER constants read them, and
     * both mock servers honour them as a fallback for PORT (their serve
     * targets no longer pin PORT, so an explicit shell value reaches the
     * process). That is what lets two worktrees run E2E side by side when one
     * already holds 3210/3211. WEB_BACKEND_PORT does the same for the web
     * backend and self-hosted.e2e.ts, which is the only spec that calls it.
     */
    webServer: [
        {
            command: webServerCommand,
            url: baseURL,
            reuseExistingServer: reuseExistingWebServer,
            cwd: workspaceRoot,
            timeout: 900000,
        },
        /* The mocks run as one node process, not through `nx run …:serve`:
         * Nx starts its command in a detached process group, so Playwright's
         * process-group kill missed it and the server kept its port. */
        {
            command: 'node --import tsx apps/stalker-mock-server/src/main.ts',
            env: {
                NODE_ENV: 'development',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
            },
            url: `http://localhost:${process.env['MOCK_PORT'] ?? '3210'}/health`,
            reuseExistingServer: !process.env['CI'],
            cwd: workspaceRoot,
        },
        {
            command: 'node --import tsx apps/xtream-mock-server/src/main.ts',
            env: {
                NODE_ENV: 'development',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
            },
            url: `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}/health`,
            reuseExistingServer: !process.env['CI'],
            cwd: workspaceRoot,
        },
        /* Same single-process launch for the backend; `env` mirrors the
         * `web-backend:serve` target, which stays the manual entry point. */
        {
            command: 'node --import tsx apps/web-backend/src/main.ts',
            env: {
                PORT: webBackendPort,
                CLIENT_URL: new URL(baseURL).origin,
                BACKEND_URL: '/api',
                IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS: '1',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
            },
            url: `http://localhost:${webBackendPort}/health`,
            reuseExistingServer: !process.env['CI'],
            cwd: workspaceRoot,
        },
        /* A second backend with server storage, used only by
         * server-storage.e2e.ts; the specs above keep the stateless one.
         * STORAGE_BACKEND_PORT relocates it like WEB_BACKEND_PORT. */
        {
            command: 'node --import tsx apps/web-backend/src/main.ts',
            env: {
                PORT: storageBackendPort,
                CLIENT_URL: new URL(baseURL).origin,
                BACKEND_URL: '/api',
                IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS: '1',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
                IPTVNATOR_STORAGE: 'server',
                IPTVNATOR_DATA_DIR: storageBackendDataDir,
            },
            url: `http://localhost:${storageBackendPort}/health`,
            // Never another backend on that port: the specs delete every
            // playlist before each test, which would wipe its library.
            reuseExistingServer: false,
            cwd: workspaceRoot,
        },
        /* A third backend with server storage, for Aurora's phone specs
         * (aurora-telephone-*, phone-audio-relay, server-qr-pairing; their
         * URL: aurora-storage-backend.helpers.ts). They shared the one above
         * and server-storage.e2e.ts's DELETE /v1/playlists wiped their
         * accounts mid-test (C492 B). AURORA_STORAGE_BACKEND_PORT relocates it. */
        {
            command: 'node --import tsx apps/web-backend/src/main.ts',
            env: {
                PORT: auroraStorageBackendPort,
                CLIENT_URL: new URL(baseURL).origin,
                BACKEND_URL: '/api',
                IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS: '1',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
                IPTVNATOR_STORAGE: 'server',
                IPTVNATOR_DATA_DIR: auroraStorageBackendDataDir,
            },
            url: `http://localhost:${auroraStorageBackendPort}/health`,
            reuseExistingServer: false,
            cwd: workspaceRoot,
        },
    ],
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },

        {
            name: 'firefox',
            use: { ...devices['Desktop Firefox'] },
        },

        {
            name: 'webkit',
            use: { ...devices['Desktop Safari'] },
        },

        // Uncomment for mobile browsers support
        /* {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
    },
    {
      name: 'Mobile Safari',
      use: { ...devices['iPhone 12'] },
    }, */

        // Uncomment for branded browsers
        /* {
      name: 'Microsoft Edge',
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
    {
      name: 'Google Chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    } */
    ],
});
