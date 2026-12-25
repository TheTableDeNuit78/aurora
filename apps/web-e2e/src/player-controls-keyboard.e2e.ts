import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { pictureForCase } from './case-picture.helpers';
import { pressTab } from './e2e-helpers';
import { expect, test } from './fixtures';
import {
    importPlaylist,
    selectPlayer,
    serveClip,
    startClip,
} from './player-settings-panel.fixture';

/**
 * Keyboard and assistive-technology access to the shared controls in
 * Aurora: every dock control and every settings choice shows a focus
 * ring in the overlay's own colour, each settings radio group is one Tab
 * stop with arrow-key navigation, the open panel passes axe, its headings
 * stay readable over bright frames, and long German and Russian headings
 * wrap inside the compact sheet. The HTML5 player is used: since C318 c
 * removed ArtPlayer, it offers the fullest panel (subtitle file, size and
 * colour, speed).
 *
 * The shared controls' settings panel: on a wide player the speed chip opens
 * the panel beside the video and a choice applies in place; on a compact
 * player the tune button opens a bottom sheet that a tap on the video
 * dismisses. Runs against the built-in HTML5 player and a local clip so no
 * remote media is involved.
 *
 * The right-click menu of the picture (idea 34) offers the same choices, at
 * the pointer, in full screen too.
 */

test.use({ serviceWorkers: 'block' });

/** `--pc-text`, the overlay's text colour, as computed styles report it. */
const RING_COLOR = 'rgb(238, 238, 242)';
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

interface FocusStop {
    label: string;
    role: string | null;
    group: string | null;
    checked: string | null;
    iconButton: boolean;
    outline: string;
    outlineColor: string;
}

/** Describes the focused element and the ring it draws. */
function focusStop(page: Page): Promise<FocusStop | null> {
    return page.evaluate(() => {
        const element = document.activeElement;
        if (!(element instanceof HTMLElement)) return null;
        const style = getComputedStyle(element);
        const group = element.closest('[role="radiogroup"]');
        return {
            label:
                element.getAttribute('aria-label') ??
                element.textContent?.trim() ??
                '',
            role: element.getAttribute('role'),
            group: group?.getAttribute('aria-labelledby') ?? null,
            checked: element.getAttribute('aria-checked'),
            iconButton: element.matches('button[mat-icon-button]'),
            outline: `${style.outlineStyle} ${style.outlineWidth}`,
            outlineColor: style.outlineColor,
        };
    });
}

function focusIsInside(page: Page, selector: string): Promise<boolean> {
    return page.evaluate(
        (within) => !!document.activeElement?.closest(within),
        selector
    );
}

/**
 * Presses Tab (or Shift+Tab) until focus lies inside `target`, or leaves
 * `within` when that is given, and returns every stop on the way — the
 * last one included.
 */
async function tabUntil(
    page: Page,
    browserName: string,
    options: {
        target?: string;
        within?: string;
        direction?: 'forward' | 'backward';
        max?: number;
    }
): Promise<FocusStop[]> {
    const stops: FocusStop[] = [];
    for (let step = 0; step < (options.max ?? 20); step++) {
        await pressTab(page, browserName, options.direction);
        if (options.within && !(await focusIsInside(page, options.within))) {
            return stops;
        }
        const stop = await focusStop(page);
        if (stop) stops.push(stop);
        if (options.target && (await focusIsInside(page, options.target))) {
            return stops;
        }
    }
    return stops;
}

async function expectNoAxeViolations(panel: Locator) {
    await panel.page().evaluate(AXE_SOURCE);
    const violations = await panel.evaluate(async (element) => {
        const axe = (window as unknown as { axe: typeof import('axe-core') })
            .axe;
        const results = await axe.run(element, { resultTypes: ['violations'] });
        return results.violations.map((violation) => ({
            id: violation.id,
            nodes: violation.nodes.map((node) => node.target.join(' ')),
        }));
    });
    expect(violations).toEqual([]);
}

/**
 * Heading contrast on the panel glass composited over a mid-grey and a white
 * frame — the video behind the panel can be anything.
 */
function headingContrast(panel: Locator) {
    return panel.evaluate((host) => {
        type Color = [number, number, number, number];
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
        const parse = (css: string): Color => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = css;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b, a / 255];
        };
        // `front` over an opaque `back`: the result is opaque too.
        const over = (front: Color, back: Color): Color => [
            front[0] * front[3] + back[0] * (1 - front[3]),
            front[1] * front[3] + back[1] * (1 - front[3]),
            front[2] * front[3] + back[2] * (1 - front[3]),
            1,
        ];
        const luminance = (color: Color) => {
            const [r, g, b] = color.slice(0, 3).map((value) => {
                const s = value / 255;
                return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return r * 0.2126 + g * 0.7152 + b * 0.0722;
        };
        const ratio = (a: Color, b: Color) => {
            const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
            return (hi + 0.05) / (lo + 0.05);
        };
        const glass = parse(getComputedStyle(host).backgroundColor);
        return Array.from(host.querySelectorAll('h3, h4'), (heading) => {
            const text = parse(getComputedStyle(heading).color);
            const on = (frame: Color) => {
                const surface = over(glass, frame);
                return ratio(over(text, surface), surface);
            };
            return {
                heading: heading.textContent?.trim(),
                midGrey: on([128, 128, 128, 1]),
                white: on([255, 255, 255, 1]),
            };
        });
    });
}

test('@web @playback the settings of the player: from the speed chip, from the keyboard, as a sheet on a compact player, then in French', async ({
    page,
    browserName,
}) => {
    test.setTimeout(180_000);
    // Chips and the side panel need a player of at least 960px.
    await page.setViewportSize({ width: 1600, height: 1000 });
    await serveClip(page);
    await selectPlayer(page);
    const playlistUrl = await importPlaylist(page);
    const { view, video, controls } = await startClip(page);

    await test.step('the panel opens from the speed chip and applies in place', async () => {
        const speedChip = controls.locator(
            '[data-test-id="player-controls-speed-chip"]'
        );
        await expect(speedChip).toContainText('1×');
        await expect(
            controls.locator('[data-test-id="player-controls-settings-panel"]')
        ).toHaveCount(0);

        await speedChip.click();
        const panel = controls.getByRole('dialog', { name: 'Settings' });
        await expect(panel).toBeVisible();
        await expect(panel).not.toHaveClass(/player-controls__settings--sheet/);
        await expect(controls.locator('.player-controls__bar')).toHaveClass(
            /player-controls__bar--panel-open/
        );
        // Chips fold away while the panel is open; the tune button lights up.
        await expect(speedChip).toHaveCount(0);
        const tune = controls.locator(
            '[data-test-id="player-controls-settings-button"]'
        );
        await expect(tune).toHaveAttribute('aria-expanded', 'true');
        await expect(tune).toHaveClass(/player-controls__tune--active/);
        await pictureForCase(tune, 'ROUE-VIOLETTE-allumee');
        await pictureForCase(controls, 'ROUE-VIOLETTE-lecteur');

        await panel.getByRole('radio', { name: '1.5×', exact: true }).click();
        await expect
            .poll(() =>
                video.evaluate((el: HTMLVideoElement) => el.playbackRate)
            )
            .toBe(1.5);
        // The choice keeps the panel open for comparison…
        await expect(panel).toBeVisible();

        // …and Escape closes it; the chip now reads the modified value.
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(controls.locator('.player-controls__bar')).not.toHaveClass(
            /player-controls__bar--panel-open/
        );
        await expect(
            controls.locator('[data-test-id="player-controls-speed-chip"]')
        ).toContainText('1.5×');
        await expect(
            controls.locator('[data-test-id="player-controls-speed-chip"]')
        ).toHaveClass(/player-controls__chip--modified/);
    });

    await test.step('the keyboard reaches the dock and the settings radios with a visible ring', async () => {
        // Park the pointer on the video away from the dock and the panel: a
        // control that slides in under a resting pointer shows its hover
        // tooltip, and with nothing open that tooltip takes the next Escape.
        await view.hover({ position: { x: 24, y: 24 } });
        const tune = controls.locator(
            '[data-test-id="player-controls-settings-button"]'
        );
        const panel = controls.getByRole('dialog', { name: 'Settings' });

        // --- The dock, from the timeline to the last control. -------------
        await controls
            .getByRole('slider', { name: 'Playback position' })
            .focus();
        const dockButtons = (
            await tabUntil(page, browserName, { within: 'app-player-controls' })
        ).filter((stop) => stop.iconButton);
        // Every icon button wears the ring in Aurora.
        expect(dockButtons.map((stop) => stop.outline)).toEqual(
            dockButtons.map(() => 'solid 2px')
        );
        expect(dockButtons.map((stop) => stop.outlineColor)).toEqual(
            dockButtons.map(() => RING_COLOR)
        );
        expect(dockButtons.map((stop) => stop.label)).toEqual(
            expect.arrayContaining([
                'Mute',
                'Back 10 seconds',
                'Forward 10 seconds',
                'Settings',
                'Enter fullscreen',
            ])
        );

        // --- Open the panel from the keyboard: focus moves into it. -------
        await tabUntil(page, browserName, {
            target: '[data-test-id="player-controls-settings-button"]',
            direction: 'backward',
            max: 10,
        });
        await expect(tune).toBeFocused();
        await expect(tune).toHaveAttribute('aria-haspopup', 'dialog');
        await page.screenshot({
            path: test.info().outputPath('aurora-dock-focus.png'),
        });
        await page.keyboard.press('Enter');
        await expect(panel).toBeVisible();
        await expect(panel).toBeFocused();

        // Tab enters every radio group once, on its checked option, and
        // every stop wears the ring.
        const panelStops = await tabUntil(page, browserName, {
            target: '[data-test-id="player-settings-speed"]',
        });
        expect(panelStops.map((stop) => stop.outline)).toEqual(
            panelStops.map(() => 'solid 2px')
        );
        expect(panelStops.map((stop) => stop.outlineColor)).toEqual(
            panelStops.map(() => RING_COLOR)
        );
        const radioStops = panelStops.filter((stop) => stop.role === 'radio');
        // Subtitle size, subtitle colour and speed: one stop each, checked.
        expect(radioStops.map((stop) => stop.checked)).toEqual([
            'true',
            'true',
            'true',
        ]);
        expect(new Set(radioStops.map((stop) => stop.group)).size).toBe(3);

        // --- Arrows move focus and apply the option they reach. ----------
        const speedGroup = panel.locator(
            '[data-test-id="player-settings-speed"] [role="radiogroup"]'
        );
        const rate = () =>
            video.evaluate((el: HTMLVideoElement) => el.playbackRate);
        await page.keyboard.press('ArrowRight');
        const moved = await focusStop(page);
        expect(moved?.role).toBe('radio');
        await expect.poll(rate).toBe(Number.parseFloat(moved?.label ?? ''));
        await expect(
            speedGroup.locator('[role="radio"][aria-checked="true"]')
        ).toHaveText(moved?.label ?? '');
        await page.keyboard.press('Home');
        expect((await focusStop(page))?.label).toBe('0.5×');
        await expect.poll(rate).toBe(0.5);
        await expect(
            speedGroup.locator('[role="radio"][aria-checked="true"]')
        ).toHaveText('0.5×');
        // The ends wrap, as in a native radio group.
        await page.keyboard.press('ArrowLeft');
        expect((await focusStop(page))?.label).toBe('2×');
        await expect.poll(rate).toBe(2);
        await expect(speedGroup.locator('[tabindex="0"]')).toHaveText('2×');
        // Leaving and re-entering lands on the checked option — the one the
        // engine reports, so wait for it to confirm the switch first.
        await expect(
            speedGroup.locator('[role="radio"][aria-checked="true"]')
        ).toHaveText('2×');
        await pressTab(page, browserName, 'backward');
        await pressTab(page, browserName);
        expect((await focusStop(page))?.label).toBe('2×');

        // --- A focused selected swatch differs from a selected one. -------
        await tabUntil(page, browserName, {
            target: '.player-settings__swatches',
            direction: 'backward',
            max: 5,
        });
        const focusedSwatch = panel.locator('.player-settings__swatch:focus');
        await expect(focusedSwatch).toHaveAttribute('aria-checked', 'true');
        await expect(focusedSwatch).toHaveCSS('outline-style', 'solid');
        // The arrow checks the next swatch, which takes focus and the ring.
        await page.keyboard.press('ArrowRight');
        await expect(focusedSwatch).toHaveAttribute('aria-checked', 'true');
        await expect(focusedSwatch).toHaveCSS('outline-style', 'solid');
        // Tab moves on to the speed group: the checked swatch keeps its
        // selected border but loses the ring.
        await pressTab(page, browserName);
        expect(
            await focusIsInside(page, '[data-test-id="player-settings-speed"]')
        ).toBe(true);
        const selectedOnly = panel.locator(
            '.player-settings__swatch[aria-checked="true"]'
        );
        await expect(selectedOnly).toHaveCount(1);
        await expect(selectedOnly).not.toBeFocused();
        await expect(selectedOnly).toHaveCSS('outline-style', 'none');
        await expect(selectedOnly).toHaveCSS(
            'border-top-color',
            'rgb(255, 255, 255)'
        );

        // --- Headings, axe and closing. ----------------------------------
        const contrast = await headingContrast(panel);
        expect(contrast.length).toBeGreaterThan(0);
        expect(
            contrast.filter(
                (heading) => heading.midGrey < 4.5 || heading.white < 4.5
            )
        ).toEqual([]);
        await expectNoAxeViolations(panel);
        await page.screenshot({
            path: test.info().outputPath('aurora-panel-focus.png'),
        });

        // Focus is on a speed radio, which has no tooltip. Material spends
        // an Escape on any tooltip still showing (the swatch's fades out),
        // so wait for it to go before closing.
        await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(tune).toBeFocused();
    });

    // C629: the player used to wait 250 ms for a second click, so a slower
    // double-click went fullscreen and left the film paused.
    await test.step('a click on the picture answers at once; a slow double-click only toggles fullscreen', async () => {
        const paused = () =>
            video.evaluate((el: HTMLVideoElement) => el.paused);
        const fullscreen = () =>
            page.evaluate(() => !!document.fullscreenElement);
        // 150 ms per press and per pause: 300 ms from one click to the next.
        const slowly = { delay: 150 };

        await view.click();
        // read once: a poll would hide the wait this step is about
        expect(await paused()).toBe(false);
        await view.dblclick(slowly);
        // read once: the second click has already undone the first
        expect(await paused()).toBe(false);
        await expect.poll(fullscreen).toBe(true);

        await view.click();
        // read once: a poll would hide the wait this step is about
        expect(await paused()).toBe(true);
        await view.dblclick(slowly);
        // read once: the second click has already undone the first
        expect(await paused()).toBe(true);
        await expect.poll(fullscreen).toBe(false);
    });

    await test.step('a right-click on the picture offers the same choices at the pointer, in full screen too', async () => {
        const state = () =>
            video.evaluate((el: HTMLVideoElement) => ({
                paused: el.paused,
                rate: el.playbackRate,
            }));
        const menu = page.locator('.mat-mdc-menu-panel').first();
        const row = (id: string) =>
            page.locator(`[data-test-id="player-context-${id}"]`);
        /** Right-clicks there: the corner of the menu comes to it. */
        const openAt = async (x: number, y: number) => {
            const player = await view.evaluate((el) => {
                const { left, top } = el.getBoundingClientRect();
                return { left, top };
            });
            const at = [
                Math.round(player.left + x),
                Math.round(player.top + y),
            ];
            await page.mouse.click(at[0], at[1], { button: 'right' });
            await expect(menu).toBeVisible();
            // Its entrance slides it: its pane is where it ends.
            const corner = () =>
                menu.evaluate((panel) => {
                    const pane = panel.closest('.cdk-overlay-pane') ?? panel;
                    const { left, top } = pane.getBoundingClientRect();
                    return [Math.round(left), Math.round(top)];
                });
            await expect.poll(corner).toEqual(at);
        };

        // SONDE : le dernier clic droit, puis sur quoi tombe chaque clic gauche, et le voile a cet instant.
        await page.evaluate(() => {
            const seen: string[] = [];
            let opened = 0;
            Object.assign(window, { auroraClicks: seen });
            document.addEventListener(
                'contextmenu',
                () => (opened = performance.now()),
                true
            );
            document.addEventListener(
                'click',
                (event) => {
                    const on = event.target as Element;
                    const veil = document.querySelector(
                        '.cdk-overlay-backdrop'
                    );
                    const late = Math.round(performance.now() - opened);
                    seen.push(
                        on === veil
                            ? 'le voile'
                            : `${on.tagName}.${on.getAttribute('class')} ; voile : ${
                                  veil
                                      ? getComputedStyle(veil).visibility +
                                        ' ' +
                                        veil.className
                                      : 'absent'
                              } ; ${late} ms apres le clic droit`
                    );
                },
                true
            );
        });
        await openAt(300, 200);
        await expect(row('speed')).toContainText('2×');
        // Another one beside it, over its veil: the menu goes there (on the
        // menu itself, a right-click does nothing).
        await openAt(200, 120);
        await row('speed').click();
        const rates = page.getByRole('menuitemradio');
        await expect(rates.filter({ hasText: /^\s*2×\s*$/ })).toHaveAttribute(
            'aria-checked',
            'true'
        );
        await pictureForCase(page, 'MENU-CLIC-DROIT-lecteur');
        await rates.filter({ hasText: /^\s*1×\s*$/ }).click();
        await expect(menu).toHaveCount(0);
        await expect.poll(state).toEqual({ paused: true, rate: 1 });

        await openAt(300, 200);
        await row('fullscreen').click();
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(true);
        await expect(menu).toHaveCount(0);
        await openAt(500, 300);
        await expect(row('fullscreen')).toContainText('Exit fullscreen');
        await pictureForCase(page, 'MENU-CLIC-DROIT-plein-ecran');
        // The click that closes it is not one on the picture.
        await page.mouse.click(60, 60);
        const clicks = await page.evaluate(
            () =>
                (window as unknown as { auroraClicks: string[] }).auroraClicks
        );
        expect(clicks.slice(-1)).toEqual(['le voile']);
        await expect(menu).toHaveCount(0);
        // read once: the click is over, waiting would hide a film it started.
        expect(await state()).toEqual({ paused: true, rate: 1 });
        await openAt(500, 300);
        await row('fullscreen').click();
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(false);
        await expect(menu).toHaveCount(0);
        await openAt(300, 200);
        await row('speed').click();
        await rates.filter({ hasText: /^\s*2×\s*$/ }).click();
        await expect.poll(state).toEqual({ paused: true, rate: 2 });
    });

    await test.step('a compact player folds the chips into a tune button with a bottom sheet', async () => {
        await page.setViewportSize({ width: 900, height: 700 });
        // The speed is remembered for the title: 2× since the part above.
        await expect(controls.locator('.player-controls__bar')).toHaveClass(
            /player-controls__bar--compact/
        );
        await expect(
            controls.locator('[data-test-id="player-controls-speed-chip"]')
        ).toHaveCount(0);

        const tune = controls.locator(
            '[data-test-id="player-controls-settings-button"]'
        );
        await tune.click();
        const sheet = controls.getByRole('dialog', { name: 'Settings' });
        await expect(sheet).toBeVisible();
        await expect(sheet).toHaveClass(/player-controls__settings--sheet/);
        await expect(controls.locator('.player-controls__bar')).toHaveClass(
            /player-controls__bar--sheet-open/
        );

        await sheet.getByRole('radio', { name: '1.5×', exact: true }).click();
        await expect
            .poll(() =>
                view
                    .locator('video')
                    .evaluate((el: HTMLVideoElement) => el.playbackRate)
            )
            .toBe(1.5);
        // A modified value shows as a violet dot once the sheet is closed.
        await sheet.locator('[data-test-id="player-settings-close"]').click();
        await expect(sheet).toHaveCount(0);
        await expect(
            controls.locator('[data-test-id="player-controls-settings-dots"]')
        ).toHaveCSS('background-color', 'rgb(149, 123, 255)');

        // Reopen and dismiss by tapping the video: the tap closes the sheet
        // instead of toggling playback.
        await tune.click();
        await expect(sheet).toBeVisible();
        await view.click({ position: { x: 40, y: 40 } });
        await expect(sheet).toHaveCount(0);
        await expect(
            controls.getByRole('button', { name: 'Play', exact: true })
        ).toBeVisible();
    });

    // Aurora ships English and French only (Hugo, 16 nov. 2026). German and
    // Russian proved a heading long enough to wrap; French's may fit on one
    // line, so only "never overflows, never covers its control" is required.
    await test.step('the headings of the sheet wrap in the fr locale', async () => {
        const locale = 'fr';
        const speedHeading = 'Vitesse de lecture';
        await page.goto('/workspace/settings/general');
        await page.locator('[data-test-id="select-language"]').click();
        await page.locator(`mat-option[data-test-id="${locale}"]`).click();
        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();

        await page.goto(playlistUrl);
        await startClip(page);
        await controls
            .locator('[data-test-id="player-controls-settings-button"]')
            .click();
        const sheet = controls.locator(
            '[data-test-id="player-controls-settings-panel"]'
        );
        await expect(sheet).toHaveClass(/player-controls__settings--sheet/);
        await expect(
            sheet.locator('[data-test-id="player-settings-speed"] h3')
        ).toHaveText(speedHeading);

        // A loaded file brings its delay and, idea 19, the frame rate it was
        // made for: their headings are measured with the others.
        const chooser = page.waitForEvent('filechooser');
        await sheet
            .locator('[data-test-id="player-controls-load-subtitle"]')
            .click();
        await (
            await chooser
        ).setFiles({
            name: 'film.srt',
            mimeType: 'application/x-subrip',
            buffer: Buffer.from('1\n00:00:00,000 --> 00:00:09,000\nBonjour\n'),
        });
        const delay = sheet.locator(
            '[data-test-id="player-controls-subtitle-delay"]'
        );
        await expect(delay).toBeVisible();

        const headings = await sheet.evaluate((host) =>
            Array.from(host.querySelectorAll('h3, h4'), (heading) => {
                const box = heading.getBoundingClientRect();
                const control = heading.nextElementSibling;
                const style = getComputedStyle(heading);
                return {
                    text: heading.textContent?.trim(),
                    overflow: heading.scrollWidth - heading.clientWidth,
                    // A group heading sits in the sheet's left column,
                    // beside its control.
                    intoControl:
                        heading.tagName === 'H3' && control
                            ? box.right - control.getBoundingClientRect().left
                            : 0,
                    lines: Math.round(
                        (box.height -
                            Number.parseFloat(style.paddingTop) -
                            Number.parseFloat(style.paddingBottom)) /
                            Number.parseFloat(style.lineHeight)
                    ),
                };
            })
        );
        for (const heading of headings) {
            expect(heading.overflow, heading.text).toBeLessThanOrEqual(0);
            expect(heading.intoControl, heading.text).toBeLessThanOrEqual(0);
        }
        expect(
            headings.find((heading) => heading.text === speedHeading)?.lines
        ).toBeGreaterThanOrEqual(1);
        await expectNoAxeViolations(sheet);
        await page.screenshot({
            path: test.info().outputPath(`${locale}-sheet.png`),
        });

        const showDelay = () =>
            delay.evaluate((block) =>
                block.scrollIntoView({ block: 'center' })
            );
        await showDelay();
        await pictureForCase(controls, 'SOUS-TITRES-DECALAGE-feuille');
        await page.setViewportSize({ width: 1600, height: 1000 });
        await expect(sheet).not.toHaveClass(/player-controls__settings--sheet/);
        await showDelay();
        await pictureForCase(controls, 'SOUS-TITRES-DECALAGE-panneau');
        await expect(
            delay.getByRole('radiogroup', {
                name: "Fait pour une autre vitesse d'image",
            })
        ).toBeVisible();
    });
});
