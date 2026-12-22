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
// C65 A (2) (Hugo, 18 Nov 2026 at 12:55): the TV guide's « Filter channels »
// and « Search programmes » give way to the maquette's one field, « Cherchez
// une émission ou une chaîne » (`notes/maquettes-validees/guide-tv.html:200-
// 201`, `:274`). Its words filter the channels by name and search the
// programmes, whose hits hang below the bar as before; a hit whose channel
// the words hide empties the field, then opens on its row.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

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

test.describe('Aurora: one TV guide field finds a programme or a channel (C65 A (2))', () => {
    test('filters the channels and searches the programmes with the same words', async ({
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
        const toolbar = guide.locator('.guide-toolbar');
        const field = toolbar.getByPlaceholder(
            'Search for a programme or a channel',
            { exact: true }
        );
        const shortcut = page.getByTestId('xtream-epg-guide');
        const [first, second] = live.items;
        const rowOf = (name: string) =>
            guide.getByRole('button', { name, exact: true });
        const owner = fixture.stream.name ?? '';
        const title = fixture.shortEpg[0].title;
        const named = (words: string) =>
            live.items.filter((item) =>
                (item.name ?? '').toLowerCase().includes(words.toLowerCase())
            );
        // The words below must pick their rows apart, or the test proves
        // nothing: the second name leaves the first out, the title every row.
        expect(named(second.name ?? '').map((item) => item.name)).not.toContain(
            first.name
        );
        expect(named(title)).toEqual([]);
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Synthetic Guide Portal',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await channelItemByTitle(page, first.name ?? '')
                .first()
                .click();
            await shortcut.click();
            await expect(rowOf(first.name ?? '')).toBeVisible();
            await expect(rowOf(second.name ?? '')).toBeVisible();

            // One field where there were two, drawn as the maquette's.
            await expect(toolbar.locator('input[type="text"]')).toHaveCount(1);
            await expect(field).toBeVisible();
            const label = toolbar.locator('.guide-toolbar__input');
            expect(await fieldLook(label)).toEqual(MAQUETTE_FIELD);
            await page.mouse.move(8, 990);
            await toolbar.screenshot({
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
            expect(
                await ringed.evaluate((row) => ({
                    row: getComputedStyle(row).boxShadow,
                    channel: /inset/.test(
                        getComputedStyle(
                            row.querySelector(
                                '.epg-guide-row__channel'
                            ) as Element
                        ).boxShadow
                    ),
                }))
            ).toEqual({ row: 'none', channel: true });
            // Where the two scroll bars meet stays dark (it was white), in a
            // window too low for the rows.
            await page.setViewportSize({ width: 1600, height: 560 });
            expect(
                await scrollCornerInk(
                    page,
                    guide.locator('.epg-guide__viewport')
                )
            ).toBeLessThan(80);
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
            expect(
                await panel.evaluate(
                    (element) => getComputedStyle(element).boxShadow
                )
            ).toBe('rgba(0, 0, 0, 0.6) 0px 24px 70px 0px');
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-champ-resultat.png'),
            });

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
            await expect(page.locator('app-epg-item-description')).toHaveCount(
                0
            );
            await expect(rowOf(owner)).toBeVisible();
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
        } finally {
            await closeElectronApp(app);
        }
    });
});
