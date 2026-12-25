// THROWAWAY (window 8, 25 Dec 2026), never on master: one picture of the TV guide, the same on the app before and after 5-GUIDE-MOLETTE-PAS-MESUREE-F4.
import type { APIRequestContext, Page } from '@playwright/test';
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
import { noonTimezone } from './epg-guide.helpers';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';


const credentials = { username: 'epg', password: 'epg' };

/**
 * How far the chosen chip's start goes under the channel column. Comfortable
 * rows set their words at the chip's start: 100px is enough to hide them.
 * Compact rows centre them in the chip (IPTVnator's own, `7d1503fd3`: a row
 * chip that keeps `justify-content: center`): half the chip puts their
 * centred place under the column.
 */
const hiddenFor = (density: 'comfortable' | 'compact', width: number) =>
    density === 'comfortable' ? 100 : Math.round(width / 2);

interface Box {
    readonly left: number;
    readonly right: number;
}

interface CutLook {
    readonly column: number;
    readonly block: Box;
    readonly title: Box;
    readonly time: Box;
    readonly marker: string;
}

/**
 * Picks the widest programme of the first rows, scrolls the lane so its start
 * hides under the channel column (hiddenFor), and names it by its row and
 * title so a re-render does not lose it.
 */
async function cutWidestProgramme(
    page: Page,
    density: 'comfortable' | 'compact',
    hiddenPx?: number
) {
    const widest = await page.evaluate(() =>
        Math.max(
            ...[...document.querySelectorAll<HTMLElement>('app-epg-guide-row')]
                .slice(0, 6)
                .flatMap((row) => [
                    ...row.querySelectorAll<HTMLElement>(
                        '.epg-guide-row__block[data-tier="wide"]'
                    ),
                ])
                .map((block) => block.getBoundingClientRect().width)
        )
    );
    const hidden = hiddenPx ?? hiddenFor(density, widest);
    const chosen = await page.evaluate((hidden) => {
        const viewport = document.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        const rows = [
            ...document.querySelectorAll<HTMLElement>('app-epg-guide-row'),
        ].slice(0, 6);
        let best: { row: number; title: string; width: number } | null = null;
        rows.forEach((row, index) => {
            for (const block of row.querySelectorAll<HTMLElement>(
                '.epg-guide-row__block[data-tier="wide"]'
            )) {
                const width = block.getBoundingClientRect().width;
                if (!best || width > best.width) {
                    best = {
                        row: index,
                        title: block.getAttribute('aria-label') ?? '',
                        width,
                    };
                }
            }
        });
        if (!best) {
            throw new Error('no wide programme in the first rows');
        }
        const chosen = best as { row: number; title: string; width: number };
        const row = rows[chosen.row];
        const block = [
            ...row.querySelectorAll<HTMLElement>('.epg-guide-row__block'),
        ].find(
            (element) => element.getAttribute('aria-label') === chosen.title
        );
        const column = row
            .querySelector('.epg-guide-row__channel-cell')
            ?.getBoundingClientRect().right;
        if (!block || column === undefined) {
            throw new Error('the chosen programme or its column is gone');
        }
        viewport.scrollTo({
            left:
                viewport.scrollLeft +
                block.getBoundingClientRect().left -
                (column - hidden),
            behavior: 'instant',
        });
        return chosen;
    }, hidden);
    return { ...chosen, hidden };
}

function lookOf(page: Page, row: number, title: string) {
    return page.evaluate(
        ({ rowIndex, name }): CutLook => {
            const rowElement =
                document.querySelectorAll<HTMLElement>('app-epg-guide-row')[
                    rowIndex
                ];
            const block = [
                ...rowElement.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block'
                ),
            ].find((element) => element.getAttribute('aria-label') === name);
            if (!block) {
                throw new Error(`« ${name} » is gone`);
            }
            const box = (element: Element | null): Box => {
                const rect = element?.getBoundingClientRect();
                return {
                    left: Math.round(rect?.left ?? -1),
                    right: Math.round(rect?.right ?? -1),
                };
            };
            const time = block.querySelector('.epg-guide-row__time');
            return {
                column: Math.round(
                    rowElement
                        .querySelector('.epg-guide-row__channel-cell')
                        ?.getBoundingClientRect().right ?? -1
                ),
                block: box(block),
                title: box(block.querySelector('.epg-guide-row__title')),
                time: box(time),
                marker: time
                    ? getComputedStyle(time, '::before').content
                    : 'missing',
            };
        },
        { rowIndex: row, name: title }
    );
}


/** The guide open on the synthetic portal's category, its programmes drawn. */
async function openGuide(
    page: Page,
    request: APIRequestContext
): Promise<void> {
    const fixture = await fetchXtreamEpgFixture(request, credentials);
    const live = await fetchXtreamLiveFixture(request, credentials);
    const guide = page.locator('app-epg-guide');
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
    await page.getByTestId('xtream-epg-guide').click();
    await expect(
        guide.getByRole('button', {
            name: live.items[0].name,
            exact: true,
        })
    ).toBeVisible();
    await expect(
        guide.locator('.epg-guide-row__block[data-tier="wide"]').first()
    ).toBeVisible({ timeout: 20_000 });
}


test('one picture of the TV guide, compact rows, a programme begun just before the lane', async ({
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
    try {
        await openGuide(page, request);
        await guide
            .getByRole('button', { name: 'Display', exact: true })
            .click();
        const compact = page.getByRole('menuitemcheckbox', {
            name: 'Compact rows',
        });
        await compact.click();
        await expect(compact).toHaveAttribute('aria-checked', 'true');
        await expect(async () => {
            if (await compact.count()) await page.keyboard.press('Escape');
            await expect(compact).toHaveCount(0, { timeout: 500 });
        }).toPass();
        await expect(guide).toBeVisible();
        const begun = await cutWidestProgramme(page, 'compact', 40);
        const lane = page.locator('.epg-guide__viewport');
        await lane.dispatchEvent('scroll');
        await lane.dispatchEvent('scroll');
        await page.mouse.move(1, 1);
        await page.waitForTimeout(1500);
        const look = await lookOf(page, begun.row, begun.title);
        console.log(JSON.stringify({ begun, look }));
        expect(look.title.left - look.column).toBeGreaterThan(12);
        const box = await lane.boundingBox();
        if (!box) throw new Error('no lane');
        await page.screenshot({
            path: test.info().outputPath('guide-photo.png'),
            clip: { x: 0, y: Math.max(0, box.y - 60), width: 1000, height: 220 },
        });
    } finally {
        await closeElectronApp(app);
    }
});
