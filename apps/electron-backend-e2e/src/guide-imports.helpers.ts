import type { Page } from '@playwright/test';

/**
 * Follows the guide's imports as the main process reports them. No screen
 * shows them since IPTVnator's « EPG IMPORT » panel left (Hugo, 19 Dec 2026
 * at 01:13): a test that waits for one asks here. To call before the import
 * starts; the record lives as long as the page is not reloaded.
 */
export async function watchGuideImports(page: Page): Promise<void> {
    await page.evaluate(() => {
        const statuses: Record<string, string> = {};
        const record = document.documentElement.dataset;
        record['guideImports'] = '{}';
        window.electron.onEpgProgress?.((progress) => {
            statuses[progress.url] = progress.status;
            record['guideImports'] = JSON.stringify(statuses);
        });
    });
}

/** Each source's last status since `watchGuideImports`, by its address. */
export async function guideImports(
    page: Page
): Promise<Record<string, string>> {
    return page.evaluate(() =>
        JSON.parse(document.documentElement.dataset['guideImports'] ?? '{}')
    );
}
