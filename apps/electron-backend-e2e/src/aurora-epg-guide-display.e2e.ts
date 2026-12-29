import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// The TV guide in one launch, over a channel that plays. C65 A (Hugo, 18 Nov
// 2026 at 12:55) redrew its bar on the maquette
// (`notes/maquettes-validees/guide-tv.html`):
//
// (1) The zoom slider gives way to « 1 h · 2 h 30 · 5 h » (`:197-199`,
// `:273`), 2 h 30 chosen: the chosen span fills the lane right of the channel
// column, as the maquette's ruler shows 20:30 → 23:00. Another span, or a
// resized window, keeps « now » where it is on screen while the lane shows it,
// else the lane's middle (seen in the exe on 20 Nov 2026 at 00:03: the time a
// third into the lane was kept, and « now » left it); the span is kept when
// the guide reopens.
//
// (2) « Filter channels » and « Search programmes » give way to one field,
// « Cherchez une émission ou une chaîne » (`:200-201`, `:274`). Its words
// filter the channels by name and search the programmes, whose hits hang below
// the bar as before; a hit whose channel the words hide empties the field, then
// opens on its row.
//
// (3) The scope, « Only with EPG » and density move behind the round button
// (`:69-71`, `:275`), « Affichage », so the bar holds on one 52px line:
// « Guide TV », the day, the spans, the field, « Revenir à maintenant », then
// the round button 8px after it and 12px from the bar's edge.
//
// C99 A (Hugo, 20 Nov 2026 at 20:49) took the icon font out: every <mat-icon>
// draws its registry svg. Inside an icon button Material sizes every svg to
// `--mat-icon-button-icon-size` (24px); a font icon escaped that, an svg one
// did not — the round « Affichage » chevron, 16px by its component, came out
// 24px tall (red from 81904bb66, seen on 21 Nov 2026 at 01:56), and the
// dashboard rail cards' « ⋮ », 18px, drew a 24px svg (window 5, in the app,
// 02:01). The svg now fills its icon.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };
const RECENT_LIVE = 'dashboard-recent-live-rail';

interface IconLook {
    readonly button: string;
    readonly icon: string;
    readonly svg: string;
}

/** Every visible icon button's registry icon: its box, and its svg's. */
function iconLooks(page: Page): Promise<IconLook[]> {
    return page.evaluate(() => {
        const text = (box: DOMRect) =>
            `${box.x.toFixed(1)},${box.y.toFixed(1)} ${box.width.toFixed(1)}×${box.height.toFixed(1)}`;
        return [
            ...document.querySelectorAll<HTMLElement>(
                '.mat-mdc-icon-button mat-icon'
            ),
        ]
            .filter((icon) => {
                const box = icon.getBoundingClientRect();
                return (
                    box.width > 0 &&
                    box.height > 0 &&
                    icon.querySelector(':scope > svg') !== null
                );
            })
            .map((icon) => {
                const svg = icon.querySelector(':scope > svg') as SVGElement;
                const button = icon.closest(
                    '.mat-mdc-icon-button'
                ) as HTMLElement;
                return {
                    button:
                        button.getAttribute('data-test-id') ??
                        button.getAttribute('aria-label') ??
                        button.className,
                    icon: text(icon.getBoundingClientRect()),
                    svg: text(svg.getBoundingClientRect()),
                };
            });
    });
}

/**
 * `.btn-rond.r36` and its chevron, measured in the maquette at 19:10
 * (`notes/fenetre-5-c65/maquette-affichage.json`).
 */
const MAQUETTE_ROUND = {
    width: 36,
    height: 36,
    borderRadius: '50%',
    border: '1px solid rgb(58, 58, 71)',
    background: [14, 14, 18, 0.5],
    color: 'rgb(238, 238, 242)',
    icon: { width: 16, height: 16 },
    gapAfterNow: 8,
    fromBarEdge: 12,
};

function barLook(bar: Locator) {
    return bar.evaluate((element) => {
        const round = element.querySelector(
            '.guide-toolbar__display'
        ) as HTMLElement;
        const now = element.querySelector('.guide-toolbar__now') as HTMLElement;
        const icon = round.querySelector('mat-icon') as HTMLElement;
        const style = getComputedStyle(round);
        const own = round.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        // `rgba(r, g, b, a)`, or `color(srgb r g b / a)` for a color-mix.
        const parts = (style.backgroundColor.match(/[\d.]+/g) ?? []).map(
            Number
        );
        const background = style.backgroundColor.startsWith('color(')
            ? [
                  ...parts.slice(0, 3).map((part) => Math.round(part * 255)),
                  parts[3] ?? 1,
              ]
            : [parts[0], parts[1], parts[2], parts[3] ?? 1];
        const shown = Array.from(element.children).filter(
            (child) => (child as HTMLElement).offsetParent !== null
        );
        const middles = shown
            .filter((child) => getComputedStyle(child).position !== 'absolute')
            .map((child) => {
                const rect = child.getBoundingClientRect();
                return rect.top + rect.height / 2 - box.top;
            });
        // One line: every control centred on the same middle (within 4px,
        // well under the 8px between two wrapped lines).
        const lines = middles.filter(
            (middle, index) =>
                middles.findIndex((other) => Math.abs(other - middle) <= 4) ===
                index
        ).length;
        return {
            bar: { height: box.height, lines },
            round: {
                width: own.width,
                height: own.height,
                borderRadius: style.borderRadius,
                border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
                background,
                color: style.color,
                icon: {
                    width: icon.getBoundingClientRect().width,
                    height: icon.getBoundingClientRect().height,
                },
                gapAfterNow:
                    Math.round(
                        (own.left - now.getBoundingClientRect().right) * 100
                    ) / 100,
                fromBarEdge: Math.round((box.right - own.right) * 100) / 100,
            },
        };
    });
}

/**
 * `.i2-cherche`, measured in the maquette at 18:52
 * (`notes/fenetre-5-c65/maquette-cherche.json`).
 */
const MAQUETTE_FIELD = {
    width: 330,
    height: 32,
    backgroundColor: 'rgb(26, 26, 34)',
    padding: '0px 14px',
    gap: '9px',
    borderRadius: '999px',
    fontSize: '13px',
    color: 'rgb(139, 139, 148)',
    icon: { width: 16, height: 16, color: 'rgb(139, 139, 148)' },
    placeholderColor: 'rgb(139, 139, 148)',
};

function fieldLook(field: Locator) {
    return field.evaluate((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const icon = element.querySelector('mat-icon') as HTMLElement;
        const iconBox = icon.getBoundingClientRect();
        const input = element.querySelector('input') as HTMLInputElement;
        // To the hundredth of a pixel: the layout's float noise (329.99994
        // for 330, seen at 20:58 on 19 Nov) is not a difference.
        const px = (value: number) => Math.round(value * 100) / 100;
        return {
            width: px(box.width),
            height: px(box.height),
            backgroundColor: style.backgroundColor,
            padding: style.padding,
            gap: style.columnGap,
            borderRadius: style.borderRadius,
            fontSize: getComputedStyle(input).fontSize,
            color: style.color,
            icon: {
                width: px(iconBox.width),
                height: px(iconBox.height),
                color: getComputedStyle(icon).color,
            },
            placeholderColor: getComputedStyle(input, '::placeholder').color,
        };
    });
}

/** How light the first pixel of the corner two scroll bars leave is (0-255). */
async function scrollCornerInk(page: Page, viewport: Locator) {
    const corner = await viewport.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
            x: Math.ceil(box.left + element.clientLeft + element.clientWidth),
            y: Math.ceil(box.top + element.clientTop + element.clientHeight),
            bars:
                (element as HTMLElement).offsetWidth > element.clientWidth &&
                (element as HTMLElement).offsetHeight > element.clientHeight,
        };
    });
    expect(corner.bars).toBe(true);
    const shot = await page.screenshot({
        clip: { x: corner.x, y: corner.y, width: 1, height: 1 },
    });
    return page.evaluate(
        async (bytes) => {
            const bitmap = await createImageBitmap(
                new Blob([Uint8Array.from(bytes)], { type: 'image/png' })
            );
            const ink = new OffscreenCanvas(1, 1).getContext('2d');
            ink?.drawImage(bitmap, 0, 0);
            return Math.max(
                ...(ink?.getImageData(0, 0, 1, 1).data.slice(0, 3) ?? [255])
            );
        },
        [...shot]
    );
}

const OFF = {
    height: 26,
    fontSize: '12.5px',
    fontWeight: '400',
    color: 'rgb(139, 139, 148)',
    backgroundImage: 'none',
    padding: '0px 12px',
    borderRadius: '999px',
};
/** `.i2-groupe` and its spans, `guide-tv.html:197-199`, 2 h 30 chosen. */
const MAQUETTE_PILL = {
    height: 32,
    backgroundColor: 'rgb(26, 26, 34)',
    padding: '3px',
    gap: '2px',
    borderRadius: '999px',
    buttons: [
        OFF,
        {
            ...OFF,
            fontWeight: '600',
            color: 'rgb(255, 255, 255)',
            backgroundImage:
                'linear-gradient(120deg, rgb(106, 92, 255), rgb(145, 79, 241))',
        },
        OFF,
    ],
};

function pillLook(group: Locator) {
    return group.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            height: element.getBoundingClientRect().height,
            backgroundColor: style.backgroundColor,
            padding: style.padding,
            gap: style.columnGap,
            borderRadius: style.borderRadius,
            buttons: Array.from(element.children).map((button) => {
                const own = getComputedStyle(button);
                return {
                    height: button.getBoundingClientRect().height,
                    fontSize: own.fontSize,
                    fontWeight: own.fontWeight,
                    color: own.color,
                    backgroundImage: own.backgroundImage,
                    padding: own.padding,
                    borderRadius: own.borderRadius,
                };
            }),
        };
    });
}
/** One minute, in hours: the tolerance on a time kept in place. */
const MINUTE = 1 / 60;

interface GuideFrame {
    /** Pixels per hour, read off the half-hour marks. */
    zoom: number;
    /** The lane right of the sticky channel column. */
    lane: number;
    /** Hours the lane shows. */
    hours: number;
    /** The time a third into the lane, in hours since the day's start. */
    third: number;
    /** The time in the middle of the lane, in hours since the day's start. */
    middle: number;
    /** « Now », in hours since the day's start, or null off today. */
    now: number | null;
    /** The now-line's place in the lane, in px, or null outside it. */
    nowInLane: number | null;
    /** The lane held by the day's start or end, where no time can move. */
    held: boolean;
    scrollLeft: number;
    /** The ruler's own offset, which follows the lane's. */
    rulerLeft: number;
}

function measure(page: Page): Promise<GuideFrame> {
    return page.evaluate(() => {
        const guide = document.querySelector('app-epg-guide') as HTMLElement;
        const viewport = guide.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        const ticks = Array.from(
            guide.querySelectorAll<HTMLElement>('.epg-guide__tick')
        );
        const column = parseFloat(
            (
                guide.querySelector(
                    '[style*="--epg-guide-channel-col"]'
                ) as HTMLElement
            ).style.getPropertyValue('--epg-guide-channel-col')
        );
        const zoom =
            2 *
            (parseFloat(ticks[1].style.left) - parseFloat(ticks[0].style.left));
        const lane = viewport.clientWidth - column;
        const badge = guide.querySelector<HTMLElement>('.epg-guide__now-badge');
        const track = guide.querySelector(
            '.epg-guide__ruler-track'
        ) as HTMLElement;
        const line = guide.querySelector<HTMLElement>('.epg-guide__now-line');
        const lineLeft = line ? parseFloat(line.style.left) : null;
        return {
            zoom,
            lane,
            hours: lane / zoom,
            third: (viewport.scrollLeft + lane / 3) / zoom,
            middle: (viewport.scrollLeft + lane / 2) / zoom,
            now: badge ? parseFloat(badge.style.left) / zoom : null,
            nowInLane:
                lineLeft !== null && lineLeft >= 0 && lineLeft <= lane
                    ? lineLeft
                    : null,
            held:
                viewport.scrollLeft <= 0.5 ||
                viewport.scrollLeft + viewport.clientWidth >=
                    viewport.scrollWidth - 1,
            scrollLeft: viewport.scrollLeft,
            rulerLeft: -parseFloat(
                track.style.transform.replace(/^translateX\(/, '')
            ),
        };
    });
}

/** Scroll the lane by `hours` and wait for the ruler to follow it. */
async function scrollLaneBy(page: Page, hours: number): Promise<GuideFrame> {
    const before = await measure(page);
    await page.evaluate((px) => {
        const viewport = document.querySelector(
            'app-epg-guide .epg-guide__viewport'
        ) as HTMLElement;
        viewport.scrollLeft += px;
    }, hours * before.zoom);
    await expect
        .poll(async () => {
            const frame = await measure(page);
            return Math.abs(frame.scrollLeft - before.scrollLeft) > 1 &&
                Math.abs(frame.rulerLeft - frame.scrollLeft) < 1
                ? 'followed'
                : 'waiting';
        })
        .toBe('followed');
    return measure(page);
}

async function expectSpan(page: Page, hours: number): Promise<GuideFrame> {
    await expect
        .poll(async () => (await measure(page)).hours, { timeout: 10_000 })
        .toBeCloseTo(hours, 2);
    return measure(page);
}

/**
 * Where « now » sits a third into the lane: the lane shows one day, so it
 * cannot start before 00:00 nor end after 24:00, and late in the evening (after
 * 20:40 for 5 h) or early in the morning, the third stops at its bound.
 */
function nowThird(now: number, hours: number): number {
    return Math.min(Math.max(now, hours / 3), 24 - (2 * hours) / 3);
}

async function expectThirdAt(page: Page, time: number): Promise<GuideFrame> {
    await expect
        .poll(
            async () => {
                const frame = await measure(page);
                return Math.abs(frame.third - time) <= MINUTE &&
                    Math.abs(frame.rulerLeft - frame.scrollLeft) < 1
                    ? 'kept'
                    : `${frame.third.toFixed(3)} h, ruler ${frame.rulerLeft} / lane ${frame.scrollLeft}`;
            },
            { timeout: 10_000 }
        )
        .toBe('kept');
    return measure(page);
}

/**
 * What a zoom change keeps (`guideScrollLeftAcrossZoom`): « now » where it was
 * on screen while the lane showed it — the day's start or end holding the
 * lane, it only stays in it —, else the lane's middle in the middle.
 */
async function expectKept(page: Page, before: GuideFrame): Promise<GuideFrame> {
    await expect
        .poll(
            async () => {
                const frame = await measure(page);
                if (Math.abs(frame.rulerLeft - frame.scrollLeft) >= 1) {
                    return `ruler ${frame.rulerLeft} / lane ${frame.scrollLeft}`;
                }
                if (before.nowInLane === null) {
                    return Math.abs(frame.middle - before.middle) <= MINUTE
                        ? 'kept'
                        : `middle ${frame.middle.toFixed(3)} h, not ${before.middle.toFixed(3)} h`;
                }
                if (frame.nowInLane === null) {
                    return '« now » left the lane';
                }
                const part = frame.nowInLane / frame.lane;
                const was = before.nowInLane / before.lane;
                return frame.held ||
                    Math.abs(part - was) <= MINUTE / frame.hours + 0.005
                    ? 'kept'
                    : `« now » ${part.toFixed(3)} into the lane, not ${was.toFixed(3)}`;
            },
            { timeout: 10_000 }
        )
        .toBe('kept');
    return measure(page);
}

/** Away from « now »: later before noon, earlier after, so 5 h fits the day. */
function awayFromNow(now: number): number {
    return now < 12 ? 2 : -2;
}

test.describe('Aurora: the TV guide on the maquette, and the svg of every icon button (C65 A, C99 A)', () => {
    test('its icons, its bar and « Affichage », its one field, its three spans, then the icons of the dashboard', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const live = await fetchXtreamLiveFixture(request, credentials);
        const [first, second] = live.items;
        const owner = fixture.stream.name ?? '';
        const title = fixture.shortEpg[0].title;
        const named = (words: string) =>
            live.items.filter((item) =>
                (item.name ?? '').toLowerCase().includes(words.toLowerCase())
            );
        // The words the field is given must pick their rows apart, or it proves
        // nothing: the second name leaves the first out, the title every row.
        expect(named(second.name ?? '').map((item) => item.name)).not.toContain(
            first.name
        );
        expect(named(title)).toEqual([]);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        const guide = page.locator('app-epg-guide');
        const bar = guide.locator('.guide-toolbar');
        const shortcut = page.getByTestId('xtream-epg-guide');
        const display = guide.getByRole('button', {
            name: 'Display',
            exact: true,
        });
        const rowOf = (name: string) =>
            guide.getByRole('button', { name, exact: true });
        const firstRow = rowOf(first.name ?? '');
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Synthetic Guide Portal',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await startAndConfirmPlayback(page, () =>
                channelItemByTitle(page, first.name ?? '')
                    .first()
                    .click()
            );
            await shortcut.click();

            await test.step('the live TV page and its guide: every icon button svg has its icon box', async () => {
                await expect(display).toBeVisible({ timeout: 20_000 });

                // The maquette's 16px chevron (`guide-tv.html:69-71`).
                await expect
                    .poll(() =>
                        display.locator('mat-icon > svg').evaluate((svg) => {
                            const box = svg.getBoundingClientRect();
                            return { width: box.width, height: box.height };
                        })
                    )
                    .toEqual({ width: 16, height: 16 });
                const onLive = await iconLooks(page);
                // The shell, the player and the guide have icon buttons.
                expect(onLive.length).toBeGreaterThan(5);
                expect(onLive.filter((look) => look.svg !== look.icon)).toEqual(
                    []
                );
            });

            await test.step('« Affichage »: one line, the maquette round button, whose menu holds the scope, « Only with EPG » and the density', async () => {
                const items = page.locator(
                    '.guide-toolbar__display-menu [mat-menu-item]'
                );
                const scope = page.getByRole('menuitem', {
                    name: /^Channels shown: /,
                });
                const onlyWithEpg = page.getByRole('menuitemcheckbox', {
                    name: 'Only with EPG',
                });
                const compact = page.getByRole('menuitemcheckbox', {
                    name: 'Compact rows',
                });

                const rowHeight = () =>
                    guide
                        .locator('app-epg-guide-row')
                        .first()
                        .evaluate((row) => row.getBoundingClientRect().height);

                await expect(firstRow).toBeVisible();

                // The bar: no filter group left in it, one 52px line, the round
                // button drawn as the maquette's.
                await expect(
                    bar.locator('.guide-toolbar__filters')
                ).toHaveCount(0);
                await expect(bar.locator('.guide-toolbar__toggle')).toHaveCount(
                    0
                );
                const wide = await barLook(bar);
                expect(wide.bar).toEqual({ height: 52, lines: 1 });
                expect(wide.round).toEqual(MAQUETTE_ROUND);
                await page.mouse.move(8, 990);
                await bar.screenshot({
                    path: test.info().outputPath('guide-barre-affichage.png'),
                });

                // The maquette's own window: still one line.
                await page.setViewportSize({ width: 1280, height: 900 });
                await expect
                    .poll(async () => (await barLook(bar)).bar)
                    .toEqual({
                        height: 52,
                        lines: 1,
                    });
                await page.screenshot({
                    path: test.info().outputPath('guide-1280-affichage.png'),
                });

                // « Affichage »: the scope, then the two switches.
                await display.click();
                await expect(items).toHaveCount(3);
                expect(
                    await items.evaluateAll((rows) =>
                        rows.map((row) => row.getAttribute('role'))
                    )
                ).toEqual(['menuitem', 'menuitemcheckbox', 'menuitemcheckbox']);
                await expect(onlyWithEpg).toBeEnabled({ timeout: 20_000 });
                await expect(onlyWithEpg).toHaveAttribute(
                    'aria-checked',
                    'false'
                );
                await expect(compact).toHaveAttribute('aria-checked', 'false');
                // Once Material's opening fade is over: a capture taken during it
                // showed the guide through the menu (20:56, 19 Nov).
                await expect(
                    page.locator('.guide-toolbar__display-menu')
                ).toHaveCSS('opacity', '1');
                // Both switches' tracks end on the row's edge (seen in the app on
                // 20 Nov 2026 at 01:15: « Compact rows », one line long, had its
                // track against its name, 157px left of « Only with EPG »'s).
                const trackEnd = async (row: typeof compact) => {
                    const box = await row
                        .locator('.guide-toolbar__switch')
                        .boundingBox();
                    return Math.round((box?.x ?? 0) + (box?.width ?? 0));
                };
                expect(await trackEnd(compact)).toBe(
                    await trackEnd(onlyWithEpg)
                );
                await page.screenshot({
                    path: test.info().outputPath('guide-menu-affichage.png'),
                });

                // The density switches the rows and leaves the menu open.
                const comfortable = await rowHeight();
                await compact.click();
                await expect(compact).toHaveAttribute('aria-checked', 'true');
                await expect.poll(rowHeight).toBeLessThan(comfortable);
                await expect(items).toHaveCount(3);
                await compact.click();
                await expect(compact).toHaveAttribute('aria-checked', 'false');
                await expect.poll(rowHeight).toBe(comfortable);

                // The scope opens its own list beside it; a pick closes both
                // and the row then names the new scope.
                await scope.click();
                const group = page.getByRole('menuitemradio', {
                    name: fixture.categoryName,
                    exact: true,
                });
                await group.click();
                await expect(items).toHaveCount(0);
                await display.click();
                await expect(scope).toHaveAttribute(
                    'aria-label',
                    `Channels shown: ${fixture.categoryName}`
                );
                await scope.click();
                await expect(group).toHaveAttribute('aria-checked', 'true');
                await page
                    .getByRole('menuitemradio', {
                        name: 'All channels',
                        exact: true,
                    })
                    .click();
                await display.click();
                await expect(scope).toHaveAttribute(
                    'aria-label',
                    'Channels shown: All channels'
                );

                // Escape closes the menu and leaves the guide open.
                await page.keyboard.press('Escape');
                await expect(items).toHaveCount(0);
                await expect(guide).toBeVisible();
                await expect(display).toBeFocused();

                // TESTS.md, Guide TV, « Échap deux fois » (seen in the app on
                // 20 Nov 2026 at 01:05): the pointer still resting on « Affichage »,
                // its tooltip came back as the menu went and took this Escape.
                await page.keyboard.press('Escape');
                await expect(guide).toHaveCount(0);
            });

            await test.step('one field filters the channels and searches the programmes with the same words', async () => {
                const field = bar.getByPlaceholder(
                    'Search for a programme or a channel',
                    { exact: true }
                );
                await page.setViewportSize({ width: 1600, height: 1000 });
                await shortcut.click();
                await expect(rowOf(first.name ?? '')).toBeVisible();
                await expect(rowOf(second.name ?? '')).toBeVisible();

                // One field where there were two, drawn as the maquette's.
                await expect(bar.locator('input[type="text"]')).toHaveCount(1);
                await expect(field).toBeVisible();
                const label = bar.locator('.guide-toolbar__input');
                await expect
                    .poll(() => fieldLook(label))
                    .toEqual(MAQUETTE_FIELD);
                await page.mouse.move(8, 990);
                await bar.screenshot({
                    path: test.info().outputPath('guide-barre-champ.png'),
                });

                // Seen in the app on 24 Nov 2026 at 01:25. The keyboard's row
                // is ringed on its channel, whole: round the row, the ring lay
                // under the column and past the window, two lines of it left.
                await rowOf(first.name ?? '').focus();
                await page.keyboard.press('ArrowDown');
                const ringed = guide
                    .locator('app-epg-guide-row')
                    .filter({ hasText: second.name ?? '' });
                await expect(ringed).toHaveClass(/is-focused/);
                await expect(
                    guide.locator('app-epg-guide-row.is-focused')
                ).toHaveCount(1);
                await expect
                    .poll(() =>
                        ringed.evaluate((row) => ({
                            row: getComputedStyle(row).boxShadow,
                            channel: /inset/.test(
                                getComputedStyle(
                                    row.querySelector(
                                        '.epg-guide-row__channel'
                                    ) as Element
                                ).boxShadow
                            ),
                        }))
                    )
                    .toEqual({ row: 'none', channel: true });
                // Where the two scroll bars meet stays dark (it was white), in a
                // window too low for the rows.
                await page.setViewportSize({ width: 1600, height: 560 });
                await expect
                    .poll(() =>
                        scrollCornerInk(
                            page,
                            guide.locator('.epg-guide__viewport')
                        )
                    )
                    .toBeLessThan(80);
                await page.setViewportSize({ width: 1600, height: 1000 });

                // A channel's name: the rows so named stay, the count says so.
                await field.fill(second.name ?? '');
                await expect(rowOf(second.name ?? '')).toBeVisible();
                await expect(rowOf(first.name ?? '')).toHaveCount(0);
                await expect(label.locator('.guide-toolbar__count')).toHaveText(
                    `${named(second.name ?? '').length} / ${live.items.length}`
                );

                // A programme's title: its hit hangs below the bar, and the
                // channels, none of them named so, give way to « no channel ».
                const lane = await scrollLaneBy(
                    page,
                    awayFromNow((await measure(page)).now as number)
                );
                await field.fill(title);
                const hit = guide
                    .getByRole('listbox')
                    .getByRole('option')
                    .filter({ hasText: title })
                    .first();
                await expect(hit).toBeVisible();
                await expect(hit).toContainText(owner);
                await expect(rowOf(owner)).toHaveCount(0);
                // Under its field, in the app's own dark shadow (it stood at the
                // bar's end, in a light glow).
                const panel = guide.locator('.epg-guide__search-results');
                const panelBox = await panel.boundingBox();
                const fieldBox = await label.boundingBox();
                expect(Math.round(panelBox?.x ?? 0)).toBe(
                    Math.round(fieldBox?.x ?? -1)
                );
                expect(panelBox?.y).toBeGreaterThanOrEqual(
                    (fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)
                );
                await expect(panel).toHaveCSS(
                    'box-shadow',
                    'rgba(0, 0, 0, 0.6) 0px 24px 70px 0px'
                );
                await page.mouse.move(8, 990);
                await page.screenshot({
                    path: test.info().outputPath('guide-champ-resultat.png'),
                });
                // Seen in the app on 26 Dec 2026 at 16:55: without a channel,
                // the lane went back to midnight and stayed there. It keeps its
                // time, the message in the window's middle, no line across it.
                await expectKept(page, lane);
                await expect
                    .poll(() =>
                        guide
                            .locator('.epg-guide__no-rows p')
                            .evaluate((words) => {
                                const viewport = words.closest(
                                    '.epg-guide__viewport'
                                ) as HTMLElement;
                                const box = words.getBoundingClientRect();
                                return Math.abs(
                                    box.x +
                                        box.width / 2 -
                                        viewport.getBoundingClientRect().x -
                                        viewport.clientWidth / 2
                                );
                            })
                    )
                    .toBeLessThanOrEqual(1);
                await expect(guide.locator('.epg-guide__now-line')).toHaveCount(
                    0
                );

                // The hit's channel was hidden by the words: the field empties,
                // the row comes back focused and the programme opens on it —
                // beside the image since C65 A (4), no longer in a dialog.
                await hit.click();
                await expect(field).toHaveValue('');
                await expect(guide.getByRole('listbox')).toHaveCount(0);
                const sheet = page.locator('app-epg-guide-now-playing');
                const closeSheet = sheet.getByRole('button', {
                    name: /^Close details/,
                });
                await expect(sheet.locator('.now-playing__title')).toHaveText(
                    title
                );
                await expect(closeSheet).toBeVisible();
                await expect(
                    page.locator('app-epg-item-description')
                ).toHaveCount(0);
                await expect(rowOf(owner)).toBeVisible();
                await expectKept(page, lane);
                await expect(rowOf(owner)).toHaveAttribute('tabindex', '0');
                await page.keyboard.press('Escape');
                await expect(closeSheet).toHaveCount(0);
                await expect(guide).toBeVisible();

                // Escape in the field empties it, then lets the guide close.
                await field.fill(second.name ?? '');
                await expect(rowOf(first.name ?? '')).toHaveCount(0);
                await field.press('Escape');
                await expect(field).toHaveValue('');
                await expect(rowOf(first.name ?? '')).toBeVisible();

                // Emptied, one more Escape leaves it, and the next closes the
                // guide.
                await page.keyboard.press('Escape');
                await expect(field).not.toBeFocused();
                await expect(guide).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(guide).toHaveCount(0);
            });

            await test.step('a span fits into the lane, keeps the time in place and is remembered', async () => {
                const spans = guide.getByRole('group', {
                    name: 'Time span shown',
                });
                const span = (name: string) =>
                    spans.getByRole('button', { name, exact: true });
                await shortcut.click();
                await expect(firstRow).toBeVisible();

                // The slider is gone; the three spans sit in its place, 2 h 30
                // pressed, and the guide opens on « now » a third into the lane.
                await expect(guide.locator('input[type="range"]')).toHaveCount(
                    0
                );
                await expect(spans.getByRole('button')).toHaveText([
                    '1h',
                    '2h30',
                    '5h',
                ]);
                await expect(span('2h30')).toHaveAttribute(
                    'aria-pressed',
                    'true'
                );
                await expect(span('1h')).toHaveAttribute(
                    'aria-pressed',
                    'false'
                );
                // Drawn as the maquette's pill, measured there at 18:22
                // (`notes/fenetre-5-c65/maquette-duree.json`); the words' width
                // follows the language and the font (choice C85), so not it.
                await expect.poll(() => pillLook(spans)).toEqual(MAQUETTE_PILL);
                const opened = await expectSpan(page, 2.5);
                expect(opened.now).not.toBeNull();
                await expectThirdAt(page, nowThird(opened.now as number, 2.5));
                await page.mouse.move(8, 990);
                await bar.screenshot({
                    path: test.info().outputPath('guide-barre-2h30.png'),
                });
                await page.screenshot({
                    path: test.info().outputPath('guide-2h30.png'),
                });

                // « Now » in the lane but off its third — as just after midnight,
                // where the lane starts at 00:00 —, so keeping the third would
                // lose it: 1 h, 5 h and 2 h 30 keep it where it is on screen.
                const shifted =
                    opened.held || opened.scrollLeft <= 1
                        ? opened
                        : await scrollLaneBy(page, -opened.hours / 3);
                expect(shifted.nowInLane).not.toBeNull();
                await span('1h').click();
                await expect(span('1h')).toHaveAttribute(
                    'aria-pressed',
                    'true'
                );
                await expect(span('2h30')).toHaveAttribute(
                    'aria-pressed',
                    'false'
                );
                const one = await expectSpan(page, 1);
                expect(one.zoom).toBeGreaterThan(opened.zoom * 2);
                const nowOne = await expectKept(page, shifted);
                await span('5h').click();
                await expectSpan(page, 5);
                const nowFive = await expectKept(page, nowOne);
                await span('2h30').click();
                await expectSpan(page, 2.5);
                const back = await expectKept(page, nowFive);

                // Away from « now », so a jump back could not pass for a kept time:
                // the lane's middle stays in the middle.
                const away = await scrollLaneBy(
                    page,
                    awayFromNow(back.now as number)
                );
                expect(away.nowInLane).toBeNull();

                await span('1h').click();
                await expect(span('1h')).toHaveAttribute(
                    'aria-pressed',
                    'true'
                );
                await expectSpan(page, 1);
                await expectKept(page, away);

                await span('5h').click();
                await expect(span('5h')).toHaveAttribute(
                    'aria-pressed',
                    'true'
                );
                await expectSpan(page, 5);
                await expectKept(page, away);
                await page.mouse.move(8, 990);
                await page.screenshot({
                    path: test.info().outputPath('guide-5h.png'),
                });

                // Closed and reopened: 5 h kept, the guide back on « now ».
                await firstRow.press('Escape');
                await expect(guide).toHaveCount(0);
                await shortcut.click();
                await expect(firstRow).toBeVisible();
                await expect(span('5h')).toHaveAttribute(
                    'aria-pressed',
                    'true'
                );
                const reopened = await expectSpan(page, 5);
                expect(reopened.now).not.toBeNull();
                await expectThirdAt(page, nowThird(reopened.now as number, 5));

                // A narrower window: still 5 h across the narrower lane, and what
                // the lane kept stays (« now » if it is still in it, else the
                // middle).
                const awayAgain = await scrollLaneBy(
                    page,
                    awayFromNow(reopened.now as number)
                );
                await page.setViewportSize({ width: 1200, height: 1000 });
                await expect
                    .poll(async () => (await measure(page)).lane)
                    .toBeLessThan(awayAgain.lane - 200);
                const narrow = await expectSpan(page, 5);
                expect(narrow.zoom).toBeLessThan(awayAgain.zoom);
                await expectKept(page, awayAgain);
            });

            await test.step('the dashboard: every icon button svg has its icon box', async () => {
                // The dashboard: the recent channel's card and its « ⋮ » (18px).
                await page.keyboard.press('Escape');
                await expect(guide).toHaveCount(0);
                await page.setViewportSize({ width: 1600, height: 1000 });
                await goToDashboard(page);
                const actions = page.locator(
                    `[data-test-id="${RECENT_LIVE}-card-actions"]`
                );
                await expect(actions.first()).toBeVisible({ timeout: 20_000 });
                const onDashboard = await iconLooks(page);
                expect(
                    onDashboard.some(
                        (look) => look.button === `${RECENT_LIVE}-card-actions`
                    )
                ).toBe(true);
                expect(
                    onDashboard.filter((look) => look.svg !== look.icon)
                ).toEqual([]);
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
