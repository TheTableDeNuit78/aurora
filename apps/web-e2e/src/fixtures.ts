import {
    test as base,
    expect,
    type APIRequestContext,
    type Browser,
    type BrowserContext,
    type Page,
    type TestInfo,
} from '@playwright/test';
import { direLesFichiersPerdus } from './lost-stylesheets';
import { reprendreLesRefusDuNavigateur } from './refused-navigation';
import { direLeDemarrageBloque, suivreLesScripts } from './startup-stuck';
import { attendreApresNavigation } from './startup-wait';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { releaseRoutesOnClose } from './routes-in-flight';
import { retryTransportResets } from './transport-retries';

function safeArtifactName(value: string): string {
    return value
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 120);
}

/**
 * Aurora opens in French on a first start (choice C33 A, Hugo, 16 Nov 2026),
 * while these tests were written in English by IPTVnator. Every document
 * starts with the cold-start language hint `en` unless the page already
 * stored one, so a test that switches language keeps its choice on reload.
 * The `context` fixture installs it for every tab of the test's context; a
 * test that opens its own context (`browser.newContext`,
 * `launchPersistentContext`) passes it to `context.addInitScript` itself.
 */
export function startInEnglish(): void {
    const key = 'iptvnator:preferred-language';
    try {
        if (window.top === window && localStorage.getItem(key) === null) {
            localStorage.setItem(key, 'en');
        }
    } catch {
        // about:blank and other opaque origins have no storage.
    }
}

/** The running test's info; nothing outside a test. */
function currentTestInfo(): TestInfo | undefined {
    try {
        return base.info();
    } catch {
        return undefined;
    }
}

/**
 * A test's own calls to the shared servers (`request`, and `page.request`,
 * which is its context's) retry a connection reset where that is safe: see
 * `retryTransportResets`. Every page of `browser`, a test's own contexts
 * included, retries a `goto` the local server refused, and says so: see
 * `reprendreLesRefusDuNavigateur`; every context of `browser` closes without
 * failing on a `route` handler still in flight: see `releaseRoutesOnClose`.
 */
export const test = base.extend<
    {
        context: BrowserContext;
        page: Page;
        request: APIRequestContext;
    },
    { browser: Browser }
>({
    browser: [
        async ({ browser }, use) => {
            reprendreLesRefusDuNavigateur(browser, currentTestInfo);
            releaseRoutesOnClose(browser);
            await use(browser);
        },
        { scope: 'worker' },
    ],
    context: async ({ context }, use) => {
        await context.addInitScript(startInEnglish);
        retryTransportResets(context.request);
        await use(context);
    },
    request: async ({ request }, use) => {
        await use(retryTransportResets(request));
    },
    page: async ({ page }, use, testInfo) => {
        direLesFichiersPerdus(page, testInfo);
        const scriptsEnRoute = suivreLesScripts(page);
        attendreApresNavigation(page, testInfo);
        if (process.env['IPTVNATOR_E2E_V8_COVERAGE'] !== '1') {
            await use(page);
            await direLeDemarrageBloque(page, testInfo, scriptsEnRoute);
            return;
        }

        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        await page.coverage.startCSSCoverage({ resetOnNavigation: false });

        try {
            await use(page);
        } finally {
            const [js, css] = await Promise.all([
                page.coverage.stopJSCoverage(),
                page.coverage.stopCSSCoverage(),
            ]);
            const coverageDir = path.join(testInfo.outputDir, 'v8-coverage');
            const artifactName = safeArtifactName(testInfo.titlePath.join(' '));

            await mkdir(coverageDir, { recursive: true });
            await writeFile(
                path.join(coverageDir, `${artifactName || 'test'}.json`),
                `${JSON.stringify({ css, js }, null, 4)}\n`
            );
        }
    },
});

export { expect };
