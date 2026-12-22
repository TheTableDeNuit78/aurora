import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    interceptPwaProviderRequests,
    openSources,
    sourceRowByTitle,
} from './sources-pwa.helpers';
import { openAddPlaylist } from './workspace-bar.helpers';

test.use({ testIdAttribute: 'data-test-id' });
const firstGuide = 'https://epg.example.test/first.xml';
const nextGuide = 'https://epg.example.test/next.xml';
const playlistUrl = (enabled: boolean) =>
    `https://provider.example.test/channels-${enabled}.m3u`;
const raw = `#EXTM3U x-tvg-url="${firstGuide}"\n#EXTINF:-1,Channel\nhttps://media.example.test/live`;

async function allStored(page: Page) {
    return page.evaluate(
        () =>
            new Promise<
                {
                    _id: string;
                    autoImportEpg?: boolean;
                    detectedEpgUrls?: string[];
                    epgUrls?: string[];
                }[]
            >((resolve, reject) => {
                const request = indexedDB.open('iptvnator');
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                    const db = request.result;
                    const read = db
                        .transaction('playlists')
                        .objectStore('playlists')
                        .getAll();
                    read.onsuccess = () => {
                        db.close();
                        resolve(read.result);
                    };
                    read.onerror = () => {
                        db.close();
                        reject(read.error);
                    };
                };
            })
    );
}

async function openImport(page: Page) {
    await openAddPlaylist(page);
    return page.getByRole('dialog');
}

test('the EPG detected at import: kept or refused by URL, through a reload and a new detected source, then refused from a file and from raw text', async ({
    page,
}) => {
    test.setTimeout(90_000);
    // Each part adds its own playlist, and reads that one alone.
    const known: string[] = [];
    const stored = async (from: Page) =>
        (await allStored(from)).filter(({ _id }) => !known.includes(_id));
    await interceptPwaProviderRequests(page);
    let enabled = true;
    let title = '';
    let guide = firstGuide;
    let parseRequests = 0;
    let providerRequests = 0;
    page.on('request', (request) => {
        if (request.url().includes('/provider-targets')) providerRequests++;
    });
    await page.route('http://localhost:3000/parse**', (route) => {
        parseRequests++;
        return route.fulfill({
            json: {
                _id: `epg-import-url-${enabled}`,
                title,
                filename: title,
                count: 1,
                url: playlistUrl(enabled),
                autoRefresh: false,
                importDate: new Date().toISOString(),
                lastUsage: '',
                favorites: [],
                playlist: {
                    header: { raw: `#EXTM3U x-tvg-url="${guide}"` },
                    items: [
                        {
                            name: 'Channel',
                            url: 'https://media.example.test/live',
                        },
                    ],
                },
                detectedEpgUrls: [guide],
                epgUrls: [guide],
            },
        });
    });

    for (const choice of [true, false]) {
        await test.step(`URL import EPG=${choice} persists through reload and a new detected source`, async () => {
            enabled = choice;
            title = `EPG URL ${choice}`;
            guide = firstGuide;
            parseRequests = 0;
            providerRequests = 0;
            await page.goto('/workspace/sources');
            const dialog = await openImport(page);
            const checkbox = dialog
                .getByTestId('m3u-import-epg')
                .getByRole('checkbox');
            await expect(checkbox).toBeChecked();
            await checkbox.setChecked(enabled);
            await dialog
                .getByRole('textbox', { name: /Playlist URL/ })
                .fill(playlistUrl(enabled));
            await dialog
                .getByRole('textbox', { name: 'Playlist title' })
                .fill(title);
            // Method switches retain the choice and do not inspect the remote playlist.
            await dialog
                .getByRole('radio', { name: 'Xtream credentials', exact: true })
                .click();
            await expect(checkbox).toHaveCount(0);
            await dialog
                .getByRole('radio', { name: 'M3U URL', exact: true })
                .click();
            await expect(checkbox).toBeChecked({ checked: enabled });
            expect(parseRequests).toBe(0);
            expect(providerRequests).toBe(0);
            await dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click();
            await expect(dialog).toBeHidden();
            await expect
                .poll(async () => (await stored(page))[0]?.detectedEpgUrls)
                .toEqual([firstGuide]);
            expect((await stored(page))[0]?.epgUrls).toEqual(
                enabled ? [firstGuide] : []
            );
            expect(parseRequests).toBe(1);

            await openSources(page);
            await page.reload();
            guide = nextGuide;
            const row = sourceRowByTitle(page, title);
            await row.hover();
            await row.locator('.source-row__refresh').click();
            await expect
                .poll(async () => (await stored(page))[0]?.detectedEpgUrls)
                .toEqual([nextGuide]);
            expect((await stored(page))[0]?.epgUrls).toEqual(
                enabled ? [nextGuide] : []
            );
            if (!enabled)
                expect((await stored(page))[0]?.autoImportEpg).toBe(false);
            expect(parseRequests).toBe(2);

            const reopened = await openImport(page);
            await expect(
                reopened.getByTestId('m3u-import-epg').getByRole('checkbox')
            ).toBeChecked();
            known.push(...(await stored(page)).map(({ _id }) => _id));
        });
    }

    for (const method of ['M3U file', 'Raw m3u text']) {
        await test.step(`${method} retains detected EPG without enabling it when unchecked`, async () => {
            await page.goto('/workspace/sources');
            const dialog = await openImport(page);
            await dialog
                .getByRole('radio', { name: method, exact: true })
                .click();
            await dialog
                .getByTestId('m3u-import-epg')
                .getByRole('checkbox')
                .uncheck();
            if (method === 'M3U file') {
                await dialog.locator('input[type=file]').setInputFiles({
                    name: 'epg-option.m3u',
                    mimeType: 'audio/x-mpegurl',
                    buffer: Buffer.from(raw),
                });
            } else {
                await dialog.locator('textarea').fill(raw);
            }
            await dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click();
            await expect(dialog).toBeHidden();
            await expect
                .poll(async () => (await stored(page))[0]?.autoImportEpg)
                .toBe(false);
            expect((await stored(page))[0]?.detectedEpgUrls).toEqual([
                firstGuide,
            ]);
            expect((await stored(page))[0]?.epgUrls).toEqual([]);
            known.push(...(await stored(page)).map(({ _id }) => _id));
        });
    }
});
