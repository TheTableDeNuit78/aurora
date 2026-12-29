import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { noonTimezone } from './epg-guide.helpers';

// ---------------------------------------------------------------------------
// C65 A (4) (Hugo, 18 Nov 2026 at 12:55): a programme picked in the TV guide
// opens its sheet beside the image (`notes/maquettes-validees/guide-tv.html`,
// `.i2-fiche`) instead of a dialog: its channel, hours, title, tags and
// summary, « Regarder <chaîne> » as the white pill while it is on, then
// « Fermer la fiche Esc ». A click that tunes a channel keeps doing so; the
// collapsed strip, too small for a sheet, keeps IPTVnator's dialog.
// ---------------------------------------------------------------------------

/** `.i2-fiche .actions .btn-principal` and its `.ico.p`. */
const MAQUETTE_WATCH = {
    height: 44,
    backgroundColor: 'rgb(244, 244, 246)',
    color: 'rgb(14, 14, 18)',
    fontSize: '15px',
    fontWeight: '600',
    borderRadius: '999px',
    icon: { width: 16, height: 16, fromEdge: 27, gap: 8 },
};

/**
 * The past programmes in view that can be replayed: how far their title ends
 * before the replay button, for the ones wholly in view; and, for all, what
 * hides the words under the button.
 */
function replayLook(page: Page) {
    return page.evaluate(() => {
        const column =
            document
                .querySelector('.epg-guide-row__channel-cell')
                ?.getBoundingClientRect().right ?? 0;
        return [
            ...document.querySelectorAll<HTMLElement>(
                '.epg-guide-row__block.is-past'
            ),
        ].flatMap((block) => {
            const button = block.querySelector('.epg-guide-row__watch');
            const words = block.querySelector('.epg-guide-row__words');
            const box = block.getBoundingClientRect();
            if (!button || !words || box.right <= column) {
                return [];
            }
            const strip = getComputedStyle(button, '::before');
            return [
                {
                    whole: box.left >= column,
                    long: words.querySelector('.epg-guide-row__title')
                        ?.scrollWidth,
                    over:
                        words.getBoundingClientRect().right >
                        button.getBoundingClientRect().left,
                    strip: strip.backgroundColor,
                    stripWidth: Math.round(parseFloat(strip.width)),
                    clicks: strip.pointerEvents,
                    chip: getComputedStyle(block).backgroundColor,
                },
            ];
        });
    });
}

function watchLook(button: Locator) {
    return button.evaluate((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const icon = (
            element.querySelector('mat-icon') as Element
        ).getBoundingClientRect();
        const label = (
            element.querySelector('.mdc-button__label') as Element
        ).getBoundingClientRect();
        return {
            height: Math.round(box.height),
            backgroundColor: style.backgroundColor,
            color: style.color,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            borderRadius: style.borderTopLeftRadius,
            icon: {
                width: Math.round(icon.width),
                height: Math.round(icon.height),
                fromEdge: Math.round(icon.left - box.left),
                gap: Math.round(label.left - icon.right),
            },
        };
    });
}

/**
 * How far the tails of g, j, p, q and y fall under a title's box, which hides
 * them (3R-TITRES-BAS-DES-LETTRES-COUPE-F4): from the baseline of its last
 * line, whatever its words are, with the font the page draws it in.
 */
function hiddenTail(title: Locator) {
    return title.evaluate((element) => {
        const style = getComputedStyle(element);
        const pen = document
            .createElement('canvas')
            .getContext('2d') as CanvasRenderingContext2D;
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const ink = pen.measureText('gjpqy');
        const words = document.createRange();
        words.selectNodeContents(element);
        const pitch = parseFloat(style.lineHeight);
        const lines = Math.round(
            (element.clientHeight - parseFloat(style.paddingBottom)) / pitch
        );
        const baseline =
            words.getClientRects()[0].bottom -
            ink.fontBoundingBoxDescent +
            (lines - 1) * pitch;
        return (
            baseline +
            ink.actualBoundingBoxDescent -
            element.getBoundingClientRect().bottom
        );
    });
}

/**
 * The sheet with these words for its title and its summary, written in the
 * text nodes Angular keeps writing in; gives back the ones it had.
 */
function sayInSheet(dock: Locator, words: string[]) {
    return dock.evaluate(
        (host, said) =>
            ['title', 'desc'].map((name, index) => {
                const text = host.querySelector(`.now-playing__${name}`)
                    ?.firstChild as Text;
                const before = text.data;
                text.data = said[index];
                return before;
            }),
        words
    );
}

/**
 * The lines the title and the summary show, a part of one when they are cut
 * through it, and whether the bar under them holds above the buttons
 * (DEFAUT-GUIDE-TITRE-LONG-COUPE: a title on two lines lost the foot of its
 * second one, and the summary the half of its own).
 */
function sheetHolds(dock: Locator) {
    return dock.evaluate((host) => {
        const at = (name: string) =>
            host.querySelector(`.now-playing__${name}`) as HTMLElement;
        const [titleLines, summaryLines] = [at('title'), at('desc')].map(
            (part) => {
                const style = getComputedStyle(part);
                const room =
                    part.clientHeight - parseFloat(style.paddingBottom);
                return (
                    Math.round((room * 10) / parseFloat(style.lineHeight)) / 10
                );
            }
        );
        const bar = at('progress').getBoundingClientRect();
        const foot = at('body').getBoundingClientRect().bottom;
        return {
            titleLines,
            summaryLines,
            barAboveButtons: bar.height > 0 && bar.bottom <= foot + 0.5,
        };
    });
}

test.describe('Aurora: a TV guide programme opens beside the image (C65 A (4))', () => {
    test('shows a picked programme in the sheet, plays its channel from there, and keeps the dialog for the collapsed strip', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { TZ: noonTimezone() },
        });
        const page = app.mainWindow;
        const guide = page.locator('app-epg-guide');
        const dock = page.locator('app-epg-guide-now-playing');
        const dockTitle = dock.locator('.now-playing__title');
        const dockChannel = dock.locator(
            '.now-playing__eyebrow > span:first-of-type'
        );
        const dockButtons = dock.locator('.now-playing__actions button');
        const dialog = page.locator('app-epg-item-description');
        const cellOf = (name: string) =>
            guide.getByRole('button', { name, exact: true });
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            // The default mock portal: every channel has its programmes, so
            // the guide holds other rows with one on now and a later one (the
            // `epg` portal gives them to its first channel only).
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            const tile = page
                .locator('app-grid-list.live-all-items-grid mat-card')
                .first();
            await expect(tile).toBeVisible({ timeout: 30_000 });
            const playingName = (await tile.getAttribute('title')) ?? '';
            expect(playingName).not.toBe('');
            await tile.click();
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();
            await expect(cellOf(playingName)).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            // The tall sheet of Aurora's 288px image, which offers itself.
            await expect(dockTitle).toHaveCSS('font-size', '44px');
            await expect(dockChannel).toHaveText(playingName);
            // On air, what is left of it said: this portal's programme starts
            // the second it is first asked for, and the page, whose clock
            // moves every half minute, may first show the one before it.
            await expect(dock.locator('.now-playing__left')).toBeVisible({
                timeout: 35_000,
            });
            // Its letters whole: 2 to 3px of a « g » were hidden.
            await expect.poll(() => hiddenTail(dockTitle)).toBeLessThan(0.6);
            const playingTitle = (await dockTitle.textContent())?.trim() ?? '';
            // Whole lines whatever the title takes: two of summary under one
            // of title, as the maquette, one under two.
            const summary = 'A curious object found at home. '.repeat(20);
            const ownWords = await sayInSheet(dock, ['Nova Info', summary]);
            await expect
                .poll(() => sheetHolds(dock))
                .toEqual({
                    titleLines: 1,
                    summaryLines: 2,
                    barAboveButtons: true,
                });
            const longTitle = 'Nova Info of the day '.repeat(6);
            await sayInSheet(dock, [longTitle, summary]);
            await page.screenshot({
                path: test.info().outputPath('guide-fiche-titre-long.png'),
            });
            await expect
                .poll(() => sheetHolds(dock))
                .toEqual({
                    titleLines: 2,
                    summaryLines: 1,
                    barAboveButtons: true,
                });
            await sayInSheet(dock, ownWords);

            // The row under the playing one, in view as the guide opens (#16:
            // the first row of the DOM may sit above the view, and reaching
            // it scrolled the guide), with a programme on now and a later
            // one, then held by its name: once that channel plays, its place
            // would point at another row.
            const below = guide
                .locator('app-epg-guide-row')
                .filter({
                    has: page.locator(
                        '.epg-guide-row__channel[aria-pressed="true"]'
                    ),
                })
                .locator('xpath=following-sibling::app-epg-guide-row[1]');
            await expect(
                below.locator('.epg-guide-row__block.is-future').first()
            ).toBeInViewport({ timeout: 30_000 });
            await expect(
                below.locator('.epg-guide-row__block.is-now').first()
            ).toBeAttached();
            const otherName =
                (await below
                    .locator('.epg-guide-row__channel')
                    .getAttribute('aria-label')) ?? '';
            const other = guide.locator('app-epg-guide-row').filter({
                has: page
                    .locator('.epg-guide-row__channel')
                    .and(page.getByLabel(otherName, { exact: true })),
            });
            const later = other
                .locator('.epg-guide-row__block.is-future')
                .first();
            const laterTitle = (await later.getAttribute('aria-label')) ?? '';
            const nowCard = other
                .locator('.epg-guide-row__block.is-now')
                .first();
            expect(otherName).not.toBe('');
            expect(laterTitle).not.toBe(playingTitle);

            // The past ones beside it: no title under its replay button.
            const replays = await replayLook(page);
            const whole = replays.filter((chip) => chip.whole);
            expect(whole.length).toBeGreaterThan(0);
            expect(whole.filter((chip) => chip.over)).toEqual([]);
            expect(
                replays.filter(
                    (chip) =>
                        chip.strip !== chip.chip ||
                        chip.stripWidth !== 28 ||
                        chip.clicks !== 'none'
                )
            ).toEqual([]);

            // A later programme, clicked where it is: beside the image, no
            // dialog, nothing tuned, and the guide does not move under the
            // pointer (#16: the now line stays in view).
            const scroller = guide.locator('cdk-virtual-scroll-viewport');
            const scrolled = () =>
                scroller.evaluate((element) => ({
                    top: element.scrollTop,
                    left: element.scrollLeft,
                }));
            const before = await scrolled();
            const box = await later.boundingBox();
            expect(box).not.toBeNull();
            await page.mouse.click(
                (box?.x ?? 0) + (box?.width ?? 0) / 2,
                (box?.y ?? 0) + (box?.height ?? 0) / 2
            );
            await expect(dockTitle).toHaveText(laterTitle);
            expect(await scrolled()).toEqual(before);
            await expect(
                guide.locator('.epg-guide__now-line')
            ).toBeInViewport();
            await expect(dialog).toHaveCount(0);
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await expect(dockTitle).toHaveCSS('font-size', '44px');
            await expect(dockChannel).toHaveText(otherName);
            await expect(dock.getByRole('status')).toHaveText(laterTitle);
            // A programme still to come is no longer scheduled from here: the
            // recordings left Aurora (C125), closing is the dock's only button.
            await expect(dockButtons).toHaveText([/^\s*Close details\s*Esc$/]);
            await expect(cellOf(playingName)).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(later).toBeFocused();
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-fiche-a-venir.png'),
            });

            // Escape closes the sheet only; the guide stays open.
            await page.keyboard.press('Escape');
            await expect(dockTitle).toHaveText(playingTitle);
            await expect(dockButtons.first()).toHaveText(
                /^\s*Close guide\s*Esc$/
            );
            await expect(guide).toBeVisible();

            // The programme on now, reached by the left arrow from the later
            // one, as a viewer does (an arrow keeps the card in view; a bare
            // `focus()` did not, #16), then the I key: « Watch <channel> »,
            // drawn as the maquette's white pill, tunes that channel.
            await expect(later).toBeFocused();
            await page.keyboard.press('ArrowLeft');
            await expect(nowCard).toBeFocused();
            await expect(nowCard).toBeInViewport();
            await page.keyboard.press('i');
            const watch = dock.getByRole('button', {
                name: `Watch ${otherName}`,
            });
            await expect(watch).toBeVisible();
            await expect(dialog).toHaveCount(0);
            await expect(dock.locator('.now-playing__progress')).toBeVisible();
            expect(await watchLook(watch)).toEqual(MAQUETTE_WATCH);
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-fiche-en-cours.png'),
            });
            await watch.click();
            await expect(cellOf(otherName)).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(dockChannel).toHaveText(otherName);
            await expect(dockButtons.first()).toHaveText(
                /^\s*Close guide\s*Esc$/
            );
            await expect(nowCard).toBeFocused();

            // A click that tunes a channel puts what plays back in the sheet.
            await later.click();
            await expect(dockTitle).toHaveText(laterTitle);
            await cellOf(playingName).click();
            await expect(cellOf(playingName)).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(dockChannel).toHaveText(playingName);
            await expect(dockButtons.first()).toHaveText(
                /^\s*Close guide\s*Esc$/
            );

            // Collapsed, the strip has no room: IPTVnator's dialog, as before.
            await dock.getByRole('button', { name: 'Collapse player' }).click();
            await expect(dockTitle).not.toHaveCSS('font-size', '44px');
            await later.click();
            await expect(dialog).toBeVisible();
            await expect(dialog.locator('h2')).toContainText(laterTitle);
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
            await dock.getByRole('button', { name: 'Expand player' }).click();
            await expect(dockTitle).toHaveCSS('font-size', '44px');

            // 5-GUIDE-ROUVRIR-PLEIN-F5: left far down its list, closed, then
            // opened again after another channel: on that one, at now.
            await guide
                .locator('.epg-guide__viewport')
                .evaluate((list) => list.scrollTo(4_000, 3_000));
            await dock.getByRole('button', { name: /^Close guide/ }).click();
            await expect(guide).toHaveCount(0);
            await page
                .locator('app-portal-channels-list')
                .getByText(otherName, { exact: true })
                .first()
                .click();
            await shortcut.click();
            await expect(cellOf(otherName)).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(cellOf(otherName)).toBeInViewport();
            await expect(
                guide.locator('.epg-guide__now-line')
            ).toBeInViewport();
            await expect(
                other.locator('.epg-guide-row__block.is-now').first()
            ).toBeInViewport();
        } finally {
            await closeElectronApp(app);
        }
    });
});
