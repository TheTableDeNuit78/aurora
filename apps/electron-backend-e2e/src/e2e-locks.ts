import type { Page } from '@playwright/test';
import { HOSTED_SERVER_PORT } from '@iptvnator/shared/interfaces';

/**
 * Playwright test locks (`test.describe.configure({ lock })`, Playwright
 * 1.64): tests that share a lock name never run at the same time, while every
 * other test keeps running on the other workers.
 *
 * The phone server listens on a FIXED port (`HOSTED_SERVER_PORT`): two e2e that
 * start it at once steal the port from each other ("Port 4334 is in use").
 * Every e2e that starts it — the `hosted-server-start` button,
 * `hostedServerControl`, a profile with `HOSTED_SERVER_ENABLED` — declares, at
 * the top level of its file:
 *
 *     test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });
 *
 * An e2e that starts the phone server without it only holds at one worker.
 */
export const HOSTED_SERVER_PORT_LOCK = `port-${HOSTED_SERVER_PORT}`;

/**
 * The machine's clipboard is one for the whole Windows session. Every copy the
 * app makes stays in its page during the e2e (e2e-clipboard.preload.cjs:
 * `window.__auroraE2eCopies`), so no test touches it — except the ones that
 * read it back from the main process (`clipboard.readText()`), which first
 * call `useSystemClipboard(page)` and declare, at the top level of their file:
 *
 *     test.describe.configure({ lock: SYSTEM_CLIPBOARD_LOCK });
 *
 * so that two of them never write and read it at the same time.
 */
export const SYSTEM_CLIPBOARD_LOCK = 'system-clipboard';

/** Lets this page's next copies reach the machine's clipboard (see above). */
export async function useSystemClipboard(page: Page): Promise<void> {
    await page.evaluate(() => {
        (
            window as unknown as { __auroraE2eSystemClipboard?: boolean }
        ).__auroraE2eSystemClipboard = true;
    });
}

/** The copies this page kept instead of the machine's clipboard, in order. */
export async function pageCopies(page: Page): Promise<string[]> {
    return page.evaluate(() => [
        ...((window as unknown as { __auroraE2eCopies?: string[] })
            .__auroraE2eCopies ?? []),
    ]);
}
