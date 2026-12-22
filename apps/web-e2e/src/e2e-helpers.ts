import type {
    APIRequestContext,
    Locator,
    Page,
    TestInfo,
} from '@playwright/test';
import { expect } from './fixtures';
import { rasterTextContrast } from './ui-consistency.fixture';

/**
 * Move keyboard focus to the next (or previous) tabbable element the way a
 * user of that browser does.
 *
 * Safari's default keyboard preference makes plain Tab visit only text fields
 * and links; buttons are reached with Option+Tab, or with plain Tab once
 * "Press Tab to highlight each item on a webpage" is enabled. Playwright's
 * WebKit emulates that default, so a plain `Tab` from a focused channel pane
 * lands on the sidebar search field instead of the first row button — the
 * app's focus order is intact, Safari simply skips the button. Pressing
 * Option+Tab there keeps the assertion about the app's DOM order rather than
 * about Safari's preference; Chromium and Firefox treat Alt+Tab as a plain
 * Tab, but they get the unmodified key so their run stays a literal user Tab.
 */
/**
 * Material slide toggles render `aria-checked` after Angular's next change
 * detection, later than Playwright's `check()` looks, which then reports
 * that the click changed nothing. Click when needed and wait for the state.
 */
export async function setSwitch(
    toggle: Locator,
    checked: boolean
): Promise<void> {
    if ((await toggle.isChecked()) !== checked) {
        await toggle.click();
    }
    await expect(toggle).toBeChecked({ checked });
}

export async function pressTab(
    page: Page,
    browserName: string,
    direction: 'forward' | 'backward' = 'forward'
): Promise<void> {
    const modifiers = [
        ...(browserName === 'webkit' ? ['Alt'] : []),
        ...(direction === 'backward' ? ['Shift'] : []),
    ];
    await page.keyboard.press([...modifiers, 'Tab'].join('+'));
}

export async function setInputValue(
    input: Locator,
    value: string
): Promise<void> {
    await input.fill('');
    await input.fill(value);

    if ((await input.inputValue()) === value) {
        return;
    }

    await input.click();
    await input.press('ControlOrMeta+A');
    await input.press('Backspace');
    await input.type(value);
    await expect(input).toHaveValue(value);
}

/**
 * POST to a mock-server control endpoint, retrying transport errors.
 *
 * The mock servers are shared by every spec file and Playwright runs those
 * files in parallel workers, so a burst of concurrent control requests can
 * occasionally be met with ECONNRESET. That is a transport hiccup, not a
 * failure of the test under it.
 */
export async function postWithRetry(
    request: APIRequestContext,
    url: string,
    attempts = 3
): Promise<void> {
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            const response = await request.post(url);
            if (response.ok()) {
                return;
            }
            lastError = new Error(`POST ${url} failed: ${response.status()}`);
        } catch (error) {
            lastError = error;
        }

        await new Promise((resolve) =>
            setTimeout(resolve, 250 * (attempt + 1))
        );
    }

    throw lastError;
}

/** Wait for native scrolling to settle before the next discrete keyboard action. */
export async function waitForScrollIdle(scrollOwner: Locator): Promise<void> {
    await scrollOwner.evaluate(
        (element) =>
            new Promise<void>((resolve) => {
                let last = element.scrollTop;
                let stableFrames = 0;
                const frame = () => {
                    stableFrames =
                        element.scrollTop === last ? stableFrames + 1 : 0;
                    last = element.scrollTop;
                    if (stableFrames === 3) resolve();
                    else requestAnimationFrame(frame);
                };
                requestAnimationFrame(frame);
            })
    );
}

/** Measure flat UI surfaces after alpha compositing, including CSS color-mix. */
export async function surfaceContrast(locator: Locator): Promise<{
    border: number;
    fill: number;
}> {
    return locator.evaluate((element) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d');
        if (!context)
            throw new Error('Canvas is required to measure surface contrast');
        const paint = (color: string) => {
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
        };
        const luminance = () => {
            const channels = Array.from(context.getImageData(0, 0, 1, 1).data)
                .slice(0, 3)
                .map((value) => {
                    const channel = value / 255;
                    return channel <= 0.04045
                        ? channel / 12.92
                        : ((channel + 0.055) / 1.055) ** 2.4;
                });
            return (
                channels[0] * 0.2126 +
                channels[1] * 0.7152 +
                channels[2] * 0.0722
            );
        };
        const ratio = (first: number, second: number) =>
            (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
        const ancestors: Element[] = [];
        for (
            let parent = element.parentElement;
            parent;
            parent = parent.parentElement
        ) {
            ancestors.unshift(parent);
        }
        paint('white');
        ancestors.forEach((parent) =>
            paint(getComputedStyle(parent).backgroundColor)
        );
        const behind = luminance();
        const style = getComputedStyle(element);
        paint(style.backgroundColor);
        const fill = luminance();
        paint(
            parseFloat(style.borderTopWidth) > 0
                ? style.borderTopColor
                : 'transparent'
        );
        return { border: ratio(luminance(), fill), fill: ratio(fill, behind) };
    });
}

/** Check the shared series UI under the Stalker host before testing watched state,
 * in Aurora, the only theme (the name stays for stalker.e2e.ts, kept by another
 * window's pending work; 3R-THEME-CLAIR-BOUCLES-E2E-F2). */
export async function expectSeriesSurfacesInBothThemes(
    page: Page,
    testInfo: TestInfo
): Promise<void> {
    // Shared episode surfaces must also resolve the Stalker host's theme.
    await page.setViewportSize({ width: 1600, height: 1100 });
    await expect(page.locator('.hero__content')).toHaveCSS('opacity', '1');
    const shell = page.locator('app-portal-detail-shell');
    // The old Aurora's bare star (no border, no fill): its glyph must
    // read on the hero in Aurora, 3:1 like a control's glyph.
    await expect
        .poll(() =>
            rasterTextContrast(
                shell
                    .locator('[data-testid="series-favorite-toggle"]')
                    .first()
                    .locator('mat-icon')
            )
        )
        .toBeGreaterThanOrEqual(3);
    // The modeled Stalker series carry neither stills (every episode
    // repeats the series poster) nor plots. C140 a (Hugo, 25 Nov 2026):
    // like the old app, each row keeps its 148 × 84 tile (the poster,
    // else « 04 ») and its 100px, and the grid toggle stays.
    const rows = shell.locator('app-episode-item');
    await expect(rows.first()).toBeVisible();
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    await expect(
        shell.locator('app-episode-item.episode-item--bare')
    ).toHaveCount(0);
    await expect(shell.locator('.episode-item__thumb')).toHaveCount(count);
    await expect(shell.locator('mat-button-toggle-group')).toHaveCount(1);
    // 84px tile + 8px above and below, plus the 1px row line.
    expect(Math.round((await rows.first().boundingBox())?.height ?? 0)).toBe(
        101
    );
    await shell.screenshot({
        path: testInfo.outputPath('stalker-series-rows-aurora.png'),
        animations: 'disabled',
    });
}

/** Opens the series "…" menu (if closed) and returns the row with that test id. */
export async function seriesMenuRow(page: Page, rowTestId: string) {
    const row = page.locator(`[data-test-id="${rowTestId}"]`);
    if (!(await row.isVisible().catch(() => false))) {
        await page.locator('[data-testid="series-more-menu"]').click();
    }
    await expect(row).toBeVisible({ timeout: 15_000 });
    return row;
}

/** « ✓ Saison vue », in the row under the seasons since H26 4-5 (it left
 * the « … »): its full action is its accessible name. */
export async function seasonWatchedButton(page: Page) {
    const button = page.locator(
        'app-season-container .season-actions [data-testid="toggle-season-watched"]'
    );
    await expect(button).toBeVisible({ timeout: 15_000 });
    return button;
}

/** Closes an open series menu without choosing a row. */
export async function closeSeriesMenu(page: Page): Promise<void> {
    // The panel, not the backdrop: a backdrop locator can match a second
    // overlay and then fail the strict check, leaving the menu open.
    const panel = page.locator('[data-test-id="vod-more-menu"]');
    if (await panel.isVisible().catch(() => false)) {
        await page.keyboard.press('Escape');
    }
    await expect(panel).toBeHidden({ timeout: 10_000 });
}
