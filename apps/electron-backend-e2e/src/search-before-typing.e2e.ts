import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { APIRequestContext, Locator } from '@playwright/test';
import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    fillWorkspaceSearch,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openOldAddress,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { guideImports, watchGuideImports } from './guide-imports.helpers';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

const PHOTOS = [
    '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',
].map((logo) => Buffer.from(logo, 'base64'));
const term = 'Orbite';
/** The programmes of the M3U favourites, asked of the guide's base. */
const PROGRAMMES = 'EPG_GET_PROGRAMS_FOR_CHANNELS';
/** « À la télé »: a word typed, looked for in the guide's base. */
const ON_TV = 'DB_SEARCH_PROGRAMMES';
/** The bar's loupe: the only search field left (R3, C215 a). */
const barSearchFieldSelector =
    'app-workspace-shell-header .search-field input[type="search"]';

/** A channel's logo as France 3's: a black disc, nothing around it. */
const BLACK_LOGO = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAa0lEQVR4Ae3ByQ0EMQwE' +
        'sWrln3NvAj5kjwE9ViSt/T1xx4yJQ+KMyRFJIsfcERtiz3wjFoJiYs28ISaCYmLOvCUG' +
        'gmJBsaBYUCwoJtbMG2IiKCb2zDdiISgmcswdsSHOmByRJO6YMdFaO/QD+A4LHju26KsA' +
        'AAAASUVORK5CYII=',
    'base64'
);

/** The picture shown for a logo, its line drawn: its side and dots, in CSS px. */
const drawnLogo = (logo: Locator) =>
    logo.evaluate(async (image) => {
        const address = /url\("(data:[^"]+)"\)/.exec(
            getComputedStyle(image).content
        )?.[1];
        if (!address) return null;
        const picture = new Image();
        picture.src = address;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = picture.width;
        const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
        pen.drawImage(picture, 0, 0);
        const { data } = pen.getImageData(0, 0, canvas.width, canvas.width);
        let [dark, light] = [0, 0];
        for (let at = 0; at < data.length; at += 4) {
            if (data[at] < 40 && data[at + 3] > 200) dark++;
            if (data[at] > 200 && data[at + 3] > 30) light++;
        }
        const dots = devicePixelRatio ** 2;
        return {
            side: picture.width / devicePixelRatio,
            dark: dark / dots,
            light: light / dots,
        };
    });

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

/** A word of the account's first film: searched, it finds films. */
async function wordOfTheFirstFilm(request: APIRequestContext): Promise<string> {
    const answer = await request.get(`${xtreamMockServer}/player_api.php`, {
        params: {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
            action: 'get_vod_streams',
        },
    });
    const [film] = (await answer.json()) as { name: string }[];
    const word = film.name
        .split(/\s+/)
        .find((part) => /^[\p{L}\p{N}]{4,}$/u.test(part));
    if (!word) throw new Error('No searchable word in the mock film');
    return word;
}

/**
 * The mock-up's evening (recherche.html:142-146), and what it leaves out. The
 * evening after, a programme whose name holds `filmWord`, as films do.
 */
function eveningGuide(filmWord: string): string {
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
    const eveningAfter = tomorrowAt(20, 50);
    eveningAfter.setDate(eveningAfter.getDate() + 1);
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
        programme('onde-7', `${filmWord}, le débat`, eveningAfter, 60),
        // Not a favourite.
        programme('hors-favoris', 'Pas pour toi', tomorrowAt(20), 60),
        '</tv>',
        '',
    ].join('\n');
}

/**
 * An Xtream account with two films begun: its four doors, « À reprendre »
 * with each film's track and what is left, and the picture laid beside the
 * mockup's 1280 × 800 frame (`recherche-1280.png` in the test's output).
 */
test('@electron @xtream the Search page before typing: what was begun, and the four doors; Enter in the loupe opens it, the first word replaces it', async ({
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
                url.pathname.endsWith(
                    `/workspace/xtreams/${playlistId}/search`
                ) && url.searchParams.get('q') === 'Orbite'
        );
        await expect(page.locator(barSearchFieldSelector)).toHaveValue(
            'Orbite'
        );
        await expect(page.locator('app-global-search-results')).toHaveCount(0);

        // C218 a (Hugo, 29 Nov 2026 at 23:20: « choix 218. A »): « Avant même
        // de taper » on the account's search — Enter in the bar's loupe with
        // nothing typed opens it; from the first word the results take its
        // place; a search that stays two seconds becomes a last search, and
        // its pill types it again in the loupe (it was its own test, from the
        // same start).
        await page.getByTestId('bar-tab-movies').click();
        await expect(page).toHaveURL(/\/vod/);
        // A word of the mock catalog's first film, the search to type.
        const word = await page.evaluate(async (id) => {
            const [film] = await window.electron.dbGetContent(id, 'movie');
            const found = (film?.title ?? '')
                .split(/\s+/)
                .find((part) => /^[\p{L}\p{N}]{4,}$/u.test(part));
            if (!found) throw new Error('No searchable word in the mock film');
            return found;
        }, playlistId);

        // Enter with nothing typed: the account's search, on its start.
        await fillWorkspaceSearch(page, '', { submit: true });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        await expect(before.locator('.famille')).toHaveText([
            /Movies\s*from your provider/,
            /Series\s*from your provider/,
            /Channels and guide\s*live and tonight/,
            /On disk\s*nothing yet/,
        ]);
        const pills = before.locator('[data-test-id="recent-search"]');
        await expect(pills).toHaveText(['Orbite', 'Trois Lunes']);
        // Its place, never the generic « nothing searched » message.
        await expect(
            page.locator('app-search-layout app-empty-state')
        ).toHaveCount(0);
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
            .toBe(JSON.stringify([word, 'Orbite', 'Trois Lunes']));

        // Emptied, the start comes back, with the new pill.
        await fillWorkspaceSearch(page, '');
        await expect(pills).toHaveText([word, 'Orbite', 'Trois Lunes']);

        // A pill clicked is typed in the loupe, and searched.
        await pills.nth(1).locator('.recente__terme').click();
        await expect(page.locator(barSearchFieldSelector)).toHaveValue(
            'Orbite'
        );
        await expect(page).toHaveURL(
            (url) => url.searchParams.get('q') === 'Orbite'
        );
        await expect(before).toHaveCount(0);

        // Its × takes a last search away, for good (checked on the global
        // page before it left the app, R3).
        await fillWorkspaceSearch(page, '');
        await expect(pills).toHaveCount(3);
        await pills
            .filter({ hasText: word })
            .locator('[data-test-id="recent-search-remove"]')
            .click();
        await expect(pills).toHaveText(['Orbite', 'Trois Lunes']);
        expect(
            await page.evaluate(() =>
                localStorage.getItem('aurora-recent-searches')
            )
        ).toBe(JSON.stringify(['Orbite', 'Trois Lunes']));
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
 * Then a programme's name typed, from the same start: « On TV » (idea 57).
 */
test('@electron @epg @xtream the old global search address leads an M3U list to the home page; the loupe’s page before typing: tonight on TV, from the favourites; a programme’s name typed: its channel, or the guide', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const filmWord = await wordOfTheFirstFilm(request);
    const guide = await createMutableTextServer(eveningGuide(filmWord), {
        contentType: 'application/xml; charset=utf-8',
        resourcePath: '/ce-soir.xml',
    });
    const logos = createServer((request, response) => {
        response.writeHead(200, { 'Content-Type': 'image/png' });
        response.end(
            PHOTOS[
                Number(/(\d+)\.png/.exec(request.url ?? '')?.[1] ?? 0) %
                    PHOTOS.length
            ] ?? BLACK_LOGO
        );
    });
    await new Promise<void>((ready) => logos.listen(3977, '127.0.0.1', ready));
    const { port } = logos.address() as AddressInfo;
    const playlist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'FR - CINÉ RIVAGE HD',
                tvgId: 'cine-rivage',
                logo: `http://127.0.0.1:${port}/0.png`,
                url: 'https://example.com/live/cine-rivage.m3u8',
            },
            {
                name: 'FR - ONDE 7 HEVC',
                tvgId: 'onde-7',
                logo: `http://127.0.0.1:${port}/1.png`,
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
    const app = await launchElectronWithChannelHolds(dataDir, [
        PROGRAMMES,
        ON_TV,
    ]);
    const page = app.mainWindow;
    try {
        await page.route('https://example.com/**', (route) => route.abort());
        await watchGuideImports(page);
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await expect
            .poll(() => guideImports(page), { timeout: 30_000 })
            .toEqual({ [guide.resourceUrl]: 'complete' });
        await openWorkspaceSection(page, 'Live TV');
        // DEFAUT-LOGOS-SOMBRES-CASE-NOIRE (C678 B): a black logo on Direct's
        // black square, its line drawn for real, by the PC and the page. The
        // disc is 27.5 wide in the slot of 44: 594 dots, their edge aside.
        await toggleFavoriteForChannel(page, 'FR - CINÉ RIVAGE HD');
        await toggleFavoriteForChannel(page, 'FR - ONDE 7 HEVC');

        // R3 (Hugo, 29 Nov 2026 at 20:42 and 20:48, C215 a): the global search
        // page left the app, « je veux pas qu'on retombe par pur hasard
        // dessus ». With an M3U list alone — no account, so no account
        // search —, its old address leads to the home page, the term dropped,
        // and nothing of the page is left (it was its own test).
        await openOldAddress(page, `/workspace/search?q=${term}`);
        await expect(page).toHaveURL(/\/workspace\/dashboard$/);
        await expect(page.locator('app-global-search-results')).toHaveCount(0);
        await expect(page.locator('app-search-before-typing')).toHaveCount(0);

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
        // Direct's letters in the channel's slot, under the logo of the first.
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
        const photo = async (ou: string) => {
            await page.waitForTimeout(3000);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: `${process.env['CAPTURE_DIR'] ?? test.info().outputDir}/DEFAUT-LOGOS-SOMBRES-CASE-NOIRE${ou}-${process.env['CAPTURE_TAG'] ?? 'apres'}.png`,
            });
        };
        await photo('-soir');
        await openWorkspaceSection(page, 'Live TV');
        await expect(page.locator('.channel-tile-logo img').nth(8)).toBeVisible(
            { timeout: 20_000 }
        );
        await photo('');
        await page.evaluate(() =>
            localStorage.setItem('aurora-catalog-view-live', 'list')
        );
        await openWorkspaceSection(page, 'Movies');
        await openWorkspaceSection(page, 'Live TV');
        await photo('-liste');
        const trait = await drawnLogo(
            page.locator('app-grid-list img').first()
        );
        expect(trait).not.toBeNull();
        if (PHOTOS.length) return;

        // Idea 57: « tu tapes « Koh-Lanta » dans la Recherche : en plus des
        // films et des séries, « À la télé », avec la chaîne et l'heure. Un
        // clic lance la chaîne si c'est en cours, sinon ouvre l'émission dans
        // le Guide ». Two of the account's channels, given this guide by hand.
        const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
        expect(playlistId).toBeTruthy();
        const [cineRivage, onde7] = await page.evaluate(async (id) => {
            const channels = (
                await window.electron.dbGetContent(id, 'live')
            ).slice(0, 2);
            for (const [index, guideId] of ['cine-rivage', 'onde-7'].entries())
                await window.electron.setEpgMapping(
                    `xtream:${id}:${channels[index].xtream_id}`,
                    guideId,
                    id
                );
            return channels.map(({ title }) => title);
        }, playlistId);
        const onTv = page.getByTestId('search-group-tv');
        const programmes = onTv.locator('.search-group__row-title');
        const channelsAndHours = onTv.locator('.search-group__row-subtitle');

        // Films hold the word too: the group is under them, a pill beside the
        // types goes down to it.
        await fillWorkspaceSearch(page, filmWord);
        await expect(programmes).toHaveText([`${filmWord}, le débat`]);
        await expect(channelsAndHours).toHaveText([
            `${onde7} · tomorrow at 20:50`,
        ]);
        await expect(
            page.locator('app-search-layout app-content-card').first()
        ).toBeVisible();
        await page.locator(barSearchFieldSelector).blur();
        await page.screenshot({
            path: test.info().outputPath('recherche-a-la-tele-pc.png'),
        });
        await page.getByTestId('search-on-tv').click();
        await expect(programmes).toBeInViewport({ ratio: 1 });
        await page.screenshot({
            path: test.info().outputPath('recherche-a-la-tele-bas-pc.png'),
        });

        // Still to come, typed without its accent: its channel plays, and the
        // guide opens on its day and its hour, its sheet with it.
        await fillWorkspaceSearch(page, 'apres');
        await expect(programmes).toHaveText(['Après minuit']);
        await expect(channelsAndHours).toHaveText([
            `${onde7} · tomorrow at 00:20`,
        ]);
        await programmes.click();
        const guidePage = page.locator('app-epg-guide');
        // Its sheet is beside the image, under the guide's own page.
        const sheet = page.locator(
            'app-epg-guide-now-playing .now-playing--picked'
        );
        await expect(sheet.locator('.now-playing__title')).toHaveText(
            'Après minuit',
            { timeout: 20_000 }
        );
        await expect(
            sheet.locator('.now-playing__eyebrow > span').first()
        ).toHaveText(onde7);
        await expect(
            guidePage
                .locator('.epg-guide__tick')
                .filter({ hasText: '00:00' })
                .first()
        ).toBeInViewport();
        await page.screenshot({
            path: test.info().outputPath('guide-a-la-tele-pc.png'),
        });
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(guidePage).toHaveCount(0);

        // Back finds the search as it was. On already: the channel alone.
        await page.goBack();
        await expect(programmes).toHaveText(['Après minuit']);
        await fillWorkspaceSearch(page, 'deja');
        await expect(programmes).toHaveText(['Déjà commencé']);
        await expect(channelsAndHours).toHaveText([
            `${cineRivage} · on now, until 20:00`,
        ]);
        await programmes.click();
        await expect(page.getByTestId('xtream-epg-guide')).toBeEnabled();
        await expect(guidePage).toHaveCount(0);
        // There before the guide is read again, never « Aucun résultat »
        // meanwhile (5-RECHERCHE-REVENUE-TELE-ET-PHOTO-TARD-F3).
        const onTvRead = await holdIpcChannel(app, ON_TV);
        await page.goBack();
        await onTvRead.waitUntilHeld();
        await page.screenshot({
            path: test.info().outputPath('recherche-tele-revenue.png'),
            animations: 'disabled',
        });
        await expect(programmes).toHaveText(['Déjà commencé']);
        await onTvRead.release();
        await expect(programmes).toHaveText(['Déjà commencé']);

        // The page opened again seven minutes later: the evening is there
        // before the guide answers (5-RECHERCHE-CE-SOIR-REVENUE-VIDE-F3).
        // Another page in between: the evening is asked as the search opens,
        // a word typed or not.
        await page.getByTestId('bar-tab-movies').click();
        await expect(page).toHaveURL(/\/vod/);
        await page.clock.setFixedTime(tomorrowAt(19, 12));
        const programmesRead = await holdIpcChannel(app, PROGRAMMES);
        await fillWorkspaceSearch(page, '', { submit: true });
        await expect(before).toBeVisible();
        await programmesRead.waitUntilHeld();
        await page.locator(barSearchFieldSelector).blur();
        await page.screenshot({
            path: test.info().outputPath('recherche-ce-soir-revenue.png'),
            animations: 'disabled',
        });
        await expect(rows).toHaveCount(3);
        await programmesRead.release();
        await expect(rows.locator('.soir__quand .meta')).toHaveText([
            'in 1 h 53',
            'in 3 h 28',
            'in 4 h 03',
        ]);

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
        logos.close();
        await guide.close();
    }
});
