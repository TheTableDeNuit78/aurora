import { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
} from './electron-test-fixtures';

/**
 * Saving the settings never scrolls the page (C530, the 4 and the 5,
 * 12 Dec 2026). A click that Playwright retries forces, on its 1st to 3rd
 * retries, a `scrollIntoView` on the save button — and the save bar,
 * `position: sticky` at the end of the form, takes the page towards its
 * bottom. The page then closed scrolled or not depending on timing, and the
 * captures taken at close differed between runs. Each test below makes one
 * cause of a retry certain; without saveSettings settling it first, it fails
 * every time.
 */
test.describe('Settings save bar', () => {
    test('@settings @electron saving while the bar still slides in leaves the page where it is', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await openLongSection(page);
            // 120 ms, driven by `bottom` (the main thread, not the
            // compositor): the click starts while the bar moves, and the bar
            // stops on a retry that scrolls (the 2nd or the 3rd).
            await page.addStyleTag({
                content: `
                    @keyframes e2e-save-bar-slide {
                        from { bottom: -48px; }
                        to { bottom: 16px; }
                    }
                    .unsaved-bar {
                        animation: e2e-save-bar-slide 120ms linear !important;
                    }
                `,
            });
            await makeDirty(page);

            await saveSettings(page);

            expect(await scrollTop(page)).toBe(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @electron saving right after a select leaves the page where it is', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await openSettings(page);
            await expectLongerThanWindow(page);
            // The option is clicked by hand, as most tests do: the select is
            // still closing when the save bar enters. The first opening is the
            // slowest, the next ones find everything loaded: three rounds.
            for (let round = 0; round < 3; round++) {
                await page.getByTestId('select-startup-behavior').click();
                await page
                    .getByTestId(round % 2 ? 'first-view' : 'restore-last-view')
                    .click();

                await saveSettings(page);

                expect(await scrollTop(page), `round ${round}`).toBe(0);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});

/** The EPG section, longer than the window: a scroll would show. */
async function openLongSection(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'epg');
    await expectLongerThanWindow(page);
}

/** Otherwise « the page did not move » would prove nothing. */
async function expectLongerThanWindow(page: Page): Promise<void> {
    expect(
        await page
            .locator('main.workspace-content')
            .evaluate((main) => main.scrollHeight - main.clientHeight)
    ).toBeGreaterThan(100);
}

async function makeDirty(page: Page): Promise<void> {
    await page.locator('[data-test-id="epg-offset-minutes"]').fill('-90');
    expect(await scrollTop(page)).toBe(0);
}

function scrollTop(page: Page): Promise<number> {
    return page
        .locator('main.workspace-content')
        .evaluate((main) => main.scrollTop);
}
