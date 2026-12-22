import type { Locator, Page } from '@playwright/test';
import { expect } from '../electron-test-fixtures';

/**
 * What a film's sheet and a series' sheet share of the old Aurora's: its page
 * bar, its « ⋯ » list, its buttons that sink while held. Each was its own
 * test, once per sheet, from the start of the two journeys that now call them
 * (`aurora-movie-sheet-look`, `aurora-series-next-episode`).
 */

export type Box = { x: number; y: number; width: number; height: number };

export async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

export function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

/** What a button of the sheet looks like while held (`pressed`). */
export const SUNK = 'matrix(1, 0, 0, 1, 0, 1)';

/**
 * 4.2 g (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »): the old
 * `.btn:active { transform: translateY(1px) }` (styles.css:1729-1731), every
 * button of the sheet sinks 1 px while held. Held down, then let go away from
 * it: no click.
 */
export async function pressed(page: Page, button: Locator): Promise<string> {
    await button.hover();
    await page.mouse.down();
    // Its 130 ms slide.
    await expect.poll(() => css(button, 'transform')).not.toBe('none');
    await button.evaluate((element) =>
        Promise.all(element.getAnimations().map((a) => a.finished))
    );
    const transform = await css(button, 'transform');
    await page.mouse.move(1, 1);
    await page.mouse.up();
    return transform;
}

/** The width the shell gives its scrollbar (its gutter is kept stable). */
function scrollbarWidth(page: Page): Promise<number> {
    return page
        .locator('app-portal-detail-shell')
        .evaluate(
            (shell: HTMLElement) => shell.offsetWidth - shell.clientWidth
        );
}

/**
 * D3 (Hugo, 24 Nov 2026 at 20:23: « faudrait faire par série […] commence par
 * la série 1 »): a movie's and a series' sheet scroll in
 * `app-portal-detail-shell`, and the old Aurora's sheet scrolled in its page,
 * whose bar was the old page bar (`styles.css:416-471`, D566) — 16px, as
 * Films, Series, Live and the home page have it. The shell had the app-wide
 * 6px bar.
 */
export async function expectOldPageScrollbar(page: Page): Promise<void> {
    const shell = page.locator('app-portal-detail-shell');
    // The sheet itself scrolls, not a page around it, and keeps its bar's
    // gutter when it is short enough not to (« Black Harbor » fits in
    // 900px): the width is read either way.
    await expect
        .poll(() =>
            shell.evaluate((element: HTMLElement) => {
                const style = getComputedStyle(element);
                return [style.overflowY, style.scrollbarGutter];
            })
        )
        .toEqual(['auto', 'stable']);
    await expect.poll(() => scrollbarWidth(page)).toBe(16);
}

/**
 * 4.2 (Hugo, 24 Nov 2026 at 20:23: « faudrait faire par série […] commence
 * par la série 1 »): the list of a sheet's « ⋯ » was still IPTVnator's — 260
 * px, #1a1a22, radius 10, a lighter shadow, 18 px grey icons, opening under
 * the button's right edge, 6 px lower. The old sheet's list
 * (`.ctxMenu.menuActionsListe`, styles.css:4813-4822 and 7166-7204;
 * notes/ecrans-ancien/fiche-film.md:98-109, fiche-serie.md:328-332): 200 px
 * at least, #15151c, its #24242e line, radius 9, `0 18px 50px rgba(0,0,0,.6)`,
 * 4 px inside, rising 6 px in 130 ms, under the button's left edge, 4 px
 * lower; a row 9 px between its 15 px icon and its 13 px words, radius 9,
 * 35.5 px high, the icon the colour of its words, the hover #24242e.
 * On a window 900 px high; `triggerId` is the button's `data-testid`.
 */
export async function expectOldMoreMenu(
    page: Page,
    triggerId: string
): Promise<void> {
    // `getByTestId` reads `data-test-id` here: the trigger carries
    // `data-testid`, the list `data-test-id`.
    const trigger = page.locator(`[data-testid="${triggerId}"]`);
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const panel = page.locator('[data-test-id="vod-more-menu"]');
    await expect(panel).toBeVisible();

    // It rises in: 130 ms, the old easing; read once it has landed.
    await expect
        .poll(() => css(panel, 'animation-name'))
        .toContain('vod-more-menu-rise');
    await expect.poll(() => css(panel, 'animation-duration')).toBe('0.13s');
    await expect
        .poll(() => css(panel, 'animation-timing-function'))
        .toBe('cubic-bezier(0.2, 0.7, 0.3, 1)');
    await expect.poll(() => css(panel, 'opacity')).toBe('1');
    await expect.poll(() => css(panel, 'transform')).toBe('none');

    // The frame.
    await expect.poll(() => css(panel, 'min-width')).toBe('200px');
    await expect.poll(() => css(panel, 'padding')).toBe('4px');
    await expect
        .poll(() => css(panel, 'border-top'))
        .toBe('1px solid rgb(36, 36, 46)');
    await expect.poll(() => css(panel, 'border-top-left-radius')).toBe('9px');
    await expect
        .poll(() => css(panel, 'background-color'))
        .toBe('rgb(21, 21, 28)');
    await expect
        .poll(() => css(panel, 'box-shadow'))
        .toBe('rgba(0, 0, 0, 0.6) 0px 18px 50px 0px');

    // Its place: left edges aligned, 4 px under the button — or 4 px over it
    // when it does not fit under it, the old `position-try-fallbacks:
    // flip-block, …` (`.ctxMenu.menuActionsListe`, styles.css:4813-4822, the
    // line 4820; the series' « ⋯ » sits low on a 900 px window). The overlay
    // keeps 18 px to the edge.
    const triggerBox = await box(trigger);
    const panelBox = await box(panel);
    expect(panelBox.x).toBeCloseTo(triggerBox.x, 0);
    const triggerFoot = triggerBox.y + triggerBox.height;
    const below = panelBox.y >= triggerFoot;
    expect(
        below
            ? panelBox.y - triggerFoot
            : triggerBox.y - (panelBox.y + panelBox.height)
    ).toBeCloseTo(4, 0);
    const room = 900 - 18 - (triggerFoot + 4);
    if (Math.abs(panelBox.height - room) > 2) {
        expect(below).toBe(panelBox.height < room);
    }

    // A row, and its icon in the colour of its words.
    const row = panel
        .locator('.more-menu__item:not([disabled])')
        .filter({ has: page.locator('.more-menu__icon') })
        .first();
    await expect(row).toBeVisible();
    await expect.poll(() => css(row, 'gap')).toBe('9px');
    await expect.poll(() => css(row, 'padding')).toBe('8px 10px');
    await expect.poll(() => css(row, 'border-top-left-radius')).toBe('9px');
    await expect.poll(() => css(row, 'font-size')).toBe('13px');
    await expect.poll(() => css(row, 'color')).toBe('rgb(238, 238, 242)');
    expect((await box(row)).height).toBeCloseTo(35.5, 0);
    const icon = row.locator('.more-menu__icon');
    expect((await box(icon)).width).toBeCloseTo(15, 0);
    await expect.poll(() => css(icon, 'color')).toBe('rgb(238, 238, 242)');

    await row.hover();
    await expect
        .poll(() => css(row, 'background-color'))
        .toBe('rgb(36, 36, 46)');

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
}
