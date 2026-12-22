import {
    test as base,
    expect,
    type BrowserContext,
    type Page,
} from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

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

export const test = base.extend<{ context: BrowserContext; page: Page }>({
    context: async ({ context }, use) => {
        await context.addInitScript(startInEnglish);
        await use(context);
    },
    page: async ({ page }, use, testInfo) => {
        if (process.env['IPTVNATOR_E2E_V8_COVERAGE'] !== '1') {
            await use(page);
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
