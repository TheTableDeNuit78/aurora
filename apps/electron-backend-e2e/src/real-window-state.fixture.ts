import type { Page } from '@playwright/test';
import { expect } from './electron-test-fixtures';

/**
 * The window's real state, as the page sees it.
 *
 * Playwright asks every page it drives to act as if it had the focus
 * (`Emulation.setFocusEmulationEnabled`, playwright-core `crPage.ts`). In
 * Chromium that request also holds the page « visible » for as long as the
 * session that made it keeps it: a window reduced for good still says
 * `visibilityState: 'visible'` and `hasFocus(): true`, and nothing the app
 * does when it is left can be seen. A CDP session of our own cannot undo it
 * (it only drops its own request): the one that asked must let go.
 * That session is not in Playwright's public API; a version that moves it
 * fails here by name, not further on by a state that never comes.
 */
interface CdpSession {
    send(
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: boolean }
    ): Promise<unknown>;
}

interface PlaywrightInternals {
    readonly _connection?: {
        toImpl?(page: Page): {
            readonly delegate?: {
                readonly _mainFrameSession?: { readonly _client?: CdpSession };
            };
        };
    };
}

function ownSession(page: Page): CdpSession {
    const connection = (page as unknown as PlaywrightInternals)._connection;
    const session =
        connection?.toImpl?.(page)?.delegate?._mainFrameSession?._client;
    if (typeof session?.send !== 'function') {
        throw new Error(
            "Playwright's own CDP session is not where 1.66.1 keeps it: see real-window-state.fixture.ts"
        );
    }
    return session;
}

/** The page sees its window as it is: in front, behind, reduced. */
export async function showRealWindowState(page: Page): Promise<void> {
    await ownSession(page).send('Emulation.setFocusEmulationEnabled', {
        enabled: false,
    });
}

/**
 * Playwright's focus again: the windows of the other workers, on the same
 * desktop, take the real one from each other.
 */
export async function emulateFocusAgain(page: Page): Promise<void> {
    await ownSession(page).send('Emulation.setFocusEmulationEnabled', {
        enabled: true,
    });
}

/** The proof that the page knows it: its window reduced, it is hidden. */
export async function expectPageHidden(page: Page): Promise<void> {
    await expect
        .poll(() => page.evaluate(() => document.visibilityState), {
            message: 'the page of a reduced window is hidden',
            timeout: 10_000,
        })
        .toBe('hidden');
}
