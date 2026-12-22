import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    expect,
    fillWorkspaceSearch,
    importM3uPlaylistFromNativeDialog,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openOldAddress,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForM3uCatalog,
    waitForXtreamWorkspaceReady,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

const channelTitle = 'Orbite Basse Live';
const term = 'Orbite';
/** The bar's loupe: the only search field left (R3, C215 a). */
const barSearchFieldSelector =
    'app-workspace-shell-header .search-field input[type="search"]';

/** Tomorrow at hh:mm, local time: always ahead of the guide's import. */
function tomorrowAt(hours: number, minutes = 0): Date {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(hours, minutes, 0, 0);
    return date;
}

function xmltvDate(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(
        date.getUTCDate()
    )}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}00 +0000`;
}

/** The mock-up's evening (recherche.html:142-146), and what it leaves out. */
function eveningGuide(): string {
    const programme = (
        channel: string,
        title: string,
        start: Date,
        minutes: number
    ) =>
        `  <programme start="${xmltvDate(start)}" stop="${xmltvDate(
            new Date(start.getTime() + minutes * 60_000)
        )}" channel="${channel}"><title>${title}</title></programme>`;
    const afterMidnight = tomorrowAt(23, 59);
    afterMidnight.setMinutes(afterMidnight.getMinutes() + 21);
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<tv>',
        '  <channel id="cine-rivage"><display-name>Ciné Rivage</display-name></channel>',
        '  <channel id="onde-7"><display-name>Onde 7</display-name></channel>',
        '  <channel id="hors-favoris"><display-name>Hors favoris</display-name></channel>',
        // Already on when the page opens at 19:05.
        programme('cine-rivage', 'Déjà commencé', tomorrowAt(18, 30), 90),
        programme('cine-rivage', 'Trois Lunes', tomorrowAt(21, 5), 100),
        programme('cine-rivage', 'Le Bal des Lucioles', tomorrowAt(23, 15), 90),
        programme('onde-7', 'Les Cartographes', tomorrowAt(22, 40), 60),
        // A fourth of the evening: three lines only.
        programme('onde-7', 'Dernier Verre', tomorrowAt(23, 50), 30),
        // The next day.
        programme('onde-7', 'Après minuit', afterMidnight, 60),
        // Not a favourite.
        programme('hors-favoris', 'Pas pour toi', tomorrowAt(20), 60),
        '</tv>',
        '',
    ].join('\n');
}

/**
 * R3 (Hugo, 29 Nov 2026 at 20:42 and 20:48, C215 a): the global search page
 * left the app, « je veux pas qu'on retombe par pur hasard dessus ». With an
 * M3U list alone — no account, so no account search —, its old address leads
 * to the home page, the term dropped, and nothing of the page is left.
 */
test('@electron the old global search address leads an M3U list to the home page', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        const filePath = writeTemporaryM3uFile(dataDir, 'idee-3.m3u', [
            { name: channelTitle, url: 'https://media.example.test/live.m3u8' },
        ]);
        await importM3uPlaylistFromNativeDialog(app, filePath);
        await waitForM3uCatalog(page);

        await openOldAddress(page, `/workspace/search?q=${term}`);
        await expect(page).toHaveURL(/\/workspace\/dashboard$/);
        await expect(page.locator('app-global-search-results')).toHaveCount(0);
        await expect(page.locator('app-search-before-typing')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * An Xtream account with two films begun: its four doors, « À reprendre »
 * with each film's track and what is left, and the picture laid beside the
 * mockup's 1280 × 800 frame (`recherche-1280.png` in the test's output).
 */
test('@electron @xtream the Search page before typing: what was begun, and the four doors', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const playlistId = xtreamPlaylistIdFromUrl(page.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');
        const titles = await page.evaluate(async (id) => {
            const films = (await window.electron.dbGetContent(id, 'movie'))
                .slice(0, 2)
                .reverse();
            if (films.length < 2) throw new Error('Mock catalog too small');
            const begun = [120, 3600];
            for (const [index, film] of films.entries()) {
                await window.electron.dbAddRecentItem(film.id, id);
                await window.electron.dbSavePlaybackPosition(id, {
                    contentXtreamId: film.xtream_id,
                    contentType: 'vod',
                    positionSeconds: begun[index],
                    durationSeconds: 7200,
                });
                // Two distinct `viewed_at`, so the order is the one written.
                await new Promise((done) => setTimeout(done, 30));
            }
            localStorage.setItem(
                'aurora-recent-searches',
                JSON.stringify(['Orbite', 'Trois Lunes'])
            );
            // The most recent first, as « À reprendre » lists them.
            return films.map((film) => film.title).reverse();
        }, playlistId);

        // The old global search address (R3, C215 a): the account's own
        // search, on its start.
        await openOldAddress(page, '/workspace/search');
        await expect(page).toHaveURL(
            new RegExp(`/workspace/xtreams/${playlistId}/search$`)
        );
        await expect(page.locator('app-global-search-results')).toHaveCount(0);
        const before = page.locator('app-search-before-typing');

        await expect(before.locator('.famille')).toHaveText([
            /Movies\s*from your provider/,
            /Series\s*from your provider/,
            /Channels and guide\s*live and tonight/,
            /On disk\s*nothing yet/,
        ]);
        await expect(
            before.locator('[data-test-id="recent-search"]')
        ).toHaveText(['Orbite', 'Trois Lunes']);

        const rows = before.locator('[data-test-id="search-resume-row"]');
        await expect(rows).toHaveCount(2);
        await expect(rows.locator('.ligne__titre')).toHaveText(titles);
        await expect(rows.locator('.ligne__reste')).toHaveText([
            '1h left',
            '1h 58m left',
        ]);
        await expect(rows.nth(0).locator('.piste > span')).toHaveAttribute(
            'style',
            /width: 50%/
        );

        await page.setViewportSize({ width: 1280, height: 800 });
        await page.locator(barSearchFieldSelector).blur();
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('recherche-1280.png'),
        });

        // A row opens the film's page, as the home page's « Reprendre » does
        // (the history's detail handoff, issue #1441).
        await rows.nth(0).click();
        await expect(page).toHaveURL(/\/workspace\/global-recent/);
        await expect(page.locator('app-content-hero')).toContainText(titles[0]);

        // From any page, the old address with a term: the account's search,
        // the term kept, in the loupe.
        await openOldAddress(page, '/workspace/search?q=Orbite');
        await expect(page).toHaveURL(
            (url) =>
                url.pathname.endsWith(`/workspace/xtreams/${playlistId}/search`) &&
                url.searchParams.get('q') === 'Orbite'
        );
        await expect(page.locator(barSearchFieldSelector)).toHaveValue('Orbite');
        await expect(page.locator('app-global-search-results')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * C218 a (Hugo, 29 Nov 2026 at 23:20: « choix 218. A »): « Avant même de
 * taper » on the account's search — Enter in the bar's loupe with nothing
 * typed opens it; from the first word the results take its place; a search
 * that stays two seconds becomes a last search, and its pill types it again
 * in the loupe.
 */
test('@electron @xtream the loupe’s page before typing: Enter opens it, the first word replaces it', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const playlistId = xtreamPlaylistIdFromUrl(page.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');
        // A word of the mock catalog's first film, the search to type.
        const word = await page.evaluate(async (id) => {
            const [film] = await window.electron.dbGetContent(id, 'movie');
            const found = (film?.title ?? '')
                .split(/\s+/)
                .find((part) => /^[\p{L}\p{N}]{4,}$/u.test(part));
            if (!found) throw new Error('No searchable word in the mock film');
            localStorage.setItem(
                'aurora-recent-searches',
                JSON.stringify(['Trois Lunes'])
            );
            return found;
        }, playlistId);

        const bar = page.locator(
            'app-workspace-shell-header .search-field input[type="search"]'
        );
        // Enter with nothing typed: the account's search, on its start.
        await fillWorkspaceSearch(page, '', { submit: true });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        const before = page.locator('app-search-before-typing');
        await expect(before.locator('.famille')).toHaveText([
            /Movies\s*from your provider/,
            /Series\s*from your provider/,
            /Channels and guide\s*live and tonight/,
            /On disk\s*nothing yet/,
        ]);
        const pills = before.locator('[data-test-id="recent-search"]');
        await expect(pills).toHaveText(['Trois Lunes']);
        // Its place, never the generic « nothing searched » message.
        await expect(page.locator('app-search-layout app-empty-state')).toHaveCount(
            0
        );
        await page.screenshot({
            path: test.info().outputPath('loupe-avant-de-taper.png'),
        });

        // The first word: the results take its place.
        await fillWorkspaceSearch(page, word);
        await expect(page).toHaveURL(
            (url) => url.searchParams.get('q') === word
        );
        await expect(before).toHaveCount(0);
        await expect(
            page.locator('app-search-layout app-content-card').first()
        ).toBeVisible();
        // Two seconds on screen: a last search, the newest first.
        await expect
            .poll(
                () =>
                    page.evaluate(() =>
                        localStorage.getItem('aurora-recent-searches')
                    ),
                { timeout: 8000 }
            )
            .toBe(JSON.stringify([word, 'Trois Lunes']));

        // Emptied, the start comes back, with the new pill.
        await fillWorkspaceSearch(page, '');
        await expect(pills).toHaveText([word, 'Trois Lunes']);

        // A pill clicked is typed in the loupe, and searched.
        await pills.nth(1).locator('.recente__terme').click();
        await expect(bar).toHaveValue('Trois Lunes');
        await expect(page).toHaveURL(
            (url) => url.searchParams.get('q') === 'Trois Lunes'
        );
        await expect(before).toHaveCount(0);

        // Its × takes a last search away, for good (checked on the global
        // page before it left the app, R3).
        await fillWorkspaceSearch(page, '');
        await expect(pills).toHaveCount(2);
        await pills
            .filter({ hasText: word })
            .locator('[data-test-id="recent-search-remove"]')
            .click();
        await expect(pills).toHaveText(['Trois Lunes']);
        expect(
            await page.evaluate(() =>
                localStorage.getItem('aurora-recent-searches')
            )
        ).toBe(JSON.stringify(['Trois Lunes']));
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * « Ce soir à la télé, de tes favoris » (recherche.html:140-147): an M3U
 * list and its guide, two channels in the favourites, the page opened at
 * 19:05. The three programmes to come that evening on the favourites, the
 * soonest first, with « in 2 h »; and the picture beside the mock-up's frame
 * (`recherche-ce-soir-1280.png` in the test's output). The global search
 * page left the app (R3, C215 a): the start is the loupe's (C218 a), on an
 * Xtream account, and reads the same favourites, whichever list they are in.
 */
test('@electron @epg @xtream the loupe’s page before typing: tonight on TV, from the favourites', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const guide = await createMutableTextServer(eveningGuide(), {
        contentType: 'application/xml; charset=utf-8',
        resourcePath: '/ce-soir.xml',
    });
    const playlist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'FR - CINÉ RIVAGE HD',
                tvgId: 'cine-rivage',
                url: 'https://example.com/live/cine-rivage.m3u8',
            },
            {
                name: 'FR - ONDE 7 HEVC',
                tvgId: 'onde-7',
                url: 'https://example.com/live/onde-7.m3u8',
            },
            {
                name: 'FR - HORS FAVORIS',
                tvgId: 'hors-favoris',
                url: 'https://example.com/live/hors-favoris.m3u8',
            },
        ]).replace('#EXTM3U', `#EXTM3U x-tvg-url="${guide.resourceUrl}"`),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/ce-soir.m3u',
        }
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.route('https://example.com/**', (route) => route.abort());
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await expect(
            page.locator('.epg-progress-panel .import-item.status-complete')
        ).toHaveCount(1, { timeout: 30_000 });
        // IPTVnator's import panel, done: closed, it no longer covers the
        // doors in the picture.
        await page.locator('.epg-progress-panel .dismiss-all-btn').click();
        await expect(
            page.locator('.epg-progress-panel .dismiss-all-btn')
        ).toBeHidden();
        await openWorkspaceSection(page, 'Live TV');
        await toggleFavoriteForChannel(page, 'FR - CINÉ RIVAGE HD');
        await toggleFavoriteForChannel(page, 'FR - ONDE 7 HEVC');
        // An account, for its search: Enter in the bar's loupe opens it.
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);

        // The page opens at 19:05 on the guide's evening.
        await page.clock.setFixedTime(tomorrowAt(19, 5));
        await fillWorkspaceSearch(page, '', { submit: true });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        const before = page.locator('app-search-before-typing');
        const tonight = before.locator('.colonne--soir');

        await expect(tonight.locator('.rang')).toHaveText(
            /Tonight on TV, from your favourites\s*3/
        );
        const rows = tonight.locator('[data-test-id="search-tonight-row"]');
        await expect(rows.locator('.ligne__titre')).toHaveText(
            ['Trois Lunes', 'Les Cartographes', 'Le Bal des Lucioles'],
            { timeout: 20_000 }
        );
        await expect(rows.locator('.ligne__texte .meta')).toHaveText([
            'FR - CINÉ RIVAGE HD · in your favourites',
            'FR - ONDE 7 HEVC · in your favourites',
            'FR - CINÉ RIVAGE HD · in your favourites',
        ]);
        await expect(rows.locator('.soir__heure')).toHaveText([
            '21:05',
            '22:40',
            '23:15',
        ]);
        await expect(rows.locator('.soir__quand .meta')).toHaveText([
            'in 2 h',
            'in 3 h 35',
            'in 4 h 10',
        ]);
        // Direct's letters in the channel's slot (no logo in this list).
        await expect(rows.locator('.logo-chaine')).toHaveText([
            'CI',
            'ON7',
            'CI',
        ]);
        // Nothing was begun: the evening takes the whole width.
        await expect(before.locator('.colonne--reprendre')).toHaveCount(0);

        await page.setViewportSize({ width: 1280, height: 800 });
        await page.locator(barSearchFieldSelector).blur();
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('recherche-ce-soir-1280.png'),
        });

        // A line opens its channel, as the home page's favourite card does.
        await rows.nth(0).click();
        await expect(page).not.toHaveURL(/\/search/);
        test.info().annotations.push({
            type: 'ligne du soir ouverte',
            description: page.url(),
        });
    } finally {
        await closeElectronApp(app);
        await playlist.close();
        await guide.close();
    }
});
