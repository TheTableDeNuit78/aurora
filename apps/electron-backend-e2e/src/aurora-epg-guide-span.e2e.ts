import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// C65 A (1) (Hugo, 18 Nov 2026 at 12:55): the TV guide's zoom slider gives way
// to the maquette's « 1 h · 2 h 30 · 5 h » (`notes/maquettes-validees/
// guide-tv.html:197-199`, `:273`), 2 h 30 chosen: the chosen span fills the
// lane right of the channel column, as the maquette's ruler shows 20:30 →
// 23:00. Another span, or a resized window, keeps « now » where it is on
// screen while the lane shows it, else the lane's middle (seen in the exe on
// 20 Nov 2026 at 00:03: the time a third into the lane was kept, and « now »
// left it); the span is kept when the guide reopens.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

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
                'linear-gradient(120deg, rgb(106, 92, 255), rgb(157, 92, 255))',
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

test.describe('Aurora: the TV guide shows 1 h, 2 h 30 or 5 h (C65 A (1))', () => {
    test('fits the chosen span into the lane, keeps the time in place and remembers the span', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const live = await fetchXtreamLiveFixture(request, credentials);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const guide = page.locator('app-epg-guide');
        const spans = guide.getByRole('group', { name: 'Time span shown' });
        const span = (name: string) =>
            spans.getByRole('button', { name, exact: true });
        const shortcut = page.getByTestId('xtream-epg-guide');
        const firstRow = guide.getByRole('button', {
            name: live.items[0].name,
            exact: true,
        });
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Synthetic Guide Portal',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await channelItemByTitle(page, live.items[0].name ?? '')
                .first()
                .click();
            await shortcut.click();
            await expect(firstRow).toBeVisible();

            // The slider is gone; the three spans sit in its place, 2 h 30
            // pressed, and the guide opens on « now » a third into the lane.
            await expect(guide.locator('input[type="range"]')).toHaveCount(0);
            await expect(spans.getByRole('button')).toHaveText([
                '1h',
                '2h30',
                '5h',
            ]);
            await expect(span('2h30')).toHaveAttribute('aria-pressed', 'true');
            await expect(span('1h')).toHaveAttribute('aria-pressed', 'false');
            // Drawn as the maquette's pill, measured there at 18:22
            // (`notes/fenetre-5-c65/maquette-duree.json`); the words' width
            // follows the language and the font (choice C85), so not it.
            expect(await pillLook(spans)).toEqual(MAQUETTE_PILL);
            const opened = await expectSpan(page, 2.5);
            expect(opened.now).not.toBeNull();
            await expectThirdAt(page, nowThird(opened.now as number, 2.5));
            await page.mouse.move(8, 990);
            await guide.locator('.guide-toolbar').screenshot({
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
            await expect(span('1h')).toHaveAttribute('aria-pressed', 'true');
            await expect(span('2h30')).toHaveAttribute('aria-pressed', 'false');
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
            await expect(span('1h')).toHaveAttribute('aria-pressed', 'true');
            await expectSpan(page, 1);
            await expectKept(page, away);

            await span('5h').click();
            await expect(span('5h')).toHaveAttribute('aria-pressed', 'true');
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
            await expect(span('5h')).toHaveAttribute('aria-pressed', 'true');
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
        } finally {
            await closeElectronApp(app);
        }
    });
});
