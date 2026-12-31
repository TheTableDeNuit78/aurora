import type { Locator, Page } from '@playwright/test';
import { join } from 'path';
import { setSwitch } from './e2e-helpers';
import { expect, test } from './fixtures';

/** The rail link opens the summary (mock-up reglages.html, frame 1). */
async function openSettingsOverview(page: Page) {
    await page.locator('a[href$="/workspace/settings"]').click();
    // The bare settings URL redirects to the summary.
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await expect(page.locator('.settings-container')).toBeVisible();
    await expect(settingsBack(page)).toBeVisible();
}

/** Most checks start on General, the summary's first card. */
async function openSettings(page: Page) {
    await openSettingsOverview(page);
    await openSettingsSection(page, 'general');
}

/** Settings' Back is the workspace header's leading button. */
function settingsBack(page: Page) {
    return page.locator('[data-test-id="workspace-header-back"]');
}

/** Settings render one section page at a time — open it by its card on the
 * summary, or by its pill on a section page. */
async function openSettingsSection(page: Page, sectionId: string) {
    await page
        .locator(`[data-test-id="settings-section-${sectionId}"]`)
        .click();
    await page.waitForURL(new RegExp(`/workspace/settings/${sectionId}$`));
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('no box: the element is not rendered');
    return box;
}

async function saveSettings(page: Page) {
    const saveButton = page.locator('[data-test-id="save-settings"]');

    await saveButton.click();
    // A successful save marks the form pristine, which removes the whole
    // unsaved-changes bar together with the save button.
    await expect(saveButton).toBeHidden();
}

test.describe('Settings', () => {
    test.beforeEach(async ({ page }) => {
        // Playwright creates a fresh browser context per test, so extra
        // IndexedDB cleanup here only risks racing with app-managed DB handles.
        await page.goto('/');
    });

    // Mock-up reglages.html, ideas 2 and 3 (Hugo, 17 Nov 2026 at 13:22):
    // the settings open on a summary, a page shows every section as pills,
    // and no side panel remains.
    test('@settings @search @web Settings open on their summary and lead back, with nothing that left Aurora', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        // IPTVnator asked api.github.com for its latest release to say « new
        // version available »; Aurora has no updates (Hugo #434) and shows no
        // app version (17 Nov 2026 at 03:51), so settings ask GitHub nothing.
        const releaseRequests: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('api.github.com')) {
                releaseRequests.push(request.url());
            }
        });

        await openSettingsOverview(page);
        await expect(
            page.locator('app-workspace-settings-context-panel')
        ).toHaveCount(0);
        await expect(
            page.locator('[data-test-id="settings-page-header"]')
        ).toHaveText('Settings');
        // « 40 settings in 8 sections », then « · N changed » when the
        // profile differs from the defaults (the E2E one runs in English).
        await expect(
            page.locator('[data-test-id="settings-overview-summary"]')
        ).toContainText(/\d+ settings in \d+ sections/);
        const cards = page.locator('.settings-overview__card');
        await expect(cards.first()).toHaveAttribute(
            'data-test-id',
            'settings-section-general'
        );
        const cardCount = await cards.count();
        expect(cardCount).toBeGreaterThanOrEqual(6);
        await expect(page.locator('.settings-pills')).toHaveCount(0);

        // A page has a pill for each card of the summary.
        await openSettingsSection(page, 'general');
        const pills = page.locator('.settings-pills .settings-section-item');
        await expect(pills).toHaveCount(cardCount);
        const chosen = page.locator(
            '.settings-pills .settings-section-item.active'
        );
        await expect(chosen).toHaveAttribute('aria-current', 'page');
        await expect(chosen.locator('.nav-item-label')).toHaveText('General');
        await expect(
            page.locator('[data-test-id="settings-section-size-general"]')
        ).toHaveText(/^\d+$/);

        // Back from a page is the summary, then it leaves the settings.
        await settingsBack(page).click();
        await page.waitForURL(/\/workspace\/settings\/overview$/);
        await settingsBack(page).click();
        await page.waitForURL(/\/workspace\/dashboard$/);

        await test.step('the summary field searches at once, Escape clears it then leaves', async () => {
            await openSettingsOverview(page);
            const field = page.locator('[data-test-id="settings-page-search"]');
            // « le curseur déjà dedans »: typing searches straight away.
            await expect(field).toBeFocused();
            await page.keyboard.type('subtitles');
            await expect(page).toHaveURL(
                /\/workspace\/settings\/overview\?q=subtitles$/
            );
            await expect(
                page.locator('[data-test-id="settings-search-results"]')
            ).toBeVisible();
            await expect(page.locator('.settings-overview__card')).toHaveCount(
                0
            );

            await page.keyboard.press('Escape');
            await expect(field).toHaveValue('');
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(
                page.locator('.settings-overview__card')
            ).not.toHaveCount(0);

            await page.keyboard.press('Escape');
            await page.waitForURL(/\/workspace\/dashboard$/);
        });

        await test.step('Escape leaves settings like the header Back', async () => {
            await openSettings(page);

            // The rail link's tooltip is still up after the click that opened
            // settings, and a visible tooltip consumes Escape: move on and wait
            // for it to finish closing first.
            // A group title, inert: the section's own title is for screen readers
            // only (its pill names it, T20 R2) and the page title is a link back.
            await page
                .locator('#general .settings-section__header h3')
                .first()
                .click();
            await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
            // From a page, Escape is Back to the summary…
            await page.keyboard.press('Escape');
            await page.waitForURL(/\/workspace\/settings\/overview$/);

            // …and from the summary (its empty field holds the cursor) it leaves.
            await page.keyboard.press('Escape');
            await page.waitForURL(/\/workspace\/dashboard$/);
        });

        await test.step('the summary title leads back from a page', async () => {
            await openSettings(page);
            await page
                .locator('[data-test-id="settings-open-overview"]')
                .click();
            await page.waitForURL(/\/workspace\/settings\/overview$/);
            await expect(
                page.locator('.settings-overview__card')
            ).not.toHaveCount(0);
        });

        await test.step('no About, no app version, no parental lock', async () => {
            await openSettingsSection(page, 'general');
            // About left Aurora (Hugo, 17 Nov 2026 at 02:56), and the app version
            // with it (03:51: « La version de l'app, je m'en fous, tu supprimes »).
            await expect(
                page.locator('[data-test-id="settings-section-about"]')
            ).toHaveCount(0);
            await expect(page.locator('.settings-nav__footer')).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="settings-nav-version"]')
            ).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="settings-nav-update-badge"]')
            ).toHaveCount(0);
            // Hugo, 17 Nov 2026 at 03:19: the parental lock leaves Aurora entirely.
            await expect(
                page.locator('[data-test-id="settings-section-parental"]')
            ).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="header-parental-lock"]')
            ).toHaveCount(0);
            // Its old address opens General.
            await page.goto('/workspace/settings/about');
            await page.waitForURL(/\/workspace\/settings\/general$/);
            await expect(
                page.locator('[data-test-id="app-version"]')
            ).toHaveCount(0);
            await page.goto('/workspace/settings/parental');
            await page.waitForURL(/\/workspace\/settings\/general$/);
            await expect(
                page.locator('[data-test-id="select-language"]')
            ).toBeVisible();
            await expect(
                page.locator('[data-test-id="parental-lock-enabled"]')
            ).toHaveCount(0);
        });

        await test.step('deep links open one section page, unknown sections redirect', async () => {
            await page.goto('/workspace/settings/playback');

            // Only the routed section renders — the playback controls are
            // there, the general ones are not.
            await expect(
                page.locator(
                    '[data-test-id="web-player-shared-controls-setting"]'
                )
            ).toBeVisible();
            await expect(
                page.locator('[data-test-id="select-language"]')
            ).toHaveCount(0);

            // A stale or mistyped section URL is rewritten to the default page.
            await page.goto('/workspace/settings/nonsense');
            await page.waitForURL(/\/workspace\/settings\/general$/);
            await expect(
                page.locator('[data-test-id="select-language"]')
            ).toBeVisible();
        });

        expect(releaseRequests).toEqual([]);

        await test.step('settings opening the session lead to the dashboard', async () => {
            // The only entry of a new tab's history, as in Electron after a
            // deep link: browser Back has nowhere to go.
            const firstEntryPage = await page.context().newPage();
            await firstEntryPage.goto('/workspace/settings/general');
            // A cold start in a new tab passes the startup splash first.
            await expect(
                firstEntryPage.locator('.settings-container')
            ).toBeVisible({ timeout: 15_000 });

            // A page leads back to the summary, which then leaves.
            await settingsBack(firstEntryPage).click();
            await firstEntryPage.waitForURL(/\/workspace\/settings\/overview$/);
            await settingsBack(firstEntryPage).click();
            await firstEntryPage.waitForURL(/\/workspace\/dashboard$/);
            // The dashboard replaced the settings entry: no Back leads to it.
            await expect(settingsBack(firstEntryPage)).toHaveCount(0);
        });
    });

    test('@settings @epg @web What is saved counts on the summary and stays after a reload', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await openSettingsOverview(page);
        const summary = page.locator(
            '[data-test-id="settings-overview-summary"]'
        );
        await expect(summary).toContainText('settings in');
        // The E2E profile already differs from the defaults elsewhere.
        const before = Number(
            (await summary.textContent())?.match(/· (\d+) changed/)?.[1] ?? 0
        );
        const changed = page.locator(
            '[data-test-id="settings-section-changed-appearance"]'
        );
        await expect(changed).toHaveCount(0);

        await openSettingsSection(page, 'appearance');
        // The cover size, since Aurora is the only theme (C99 A).
        await page.locator('[data-test-id="cover-size-large"]').click();
        await saveSettings(page);
        await settingsBack(page).click();
        await page.waitForURL(/\/workspace\/settings\/overview$/);

        await expect(changed).toHaveText('1 changed');
        await expect(summary).toContainText(`· ${before + 1} changed`);

        await test.step('Ctrl+S saves the staged edits', async () => {
            await openSettingsSection(page, 'appearance');
            await page.locator('[data-test-id="cover-size-xsmall"]').click();
            // On Appearance the staged size is a trial (T20 R3): Ctrl+S keeps it.
            const trial = page.locator('[data-test-id="settings-trial"]');
            await expect(trial).toBeVisible();

            await page.keyboard.press('Control+s');

            await expect(trial).toBeHidden();
            await expect(
                page.locator('[data-test-id="settings-unsaved-bar"]')
            ).toBeHidden();
            await page.reload();
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(
                page.locator('[data-test-id="cover-size-xsmall"]')
            ).toHaveAttribute('aria-checked', 'true');
        });

        await test.step('« Save and leave » keeps the staged edit', async () => {
            // The cover size, since Aurora is the only theme (C99 A).
            await page.locator('[data-test-id="cover-size-large"]').click();

            await page
                .locator('app-workspace-shell-rail')
                .getByRole('link', { name: 'Aurora', exact: true })
                .click();
            await page
                .getByRole('dialog')
                .locator('[data-test-id="unsaved-dialog-save"]')
                .click();
            await page.waitForURL(/\/workspace\/dashboard$/);

            await page.reload();
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(
                page.locator('[data-test-id="cover-size-large"]')
            ).toHaveAttribute('aria-checked', 'true');
        });

        await test.step('the guide settings, without XMLTV sources, and the switch of the shared player controls', async () => {
            await openSettingsSection(page, 'epg');

            const offset = page.locator('[data-test-id="epg-offset-minutes"]');
            await expect(offset).toBeVisible();
            await expect(
                page.locator('[data-test-id="select-epg-view-mode"]')
            ).toBeVisible();
            // XMLTV needs the desktop app (or server EPG later).
            await expect(
                page.locator('[data-setting-id="epg-sources"]')
            ).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="toggle-prefer-uploaded-epg"]')
            ).toHaveCount(0);
            await expect(
                page.locator('[data-setting-id="epg-clear-data"]')
            ).toHaveCount(0);

            // Staged and saved like every other setting, per browser.
            await offset.fill('60');
            await saveSettings(page);

            await openSettingsSection(page, 'playback');

            const setting = page.locator(
                '[data-test-id="web-player-shared-controls-setting"]'
            );
            const checkbox = setting.getByRole('switch');

            await expect(setting).toBeVisible();
            // Shared controls default ON; the switch is the opt-out.
            await expect(checkbox).toBeChecked();
            await setSwitch(checkbox, false);
            await saveSettings(page);
            await page.reload();
            await openSettings(page);
            await openSettingsSection(page, 'playback');

            await expect(checkbox).not.toBeChecked();
            await openSettingsSection(page, 'epg');
            await expect(
                page.locator('[data-test-id="epg-offset-minutes"]')
            ).toHaveValue('60', { timeout: 20_000 });
        });

        await test.step('a save that switches to French confirms in French, and keeps it', async () => {
            // Choice C81 A (Hugo, 19 Nov 2026): the save that switched the app to
            // French confirmed in English, the language it was leaving. IPTVnator's
            // « Change app language » (the choice kept after a reload) is its end:
            // the same steps, one test (3O-CHASSE-QUASI-DOUBLONS-F1).
            await openSettings(page);
            const languageSelect = page.locator(
                '[data-test-id="select-language"]'
            );
            await expect(languageSelect).toContainText('English');
            await languageSelect.click();
            await page.locator('mat-option[data-test-id="fr"]').click();

            await saveSettings(page);

            const confirmation = page
                .locator('.settings-snackbar .mat-mdc-snack-bar-label')
                .last();
            await expect(confirmation).toHaveText(
                'La configuration a été enregistrée avec succès.'
            );
            await expect(languageSelect).toContainText('Français');

            await page.reload();
            await openSettings(page);
            await expect(languageSelect).toContainText('Français');
        });
    });

    // Mock-up reglages.html, frame 2 (idea 3): a page shows each setting as a
    // card of its own, two by two, a card of switches only three by three,
    // and its own title stays for screen readers (its pill names it).
    test('@settings @web A page shows its settings as cards, with no player choice', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const columns = (selector: string) =>
            page
                .locator(selector)
                .first()
                .evaluate(
                    (el) =>
                        getComputedStyle(el).gridTemplateColumns.split(' ')
                            .length
                );
        await page.setViewportSize({ width: 1280, height: 800 });
        await openSettingsOverview(page);
        await openSettingsSection(page, 'dashboard');

        const title = page.locator('#dashboard > .settings-group__header');
        await expect(title.locator('h2')).toBeAttached();
        expect((await title.boundingBox())?.width).toBeLessThanOrEqual(1);
        await expect(page.locator('#dashboard h3').first()).toBeVisible();

        const switches = '#dashboard .settings-card--switches';
        expect(await columns(switches)).toBe(3);
        expect(
            await page
                .locator(`${switches} > .setting-item`)
                .first()
                .evaluate((el) => {
                    const style = getComputedStyle(el);
                    return [
                        style.borderTopLeftRadius,
                        style.paddingTop,
                        style.paddingLeft,
                    ];
                })
        ).toEqual(['16px', '18px', '20px']);
        // A row of switches stays stretched, as in the mock-up (line 216):
        // its cards share their row's height.
        expect(
            await page
                .locator(switches)
                .first()
                .evaluate((el) => getComputedStyle(el).alignItems)
        ).toBe('stretch');
        // A longer sentence in the first card: its row grows, and the
        // stretched cards beside it grow with it (their content stays short).
        const [heights, contents] = await page
            .locator(`${switches} > .setting-item`)
            .evaluateAll((cards) => {
                const extra = document.createElement('span');
                extra.textContent = ' longer'.repeat(40);
                cards[0]?.querySelector('.setting-item__meta p')?.append(extra);
                const three = cards.slice(0, 3);
                const sizes = [
                    three.map((card) => card.getBoundingClientRect().height),
                    three.map(
                        (card) =>
                            card
                                .querySelector('.setting-item__meta')
                                ?.getBoundingClientRect().height ?? 0
                    ),
                ];
                extra.remove();
                return sizes;
            });
        expect(heights).toHaveLength(3);
        // The case is not empty: the first card's content really is taller.
        expect(contents[0]).toBeGreaterThan(contents[1] + 10);
        expect(heights[1]).toBeCloseTo(heights[0], 0);
        expect(heights[2]).toBeCloseTo(heights[0], 0);
        // Each page beside frame 2 of the mock-up, for the eye.
        const shot = (name: string) =>
            page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath(`cartes-${name}.png`),
            });
        await shot('dashboard');

        // Metadata's first card mixes switches and fields: two by two.
        await openSettingsSection(page, 'tmdb');
        expect(await columns('#tmdb .settings-card')).toBe(2);
        // Its cards keep their own height (Hugo, 6 Dec 2026 at 23:05).
        expect(
            await page
                .locator('#tmdb .settings-card')
                .first()
                .evaluate((el) => getComputedStyle(el).alignItems)
        ).toBe('start');
        // Its switch card keeps its own height beside a taller card (a switch
        // beside a key field stood about 125 to 230px tall): the card beside
        // it gets a longer sentence, the switch card does not follow. The key
        // field comes once TMDB is on.
        const tmdb = page.locator('[data-test-id="tmdb-enabled"] button');
        await tmdb.click();
        await expect(
            page.locator('#tmdb [data-setting-id="tmdb-api-key"]')
        ).toBeVisible();
        const { sizes, tops } = await page
            .locator('#tmdb .settings-card')
            .first()
            .evaluate((grid) => {
                const cards = Array.from(
                    grid.querySelectorAll(':scope > .setting-item')
                ).slice(0, 2);
                const extra = document.createElement('span');
                extra.textContent = ' longer'.repeat(40);
                cards[1]?.querySelector('.setting-item__meta p')?.append(extra);
                const boxes = cards.map((card) => card.getBoundingClientRect());
                extra.remove();
                return {
                    sizes: boxes.map((box) => box.height),
                    tops: boxes.map((box) => box.top),
                };
            });
        const [toggle, beside] = sizes;
        expect(toggle).toBeGreaterThan(0);
        // Side by side, in one row: in two rows, a stretched grid stays green.
        expect(tops).toHaveLength(2);
        expect(tops[1]).toBeCloseTo(tops[0], 0);
        expect(toggle).toBeLessThan(beside - 10);
        await shot('tmdb');
        await tmdb.click();

        // A setting alone in its group takes the whole width.
        await openSettingsSection(page, 'general');
        const alone = await page
            .locator('#general .settings-card > .setting-item')
            .first()
            .evaluate((el) => [
                el.getBoundingClientRect().width,
                (el.parentElement as HTMLElement).getBoundingClientRect().width,
            ]);
        expect(alone[0]).toBeCloseTo(alone[1], 0);
        await shot('general');
        await openSettingsSection(page, 'playback');
        // C316 b, C318 c, 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at
        // 14:18: « garde HTML5 seul, par défaut, et supprime les autres »):
        // the choice left Settings; the HTML5 shared controls lead the card.
        await expect(
            page.locator('[data-test-id="web-player-shared-controls-setting"]')
        ).toBeVisible();
        await expect(
            page.locator('[data-test-id="select-video-player"]')
        ).toHaveCount(0);
        await expect(
            page.locator('[data-setting-id="video-player"]')
        ).toHaveCount(0);
        await shot('playback');
        // Idea 16: the subtitles that come by themselves, each its switch.
        await expect(
            page.locator('#playback [data-setting-id^="subtitles-"]')
        ).toHaveCount(2);

        // A phone takes one card a row.
        await openSettingsSection(page, 'dashboard');
        await page.setViewportSize({ width: 560, height: 900 });
        await expect.poll(() => columns(switches)).toBe(1);
    });

    // Frame 2 of the mock-up: the cover size a slider of four notches, its
    // knob on the chosen one. The theme screens left with the theme row:
    // Aurora is the only theme (C99 A, Hugo, 20 Nov 2026 at 20:49).
    test('@settings @web Appearance has its cover-size slider, and a look staged there is a trial until kept', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1280, height: 800 });
        await openSettingsOverview(page);
        await openSettingsSection(page, 'appearance');

        const section = page.locator('#appearance');
        // No section title: the rows' own titles are the page's h3 (axe's
        // heading-order), looking as the other pages' row titles.
        await expect(section.locator('.settings-section__header')).toHaveCount(
            0
        );
        const titles = section.locator('.setting-item__meta h3');
        // The cover size, the titles under the covers, the order of the top
        // bar's screens (4-20).
        await expect(titles).toHaveCount(3);
        await expect(titles.first()).toHaveCSS('font-size', '15px');
        await expect(titles.first()).toHaveCSS('font-weight', '600');
        await expect(section.locator('.theme-palette__preview')).toHaveCount(0);
        await expect(section.locator('[data-setting-id="theme"]')).toHaveCount(
            0
        );

        // The knob follows the chosen notch.
        const slider = page.locator('[data-test-id="select-cover-size"]');
        const knobOnNotch = async (value: string) => {
            const knob = await slider
                .locator('.cover-size-slider__knob')
                .boundingBox();
            const notch = await slider
                .locator(`[data-test-id="cover-size-${value}"]`)
                .boundingBox();
            return Math.abs(
                (knob?.x ?? 0) +
                    (knob?.width ?? 0) / 2 -
                    ((notch?.x ?? 0) + (notch?.width ?? 0) / 2)
            );
        };
        await slider.locator('[data-test-id="cover-size-large"]').click();
        await expect(
            slider.locator('[data-test-id="cover-size-large"]')
        ).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => knobOnNotch('large')).toBeLessThan(2);
        await slider.locator('[data-test-id="cover-size-xsmall"]').click();
        await expect.poll(() => knobOnNotch('xsmall')).toBeLessThan(2);
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('apparence-1280.png'),
        });
        await page.locator('[data-test-id="discard-settings"]').click();

        await test.step('a row that differs from its default says changed', async () => {
            // Mock-up reglages.html, `.change`: a row whose value is not its default,
            // saved or not, says so after its title; back to the default, it does not.
            const section = page.locator('#appearance');
            const row = section.locator('[data-setting-id="cover-size"]');
            const title = row.locator('.setting-item__meta h3');
            const chips = section.locator('.setting-change');
            await expect(title).toHaveText('Cover size');
            await expect(chips).toHaveCount(0);

            await row.locator('[data-test-id="cover-size-large"]').click();
            const chip = title.locator('.setting-change');
            await expect(chip).toHaveText('changed');
            await expect(chips).toHaveCount(1);
            // Read after the title, with a space between them.
            await expect(title).toHaveText('Cover size changed');
            await expect(chip).toHaveCSS('font-size', '11px');
            await expect(chip).toHaveCSS('font-weight', '600');
            await expect(chip).toHaveCSS(
                'background-color',
                'rgba(149, 123, 255, 0.18)'
            );
            await expect(chip).toHaveCSS('color', 'rgb(201, 188, 255)');
            await expect(chip).toHaveCSS('border-radius', '999px');
            // On the title's line, 8 px after its text.
            const chipBox = await chip.boundingBox();
            const titleBox = await title.boundingBox();
            expect((chipBox?.y ?? 0) + (chipBox?.height ?? 0) / 2).toBeCloseTo(
                (titleBox?.y ?? -1) + (titleBox?.height ?? 0) / 2,
                0
            );
            const textEnd = await title.evaluate((heading) => {
                const range = document.createRange();
                range.selectNodeContents(heading.firstChild as Node);
                return range.getBoundingClientRect().right;
            });
            expect((chipBox?.x ?? 0) - textEnd).toBeCloseTo(8, 0);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('change-1280.png'),
            });

            // Back to the default: the chip leaves.
            await row.locator('[data-test-id="cover-size-medium"]').click();
            await expect(chips).toHaveCount(0);
            await expect(title).toHaveText('Cover size');

            // A switch named by its row's title says it too.
            await openSettingsSection(page, 'dashboard');
            const hero = page.locator('[data-setting-id="dashboard-hero"]');
            const heroSwitch = hero.getByRole('switch');
            const heroChip = hero.locator('h4 .setting-change');
            const heroName = (
                await hero
                    .locator('h4')
                    .evaluate(
                        (heading) => heading.firstChild?.textContent ?? ''
                    )
            ).trim();
            // The E2E profile may already differ here: one click either way.
            const wasChanged = (await heroChip.count()) > 0;
            await heroSwitch.click();
            await expect(heroChip).toHaveCount(wasChanged ? 0 : 1);
            if (!wasChanged) {
                await heroSwitch.click();
                await expect(heroChip).toHaveCount(0);
            }
            await expect(heroSwitch).toHaveAccessibleName(heroName);
            await heroSwitch.click();
            await expect(heroChip).toHaveText('changed');
            await expect(heroSwitch).toHaveAccessibleName(
                `${heroName} changed`
            );
            // Staged on Dashboard: given back by the bar.
            await page.locator('[data-test-id="discard-settings"]').click();
        });

        await test.step('the unsaved bar survives section switches, and discard reverts', async () => {
            await openSettingsSection(page, 'appearance');

            const unsavedBar = page.locator(
                '[data-test-id="settings-unsaved-bar"]'
            );
            await expect(unsavedBar).toBeHidden();

            // The cover size, since Aurora is the only theme (C99 A).
            await page.locator('[data-test-id="cover-size-large"]').click();
            // On Appearance, a staged look is a trial: its panel stands in for
            // the bar (T20 R3); the sidebar marks the page.
            await expect(
                page.locator('[data-test-id="settings-trial"]')
            ).toBeVisible();
            await expect(unsavedBar).toBeHidden();
            await expect(
                page.locator(
                    '[data-test-id="settings-section-dirty-appearance"]'
                )
            ).toBeVisible();

            // The staged edit belongs to the page, not the section — another
            // section page shows the bar, which counts the pending change.
            await openSettingsSection(page, 'playback');
            await expect(unsavedBar).toBeVisible();
            await expect(
                unsavedBar.locator('[data-test-id="settings-unsaved-message"]')
            ).toHaveText('1 unsaved change');
            await expect(
                page.locator(
                    '[data-test-id="settings-section-dirty-appearance"]'
                )
            ).toBeVisible();
            await expect(
                page.locator('[data-test-id="settings-section-dirty-playback"]')
            ).toHaveCount(0);

            await page.locator('[data-test-id="discard-settings"]').click();
            await expect(unsavedBar).toBeHidden();
            await expect(
                page.locator(
                    '[data-test-id="settings-section-dirty-appearance"]'
                )
            ).toHaveCount(0);

            await openSettingsSection(page, 'appearance');
            // Back to the saved size, Medium.
            await expect(
                page.locator('[data-test-id="cover-size-medium"]')
            ).toHaveAttribute('aria-checked', 'true');
        });

        await test.step('leaving with unsaved edits asks first', async () => {
            // The cover size, since Aurora is the only theme (C99 A).
            await page.locator('[data-test-id="cover-size-large"]').click();

            // Trying to leave the settings area surfaces the dialog. Left by the
            // « Aurora » link: with no account the tabs are greyed, not links
            // (3B-BIENVENUE-MAQUETTE).
            await page
                .locator('app-workspace-shell-rail')
                .getByRole('link', { name: 'Aurora', exact: true })
                .click();
            const dialog = page.getByRole('dialog');
            await expect(dialog).toBeVisible();

            // Keep editing: navigation is cancelled, the edit survives.
            await dialog
                .locator('[data-test-id="unsaved-dialog-stay"]')
                .click();
            await expect(dialog).toBeHidden();
            await expect(page).toHaveURL(/\/workspace\/settings\/appearance$/);
            // On Appearance the staged size is a trial (T20 R3).
            await expect(
                page.locator('[data-test-id="settings-trial"]')
            ).toBeVisible();

            // Leave without saving: the staged edit is discarded.
            await page
                .locator('app-workspace-shell-rail')
                .getByRole('link', { name: 'Aurora', exact: true })
                .click();
            await page
                .getByRole('dialog')
                .locator('[data-test-id="unsaved-dialog-discard"]')
                .click();
            await page.waitForURL(/\/workspace\/dashboard$/);

            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            // The discarded edit left the saved size, Medium.
            await expect(
                page.locator('[data-test-id="cover-size-medium"]')
            ).toHaveAttribute('aria-checked', 'true');
        });

        await test.step('the staged look beside the cards, given back then kept', async () => {
            // T20 R3 (mock-up reglages.html, frame 3, idea 1): a look staged on
            // Appearance is a trial — the cards in one column, at their right the
            // Home page drawn with it, then « Trial: X » with Keep (Save) and
            // Back to Y (Discard). Staged elsewhere, the save bar stays.
            const trial = page.locator('[data-test-id="settings-trial"]');
            const bar = page.locator('[data-test-id="settings-unsaved-bar"]');
            const title = trial.locator(
                '[data-test-id="settings-trial-title"]'
            );
            const note = trial.locator('[data-test-id="settings-trial-note"]');
            const keep = trial.locator('[data-test-id="save-settings"]');
            const back = trial.locator('[data-test-id="discard-settings"]');
            const preview = trial.locator(
                '[data-test-id="settings-trial-preview"]'
            );
            const covers = preview.locator('.settings-trial__cover');
            const titles = page
                .locator('[data-test-id="cover-titles-toggle"]')
                .getByRole('switch');
            const css = (locator: Locator, properties: string[]) =>
                locator.evaluate((element, names) => {
                    const style = getComputedStyle(element);
                    return names.map((name) => style.getPropertyValue(name));
                }, properties);
            await expect(trial).toHaveCount(0);

            // A cover size in trial (the theme stays Aurora: the mock-up's
            // colours).
            await page.locator('[data-test-id="cover-size-large"]').click();
            await expect(trial).toBeVisible();
            await expect(bar).toHaveCount(0);
            await expect(title).toHaveText('Trial: Large');
            await expect(note).toHaveText(
                'The app takes it when you keep the trial.'
            );
            await expect(keep).toHaveText('Keep');
            await expect(back).toHaveText('Back to Medium');
            await expect(covers).toHaveCount(5);

            // The cards in one column, the trial 424 px wide, 24 px to their right.
            const box = async (locator: Locator) => {
                const found = await locator.boundingBox();
                expect(found).not.toBeNull();
                return found as NonNullable<typeof found>;
            };
            // The cover size, then the titles (no theme row: Aurora alone, C99 A).
            const coverCard = await box(
                page.locator('[data-setting-id="cover-size"]')
            );
            const titlesCard = await box(
                page.locator('[data-setting-id="cover-titles"]')
            );
            const panel = await box(trial);
            expect(Math.abs(coverCard.x - titlesCard.x)).toBeLessThan(1);
            expect(titlesCard.y).toBeGreaterThanOrEqual(
                coverCard.y + coverCard.height
            );
            expect(Math.round(panel.width)).toBe(424);
            expect(Math.round(panel.x - (coverCard.x + coverCard.width))).toBe(
                24
            );
            expect(Math.round((await box(preview)).height)).toBe(300);

            // The mock-up's `.panneau`, `.pilule` and `.pilule.sombre`.
            expect(
                await css(trial.locator('.settings-trial__box'), [
                    'background-color',
                    'border-top-left-radius',
                ])
            ).toEqual(['rgb(19, 19, 24)', '16px']);
            expect(
                await css(keep, [
                    'background-color',
                    'color',
                    'font-size',
                    'font-weight',
                    'border-top-left-radius',
                ])
            ).toEqual([
                'rgb(244, 244, 246)',
                'rgb(14, 14, 18)',
                '15px',
                '600',
                '999px',
            ]);
            expect(
                await css(back, [
                    'background-color',
                    'color',
                    'border-top-color',
                ])
            ).toEqual([
                'rgb(26, 26, 34)',
                'rgb(238, 238, 242)',
                'rgb(58, 58, 71)',
            ]);
            expect(await css(note, ['color', 'font-size'])).toEqual([
                'rgb(148, 148, 164)',
                '13px',
            ]);
            await page.screenshot({
                path: test.info().outputPath('essai-1280.png'),
            });

            // Back to Medium: no trial, the medium notch chosen again.
            await back.click();
            await expect(trial).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="cover-size-medium"]')
            ).toHaveAttribute('aria-checked', 'true');

            // Two things in trial: the titles, then the size; Back names none of
            // them. Keep saves both. (A theme in trial is gone with the theme
            // row: Aurora alone, C99 A.)
            await titles.click();
            await expect(title).toHaveText('Trial: titles hidden');
            await expect(note).toHaveText(
                'The app takes it when you keep the trial.'
            );
            await expect(back).toHaveText('Back to titles shown');
            await expect(covers).toHaveCount(6);
            await page.locator('[data-test-id="cover-size-large"]').click();
            await expect(title).toHaveText('Trial: Large · titles hidden');
            await expect(back).toHaveText('Back');
            await keep.click();
            await expect(trial).toHaveCount(0);
            await expect(bar).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="cover-size-large"]')
            ).toHaveAttribute('aria-checked', 'true');
            await expect(titles).not.toBeChecked();
            await expect(page.locator('body')).toHaveAttribute(
                'data-app-theme',
                'aurora'
            );

            // Staged on another page, the save bar stays, even on Appearance.
            await openSettingsSection(page, 'general');
            await page
                .locator('[data-test-id="strip-country-prefix-toggle"]')
                .getByRole('switch')
                .click();
            await openSettingsSection(page, 'appearance');
            await expect(bar).toBeVisible();
            await expect(trial).toHaveCount(0);
        });
    });

    // C99 A (Hugo, 20 Nov 2026 at 20:49): Aurora is the app's only theme.
    // IPTVnator's « Change app theme » became a check that left with the hunt
    // for duplicate tests (3O-CHASSE-QUASI-DOUBLONS-F1, Hugo #189, 21 Dec
    // 2026): theme-presets.e2e.ts proves it — no theme row nor picker, Aurora
    // in light and dark, and Aurora again after a save and a reload.

    test('@settings @search @web Settings are searched from anywhere, by the page field, and read as a section page', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await test.step('the bar’s ⚙ and the page’s field, from Home', async () => {
            // From another page: the bar's ⚙, then the page's own field — the
            // command palette, its other door, left the app
            // (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
            const gear = page.locator('a[href$="/workspace/settings"]');
            await expect(gear).toBeVisible();
            await expect(page).not.toHaveURL(/\/workspace\/settings/);
            await gear.click();

            // C181 a: « Ambient background fill » left the page, so its neighbour
            // in the same card is looked for instead.
            const search = page.locator(
                '[data-test-id="settings-page-search"]'
            );
            await search.fill('unified controls');
            await page
                .locator(
                    '[data-test-id="settings-search-result-web-player-shared-controls"]'
                )
                .click();

            await expect(page).toHaveURL(/\/workspace\/settings\/playback$/);
            await expect(
                page.locator('[data-setting-id="web-player-shared-controls"]')
            ).toBeFocused();
        });

        // Defect #20 (seen by window 5 on 20 Nov 2026 at 22:32): typing in the
        // page's field also opened the bar's, with the same text, and pushed two
        // tabs out of the bar. On Settings the page owns the search (mock-up
        // reglages.html: no magnifier in the bar).
        await openSettings(page);
        // The fresh browser context has no playlists; settings search must
        // still be offered.
        const search = page.locator('[data-test-id="settings-page-search"]');
        await expect(search).toBeEnabled();
        const barField = page.locator(
            'app-workspace-shell-header input[type="search"]'
        );
        await expect(barField).toHaveCount(0);
        const barTabs = page.locator('nav.rail-scroller').getByRole('link');
        const tabsBefore = await barTabs.count();

        // "subtitles" is a keyword of the "Show subtitles" row, which lives
        // on the Playback page: the result leads there from General.
        await search.fill('subtitles');
        await expect(page).toHaveURL(
            /\/workspace\/settings\/general\?q=subtitles$/
        );
        await expect(
            page.locator('[data-test-id="settings-search-results"]')
        ).toBeVisible();
        // Searching opens no second field, and the bar keeps its tabs.
        await expect(barField).toHaveCount(0);
        await expect(barTabs).toHaveCount(tabsBefore);
        await expect(page.locator('app-settings-general-section')).toHaveCount(
            0
        );
        // « Show subtitles », the preferred subtitle language (idea 36) and
        // the two that come by themselves (idea 16).
        await expect(
            page.locator('[data-test-id="settings-section-matches-playback"]')
        ).toHaveText('4');
        await expect(
            page.locator(
                '[data-test-id="settings-search-result-preferred-subtitle-language"]'
            )
        ).toBeVisible();
        await expect(
            page.locator('[data-test-id="settings-section-matches-general"]')
        ).toHaveText('0');

        await page
            .locator('[data-test-id="settings-search-result-show-captions"]')
            .click();

        await expect(page).toHaveURL(/\/workspace\/settings\/playback$/);
        await expect(search).toHaveValue('');
        const row = page.locator('[data-setting-id="show-captions"]');
        await expect(row).toBeFocused();
        await expect(row).toHaveClass(/setting-item--revealed/);
        await expect(row).not.toHaveClass(/setting-item--revealed/, {
            timeout: 5000,
        });

        await test.step('Enter opens the best match', async () => {
            await openSettings(page);
            // The page's own field, which took over the bar's Enter (defect #20).
            const search = page.locator(
                '[data-test-id="settings-page-search"]'
            );

            await search.fill('format of channels');
            await search.press('Enter');

            await expect(page).toHaveURL(/\/workspace\/settings\/playback$/);
            await expect(
                page.locator('[data-setting-id="channel-picture-format"]')
            ).toBeFocused();
            await expect(search).toHaveValue('');
        });

        await test.step('the results read as a section page, grouped by section', async () => {
            // 3R-ECRAN-REGLAGES-RECHERCHE-RESULTATS-F1 (Hugo #1133, 19 Dec 2026 at
            // 01:12: « Poir tout les écrans que IPTVnator a soit fait les supprimer,
            // ou e les refaire ect »): the results are drawn as a section page —
            // each section's title as a row title, its matches as the page's cards
            // (reglages.html, frame 2), two by two — no longer IPTVnator's one panel
            // of lines with a section chip on each.
            await page.setViewportSize({ width: 1280, height: 800 });
            await openSettingsOverview(page);
            const search = page.locator(
                '[data-test-id="settings-page-search"]'
            );
            // « poster » is a keyword of both Appearance rows and of TMDB's.
            await search.fill('poster');

            const groups = page.locator(
                '[data-test-id^="settings-search-group-"]'
            );
            await expect(groups.first()).toHaveAttribute(
                'data-test-id',
                'settings-search-group-appearance'
            );
            const title = groups
                .first()
                .locator('.settings-section__header h3');
            await expect(title).toHaveText('Appearance');
            await expect(title).toHaveCSS('font-size', '18px');
            await expect(title).toHaveCSS('font-weight', '600');
            // The best match, which Enter opens, is the first card.
            await expect(
                page.locator('.settings-search-result').first()
            ).toHaveAttribute(
                'data-test-id',
                'settings-search-result-cover-size'
            );

            // A page's card: its corners, its padding, its title.
            const card = page.locator(
                '[data-test-id="settings-search-result-cover-size"]'
            );
            await expect(card).toHaveCSS('border-top-left-radius', '16px');
            await expect(card).toHaveCSS('padding-top', '18px');
            await expect(card).toHaveCSS('padding-left', '20px');
            const label = card.locator('.settings-search-result__label');
            await expect(label).toHaveCSS('font-size', '15px');
            await expect(label).toHaveCSS('font-weight', '600');
            await expect(
                page.locator('.settings-search-result__section')
            ).toHaveCount(0);

            // Two by two: the two Appearance matches share a row.
            const beside = page.locator(
                '[data-test-id="settings-search-result-cover-titles"]'
            );
            await expect
                .poll(async () => {
                    const [left, right] = [
                        await boxOf(card),
                        await boxOf(beside),
                    ];
                    return (
                        Math.abs(right.y - left.y) < 1 &&
                        right.x > left.x + left.width
                    );
                })
                .toBe(true);
            // Alone in its section, a match takes the whole width.
            const tmdb = page.locator(
                '[data-test-id="settings-search-group-tmdb"]'
            );
            await expect(tmdb.locator('.settings-search-result')).toHaveCount(
                1
            );
            await expect
                .poll(async () => {
                    const [alone, row] = [
                        await boxOf(tmdb.locator('.settings-search-result')),
                        await boxOf(
                            tmdb.locator('.settings-search-results__cards')
                        ),
                    ];
                    return Math.abs(alone.width - row.width) < 1;
                })
                .toBe(true);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('recherche-cartes.png'),
            });
        });
    });

    test.afterEach(async ({ page }, testInfo) => {
        await page.screenshot({
            path: join(
                process.cwd(),
                'dist/.playwright/apps/web-e2e/screenshots/settings',
                `${testInfo.title}.png`
            ),
        });
    });
});
