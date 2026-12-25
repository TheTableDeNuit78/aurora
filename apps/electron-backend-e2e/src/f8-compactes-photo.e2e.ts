// THROWAWAY (window 8, 25 Dec 2026), never on master: one picture of the TV guide's compact rows, the same on the app before and after 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8.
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


interface Box {
    readonly left: number;
    readonly right: number;
}

interface CutLook {
    readonly column: number;
    /** Where the visible lane ends, its scrollbar aside. */
    readonly end: number;
    readonly block: Box;
    readonly title: Box;
    readonly time: Box;
    readonly marker: string;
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
            const viewport = document.querySelector(
                '.epg-guide__viewport'
            ) as HTMLElement;
            return {
                end: Math.round(
                    viewport.getBoundingClientRect().left + viewport.clientWidth
                ),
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


test('one picture of the TV guide, compact rows, two long programmes whose middle is out of the lane', async ({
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
        const LONGUES = ['Grand marathon du cinéma', 'Soirée spéciale'];
        const lane = page.locator('.epg-guide__viewport');
        await expect(
            lane.locator(`.epg-guide-row__block[aria-label="${LONGUES[0]}"]`)
        ).toHaveCount(1, { timeout: 20_000 });
        // The middle of the longest one 200px past the lane's end.
        await lane.evaluate((vue, titre) => {
            const bloc = vue.querySelector(
                `.epg-guide-row__block[aria-label="${titre}"]`
            );
            if (!bloc) throw new Error(`« ${titre} » is gone`);
            const { left, right } = bloc.getBoundingClientRect();
            const bout = vue.getBoundingClientRect().left + vue.clientWidth;
            vue.scrollTo({
                left: vue.scrollLeft + (left + right) / 2 - (bout + 200),
                behavior: 'instant',
            });
        }, LONGUES[0]);
        await lane.dispatchEvent('scroll');
        await lane.dispatchEvent('scroll');
        await page.mouse.move(1, 1);
        await page.waitForTimeout(1500);
        const vues = [];
        for (const titre of LONGUES) {
            const rangee = await page.evaluate(
                (nom) =>
                    [...document.querySelectorAll('app-epg-guide-row')].findIndex(
                        (row) =>
                            row.querySelector(
                                `.epg-guide-row__block[aria-label="${nom}"]`
                            )
                    ),
                titre
            );
            const vue = await lookOf(page, rangee, titre);
            vues.push({ titre, ...vue });
        }
        console.log(JSON.stringify(vues));
        const box = await lane.boundingBox();
        if (!box) throw new Error('no lane');
        await page.screenshot({
            path: test.info().outputPath('compactes-photo.png'),
            clip: { x: 0, y: Math.max(0, box.y - 60), width: 1600, height: 260 },
        });
        // What the picture must show: one goes on past both edges, the other
        // starts in view; the first letter and the last of each title read.
        expect(vues[0].block.left).toBeLessThan(vues[0].column);
        expect(vues[1].block.left).toBeGreaterThan(vues[1].column);
        for (const { block, end } of vues) {
            expect((block.left + block.right) / 2).toBeGreaterThan(end);
        }
        const lus = vues.map(
            ({ column, end, title }) => title.left > column && title.right < end
        );
        expect(lus).toEqual([true, true]);
    } finally {
        await closeElectronApp(app);
    }
});
