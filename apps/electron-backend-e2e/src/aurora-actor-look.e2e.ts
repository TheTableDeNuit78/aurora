import type { Locator, Page } from '@playwright/test';
import { closePlayingDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    delayIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { watchPaintedText, watchPaintedTop } from './painted-text.helpers';
import {
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';

// An actor's sheet drawn from the validated mock-up (Hugo, 17 Nov 2026 at
// 13:22: « pour la fiche d'un acteur je veux Idée 1 et donc qui dit tout les
// films et series qu'il a fait et dire si on l'a dans l'iptv ou non » ; « je
// veux vraiment le visuel de la maquette a 100% »). Reference:
// notes/maquettes-validees/fiche-acteur.html, frames 1 and 2 (1280 × 800).
// TMDB is answered here: « Black Harbor » credits one actress, whose
// filmography holds catalog titles and titles the account does not have.

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

const PERSON_ID = 7701;
const credentials = { username: 'marketing', password: 'marketing' };

/** A series the account lacks, for the « Films » / « Séries » pills. */
const SERIES_CREDIT = {
    id: 96001,
    media_type: 'tv',
    name: 'Hôtel Méridien',
    first_air_date: '2015-09-01',
    character: 'Vera Lind',
    poster_path: null,
    popularity: 25,
};

/** The TMDB id of the i-th catalog title of her filmography. */
const catalogCreditId = (index: number) => 94001 + index;

/**
 * A5: « Black Harbor »'s backdrop, the sheet the viewer came from — served
 * here so no request leaves the machine.
 */
const HARBOR_BACKDROP = '/black-harbor-backdrop.svg';
const HARBOR_BACKDROP_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">' +
    '<defs><linearGradient id="sea" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#2a4a6e"/><stop offset="1" stop-color="#0b1320"/>' +
    '</linearGradient></defs><rect width="1280" height="720" fill="url(#sea)"/>' +
    '<circle cx="880" cy="290" r="170" fill="#f5a524" opacity="0.35"/></svg>';

function personFixture(catalogTitles: string[], extraCast: object[] = []) {
    const inCatalog = catalogTitles.map((title, index) => ({
        id: catalogCreditId(index),
        media_type: 'movie',
        title,
        release_date: `${2021 - index * 2}-03-01`,
        character: ['Marthe Kessler', 'Inès Garnier', 'Capitaine Roy'][
            index % 3
        ],
        poster_path: null,
        popularity: 40 - index,
        // Her place on each poster: 2nd on « Black Harbor », as the mock-up.
        order: index + 1,
        backdrop_path: title === 'Black Harbor' ? HARBOR_BACKDROP : null,
    }));
    const elsewhere = [
        ['Le Silence des grues', 2025],
        ['Vent contraire', 2023],
        ['Rue des Oiseleurs', 2020],
        ['Mistral', 2008],
        ['Cendres', 2004],
    ].map(([title, year], index) => ({
        id: 95001 + index,
        media_type: 'movie',
        title,
        release_date: `${year}-06-01`,
        character: ['Hélène Marsac', 'Solène', 'Agathe', 'Lucie', 'Nora'][
            index
        ],
        poster_path: null,
        popularity: 20 - index,
    }));
    return {
        id: PERSON_ID,
        name: 'Mara Delvaux',
        birthday: '1979-03-12',
        deathday: null,
        place_of_birth: 'Lyon, France',
        profile_path: null,
        biography:
            // Two paragraphs, as TMDB writes them (Hugo, TESTS.md, 20 Nov
            // 2026: « tout est sur une ligne »).
            'Formée au conservatoire de Lyon, Mara Delvaux débute au théâtre avant un premier rôle remarqué dans « Cendres » en 2004. On la retrouve depuis dans des drames de bord de mer comme dans des polars, et elle passe à la réalisation en 2023 avec « Petite Lumière ».\r\n\r\nElle partage sa vie entre Marseille et la Bretagne, où elle tourne l’essentiel de ses films.',
        combined_credits: {
            cast: [...inCatalog, ...elsewhere, ...extraCast],
            crew: [],
        },
    };
}

/** `whileAsked`: once the page is open, before TMDB answers it. */
async function openActorSheet(
    page: Page,
    catalogTitles: string[],
    extraCast: object[] = [],
    whileAsked: () => Promise<void> = async () => undefined
) {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    // The sheet she is opened from is one of her credits: the same TMDB id.
    const harborIndex = catalogTitles.indexOf('Black Harbor');
    expect(harborIndex).toBeGreaterThanOrEqual(0);
    const movie = {
        id: catalogCreditId(harborIndex),
        title: 'Black Harbor',
        original_title: 'Black Harbor',
        release_date: '2026-01-01',
        credits: {
            cast: [
                {
                    id: PERSON_ID,
                    name: 'Mara Delvaux',
                    character: 'Marthe Kessler',
                    order: 1,
                    profile_path: null,
                },
            ],
            crew: [],
        },
    };
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.includes('/person/')) {
            await answered;
            return route.fulfill({
                json: personFixture(catalogTitles, extraCast),
            });
        }
        return route.fulfill({
            json: path.includes('/search/') ? { results: [movie] } : movie,
        });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: HARBOR_BACKDROP_SVG,
        })
    );
    await openSettings(page);
    await openSettingsSection(page, 'tmdb');
    await setSwitch(page.getByTestId('tmdb-enabled').getByRole('switch'), true);
    await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
    await saveSettings(page);
    await goToDashboard(page);
    await addXtreamPortal(page, credentials);
    await waitForXtreamWorkspaceReady(page);

    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
    const person = page
        .getByTestId('detail-cast-crew')
        .locator('.person--clickable')
        .first();
    await expect(person).toBeVisible({ timeout: 20_000 });
    await person.click();
    // A5: the actor page knows the film it was opened from.
    await expect(page).toHaveURL(
        new RegExp(
            `/actor/${PERSON_ID}\\?from=movie-${catalogCreditId(harborIndex)}$`
        )
    );
    // Whom the viewer clicked on, before TMDB answers: it was a spinner
    // alone (5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6).
    await expect(page.locator('app-actor-view h1')).toHaveText('Mara Delvaux', {
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
    await whileAsked();
    answer();
    await expect(
        page.locator('app-actor-view .actor-card').first()
    ).toBeVisible({ timeout: 20_000 });
}

/** What the page asks the database: TMDB's answers kept there. */
const TMDB_ROW = 'DB_GET_TMDB_METADATA';

test('@electron @aurora draws the head of an actor sheet, then the IPTV row and the whole filmography, like the validated mock-up', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const titles = catalog.items
        .map(getXtreamTitle)
        .filter((name) => name !== 'Black Harbor')
        .slice(0, 3);
    expect(titles.length).toBe(3);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1280, height: 800 });
        const face = async () => [
            await box(page.locator('.actor-view__photo')),
            await box(page.locator('.actor-view h1')),
        ];
        let asked: Box[] = [];
        await openActorSheet(
            page,
            ['Black Harbor', ...titles],
            [SERIES_CREDIT],
            async () => {
                await expect(
                    page.locator('.actor-view[aria-busy="true"] mat-spinner')
                ).toBeVisible();
                asked = await face();
                await page.screenshot({
                    path: test.info().outputPath('actor-asked-1280.png'),
                });
            }
        );
        // TMDB's answer moves neither the photo nor the name.
        const moved = (await face()).map(({ x, y }, index) => [
            Math.abs(x - asked[index].x) < 1,
            Math.abs(y - asked[index].y) < 1,
        ]);
        expect(moved).toEqual([
            [true, true],
            [true, true],
        ]);
        await page.screenshot({
            path: test.info().outputPath('actor-1280.png'),
        });

        // Frame 1: the photo 196 × 262 (radius 16), the name 52px 700 at
        // -0.03em, 36px right of the photo.
        const view = page.locator('app-actor-view');
        const photo = view.locator('.actor-view__photo');
        const name = view.locator('h1');
        const photoBox = await box(photo);
        expect(photoBox.width).toBeCloseTo(196, 0);
        expect(photoBox.height).toBeCloseTo(262, 0);
        await expect(photo).toHaveCSS('border-radius', '16px');
        await expect(name).toHaveCSS('font-size', '52px');
        await expect(name).toHaveCSS('font-weight', '700');
        expect((await box(name)).x - (photoBox.x + photoBox.width)).toBeCloseTo(
            36,
            0
        );
        await expect(name).toHaveCSS('letter-spacing', '-1.56px');

        // The page's scrollbar, the old app's on every page (D566,
        // `styles.css:416-471`; `libs/ui/styles/_page-scrollbar.scss`):
        // 16px, not the shell's 6px, and no inherited `scrollbar-color` or
        // `-width` to erase its drawing.
        const scroller = view.locator('.actor-view');
        expect(
            await scroller.evaluate((el: HTMLElement) => ({
                overflows: el.scrollHeight > el.clientHeight,
                bar: el.offsetWidth - el.clientWidth,
            }))
        ).toEqual({ overflows: true, bar: 16 });
        await expect(scroller).toHaveCSS('scrollbar-width', 'auto');
        await expect(scroller).toHaveCSS('scrollbar-color', 'auto');

        // A5, frame 1: the sheet the viewer came from. `.i1-fond` at the top
        // right, 860 × 440, its backdrop under `.i1-voile`; `.i1-legende`
        // 20px down, 40px from the right, 12.5px #8b8b94.
        const art = view.locator('.actor-view__origin-art');
        await expect(art).toHaveCSS(
            'background-image',
            new RegExp(`w1280${HARBOR_BACKDROP.replace(/\./g, '\\.')}`)
        );
        const place = await view.locator('.actor-view').evaluate((scroller) => {
            const outer = scroller.getBoundingClientRect();
            const inner =
                outer.left + scroller.clientLeft + scroller.clientWidth;
            const at = (selector: string) => {
                const found = scroller.querySelector(selector);
                if (!found) throw new Error(`Expected ${selector}`);
                return found.getBoundingClientRect();
            };
            const fond = at('.actor-view__origin-art');
            const note = at('.actor-view__origin-note');
            return {
                width: scroller.clientWidth,
                art: {
                    right: inner - fond.right,
                    top: fond.top - outer.top - scroller.clientTop,
                    width: fond.width,
                    height: fond.height,
                },
                note: {
                    right: inner - note.right,
                    top: note.top - outer.top - scroller.clientTop,
                },
            };
        });
        expect(place.art.right).toBeCloseTo(0, 0);
        expect(place.art.top).toBeCloseTo(0, 0);
        expect(place.art.height).toBeCloseTo(440, 0);
        expect(place.art.width).toBeCloseTo(Math.min(860, place.width), 0);
        await expect(view.locator('.actor-view__origin-veil')).toHaveCSS(
            'background-image',
            /^linear-gradient\(90deg, rgb\(14, 14, 18\) 0%, rgba\(14, 14, 18, 0\.78\) 32%, rgba\(14, 14, 18, 0\.25\) 70%, rgba\(14, 14, 18, 0\.1\)\), linear-gradient\(0deg, rgb\(14, 14, 18\) 0%, rgba\(14, 14, 18, 0\) 46%\)$/
        );
        const note = view.locator('.actor-view__origin-note');
        await expect(note).toHaveText(
            'Behind: “Black Harbor”, the sheet you came from'
        );
        await expect(note).toHaveCSS('font-size', '12.5px');
        await expect(note).toHaveCSS('color', 'rgb(139, 139, 148)');
        expect(place.note.top).toBeCloseTo(20, 0);
        expect(place.note.right).toBeCloseTo(40, 0);

        // `.i1-retour .petit`: « Distribution de Les Nuits de Corail · rôle :
        // Marthe Kessler · 2e nom de l'affiche », 13px #9494a4, the title
        // in the name's ink, 600.
        const from = view.locator('.actor-view__from');
        await expect(from).toHaveText(
            /^\s*Cast of\s+Black Harbor\s*·\s*role: Marthe Kessler\s*·\s*billed #2\s*$/
        );
        // In French, « 2ᵉ »: its raised letter leaves the line its height, so
        // the photo and the name stay there too when TMDB answers.
        // read once: the line is written, measured and put back in one go.
        expect(
            await from.evaluate((line: HTMLElement) => {
                const billing = line.querySelector('.actor-view__billing');
                if (!billing) throw new Error('Expected the billing');
                const plain = line.getBoundingClientRect().height;
                const said = billing.innerHTML;
                billing.innerHTML = '2<sup>e</sup> nom de l’affiche';
                const raised = line.getBoundingClientRect().height;
                billing.innerHTML = said;
                return raised - plain;
            })
        ).toBe(0);
        await expect(from).toHaveCSS('font-size', '13px');
        await expect(from).toHaveCSS('color', 'rgb(148, 148, 164)');
        const fromTitle = from.locator('b');
        await expect(fromTitle).toHaveCSS('font-weight', '600');
        await expect(fromTitle).toHaveCSS(
            'color',
            await name.evaluate((found) => getComputedStyle(found).color)
        );
        // Under the head, as the mock-up's way back: above the photo.
        expect((await box(from)).y + (await box(from)).height).toBeLessThan(
            photoBox.y
        );

        // `.badge.venu`: « D'où tu viens » on its cards, white on the violet
        // gradient — in both rows, on that film only.
        const cameFrom = view.locator('.actor-card__badge--origin');
        await expect(cameFrom).toHaveCount(2);
        // On the poster, 8px in from its edges: never cut by them.
        const mark = await box(cameFrom.first());
        const markedPoster = await box(
            view
                .locator('.actor-card')
                .filter({ has: page.locator('.actor-card__badge--origin') })
                .first()
                .locator('.actor-card__poster')
        );
        expect(mark.x - markedPoster.x).toBeCloseTo(8, 0);
        expect(mark.y - markedPoster.y).toBeCloseTo(8, 0);
        expect(mark.x + mark.width).toBeLessThanOrEqual(
            markedPoster.x + markedPoster.width - 8 + 0.5
        );
        await expect(cameFrom.first()).toHaveText('Came from here');
        await expect(cameFrom.first()).toHaveCSS(
            'background-image',
            'linear-gradient(120deg, rgb(106, 92, 255), rgb(145, 79, 241))'
        );
        await expect(cameFrom.first()).toHaveCSS('color', 'rgb(255, 255, 255)');
        for (const badge of await cameFrom.all()) {
            await expect(
                badge
                    .locator(
                        'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " actor-card ")][1]'
                    )
                    .locator('.actor-card__title')
            ).toHaveText('Black Harbor');
        }
        await page.screenshot({
            path: test.info().outputPath('actor-origin-1280.png'),
        });

        // « Devant la caméra depuis 2004 · 46 rôles · 2 réalisations »,
        // counted on every credit (10 roles here, none directed), 13px grey.
        const career = view.locator('.actor-view__career');
        await expect(career).toHaveText('On screen since 2004 · 10 roles');
        await expect(career).toHaveCSS('font-size', '13px');
        await expect(career).toHaveCSS('color', 'rgb(148, 148, 164)');

        // The pills: birth, age, place — 7px 14px, #1a1a22, #b6b6c4 13px.
        const today = new Date();
        const age =
            today.getFullYear() -
            1979 -
            (today.getMonth() > 2 ||
            (today.getMonth() === 2 && today.getDate() >= 12)
                ? 0
                : 1);
        const facts = view.locator('.actor-view__fact');
        await expect(facts).toHaveText([
            'Born March 12, 1979',
            `${age} years old`,
            'Lyon, France',
        ]);
        await expect(facts.first()).toHaveCSS('padding', '7px 14px');
        await expect(facts.first()).toHaveCSS('font-size', '13px');
        await expect(facts.first()).toHaveCSS(
            'background-color',
            'rgb(26, 26, 34)'
        );
        await expect(facts.first()).toHaveCSS('color', 'rgb(182, 182, 196)');

        // The biography: 15px, three lines (67.5px), then « read it all »
        // opens it in place.
        const bio = view.locator('.actor-view__bio');
        await expect(bio).toHaveCSS('font-size', '15px');
        expect((await box(bio)).height).toBeCloseTo(67.5, 0);
        const toggle = view.locator('.actor-view__bio-toggle');
        await expect(toggle).toHaveText('Read the whole biography');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        const round = toggle.locator('.actor-view__round');
        const roundBox = await box(round);
        expect(roundBox.width).toBeCloseTo(44, 0);
        expect(roundBox.y - ((await box(bio)).y + 67.5)).toBeCloseTo(18, 0);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(toggle).toHaveText('Shorten the biography');
        expect((await box(bio)).height).toBeGreaterThan(67.5);
        // Open, it keeps TMDB's paragraphs: the second one starts on its own
        // line, one blank line below the first (the rendered text says so).
        expect(
            await bio.evaluate((element) => (element as HTMLElement).innerText)
        ).toContain('« Petite Lumière ».\n\nElle partage');
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('actor-1280-bio-open.png'),
        });
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await page.mouse.move(1, 1);

        // Then the rows of the same sheet (once their own test, « draws the
        // IPTV row and the whole filmography like the validated mock-up »).
        const rows = view.locator('.actor-view__row');
        await expect(rows).toHaveCount(2, { timeout: 20_000 });
        const iptvRow = rows.nth(0);
        const allRow = rows.nth(1);
        const cardTitles = (row: Locator) => row.locator('.actor-card__title');

        // Frame 1: « Dans ton IPTV 4 » — what the account has, the best
        // known first (TMDB popularity: 40, 39, 38, 37).
        await expect(iptvRow.locator('.actor-view__row-title')).toHaveText(
            'In your IPTV4'
        );
        await expect(cardTitles(iptvRow)).toHaveText([
            'Black Harbor',
            ...titles,
        ]);

        // Frame 2: « Toute sa filmographie 10 », its pills and its line.
        await expect(allRow.locator('.actor-view__row-title')).toHaveText(
            'Full filmography10'
        );
        const kinds = allRow.locator('.actor-view__kind');
        await expect(kinds).toHaveText([
            'All · 10',
            'Movies · 9',
            'Series · 1',
        ]);
        await expect(cardTitles(allRow)).toHaveText([
            'Black Harbor',
            ...titles,
            'Hôtel Méridien',
            'Le Silence des grues',
            'Vent contraire',
            'Rue des Oiseleurs',
            'Mistral',
            'Cendres',
        ]);
        await page.screenshot({
            path: test.info().outputPath('actor-rows-1280.png'),
        });
        await expect(allRow.locator('.actor-view__split')).toHaveText(
            '4 in your IPTV, 6 not'
        );

        // `.rangee-titre` 18px 600, `.compte` #8b8b94 500, 6px from it.
        const rowTitle = allRow.locator('.actor-view__row-title');
        await expect(rowTitle).toHaveCSS('font-size', '18px');
        await expect(rowTitle).toHaveCSS('font-weight', '600');
        const count = rowTitle.locator('.actor-view__count');
        await expect(count).toHaveCSS('color', 'rgb(139, 139, 148)');
        await expect(count).toHaveCSS('font-weight', '500');
        await expect(count).toHaveCSS('margin-left', '6px');

        // `.pastille` 7px 14px #1a1a22 #b6b6c4 13px; `.choisie` the violet
        // gradient, white 600.
        const chosen = kinds.nth(0);
        await expect(chosen).toHaveAttribute('aria-pressed', 'true');
        await expect(chosen).toHaveCSS(
            'background-image',
            'linear-gradient(120deg, rgb(106, 92, 255), rgb(145, 79, 241))'
        );
        await expect(chosen).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(chosen).toHaveCSS('font-weight', '600');
        const other = kinds.nth(1);
        await expect(other).toHaveCSS('padding', '7px 14px');
        await expect(other).toHaveCSS('font-size', '13px');
        await expect(other).toHaveCSS('background-color', 'rgb(26, 26, 34)');
        await expect(other).toHaveCSS('color', 'rgb(182, 182, 196)');
        await expect(allRow.locator('.actor-view__split')).toHaveCSS(
            'color',
            'rgb(148, 148, 164)'
        );

        // The rows: 34px under the head, 28px apart; 14px under their head.
        const head = await box(view.locator('.actor-view__header'));
        const iptvBox = await box(iptvRow);
        const allBox = await box(allRow);
        expect(iptvBox.y - (head.y + head.height)).toBeCloseTo(34, 0);
        expect(allBox.y - (iptvBox.y + iptvBox.height)).toBeCloseTo(28, 0);

        // `.carte`: the poster 132 × 198 (radius 14), 18px apart; the title
        // 15px 600 and the grey line 12.5px #9494a4, 10px under it.
        const cards = allRow.locator('.actor-card');
        const first = await box(cards.nth(0).locator('.actor-card__poster'));
        const second = await box(cards.nth(1).locator('.actor-card__poster'));
        expect(first.width).toBeCloseTo(132, 0);
        expect(first.height).toBeCloseTo(198, 0);
        expect(second.x - (first.x + first.width)).toBeCloseTo(18, 0);
        await expect(cards.nth(0).locator('.actor-card__poster')).toHaveCSS(
            'border-radius',
            '14px'
        );
        const meta = cards.nth(0).locator('.actor-card__meta');
        expect((await box(meta)).y - (first.y + first.height)).toBeCloseTo(
            10,
            0
        );
        await expect(cards.nth(0).locator('.actor-card__title')).toHaveCSS(
            'font-size',
            '15px'
        );
        await expect(cards.nth(0).locator('.actor-card__title')).toHaveCSS(
            'font-weight',
            '600'
        );
        const sub = cards.nth(0).locator('.actor-card__sub');
        await expect(sub).toHaveText('2021 · Marthe Kessler');
        await expect(sub).toHaveCSS('font-size', '12.5px');
        await expect(sub).toHaveCSS('color', 'rgb(148, 148, 164)');

        // In the IPTV: the violet bordered pill. Not in it: the line
        // #8b8b94 and the card dimmed (saturate .35, brightness .72).
        const iptv = cards.nth(0).locator('.actor-card__iptv');
        await expect(iptv).toHaveText('In your IPTV');
        await expect(iptv).toHaveCSS('color', 'rgb(149, 123, 255)');
        await expect(iptv).toHaveCSS('padding', '6px 10px');
        await expect(iptv).toHaveCSS('font-size', '12.5px');
        await expect(iptv).toHaveCSS(
            'box-shadow',
            'rgba(149, 123, 255, 0.55) 0px 0px 0px 1px inset'
        );
        const off = cards.filter({ hasText: 'Cendres' });
        await expect(off).toHaveClass(/actor-card--off/);
        await expect(off.locator('.actor-card__absent')).toHaveText(
            'Not in your IPTV'
        );
        await expect(off.locator('.actor-card__absent')).toHaveCSS(
            'color',
            'rgb(139, 139, 148)'
        );
        await expect(off.locator('.actor-card__poster')).toHaveCSS(
            'filter',
            'saturate(0.35) brightness(0.72)'
        );
        await expect(off.locator('.actor-card__title')).toHaveCSS(
            'color',
            'rgb(139, 139, 148)'
        );

        // The grid: 28px between two lines of cards.
        const boxes = await Promise.all(
            (await cards.all()).map((card) => box(card))
        );
        const firstLine = boxes.filter((found) => found.y === boxes[0].y);
        const nextLine = boxes.find((found) => found.y > boxes[0].y + 1);
        expect(nextLine).toBeDefined();
        const lineBottom = Math.max(
            ...firstLine.map((found) => found.y + found.height)
        );
        expect((nextLine as Box).y - lineBottom).toBeCloseTo(28, 0);

        // « Séries · 1 » keeps the series: « Série · 2015 · Vera Lind ».
        await kinds.nth(2).click();
        await expect(cardTitles(allRow)).toHaveText(['Hôtel Méridien']);
        await expect(allRow.locator('.actor-card__sub')).toHaveText(
            'Series · 2015 · Vera Lind'
        );
        await kinds.nth(0).click();
        await expect(cardTitles(allRow)).toHaveCount(10);

        // On hover a card lifts 5px.
        const lifted = cards.nth(1);
        await lifted.hover();
        await expect(lifted).toHaveCSS(
            'transform',
            'matrix(1, 0, 0, 1, 0, -5)'
        );
        await allRow.scrollIntoViewIfNeeded();
        await page.screenshot({
            path: test.info().outputPath('actor-filmography-1280.png'),
        });
        await page.mouse.move(1, 1);

        // A title the account has opens its sheet, as before.
        await iptvRow.locator('.actor-card__open').first().click();
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor',
            { timeout: 20_000 }
        );
    } finally {
        await closeElectronApp(app);
    }
});

// A2b: « ▶ Reprendre « X » » in the head (`.i1-actions .btn`) and « ▶ Lire »
// under « Dans ton IPTV » (`.i1-dispo .btn`) open the title's sheet and play
// it there — a film where it was left, a series its episode in progress.
// A4: where the viewer is with each title the account has — the bar of a
// title started, « vu » in green, « Nouveau » for two weeks unless played;
// never a figure (Hugo, 20 Nov 2026 at 04:11: no « 62 % vu »).
test('@electron @aurora plays from the actor sheet: « Reprendre » and « Lire », then shows where the viewer is: the bar, « vu », « Nouveau »', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const shows = await fetchXtreamSeriesFixture(request, credentials);
    const harbor = catalog.items.find(
        (item) => getXtreamTitle(item) === 'Black Harbor'
    );
    const others = catalog.items
        .filter((item) => getXtreamTitle(item) !== 'Black Harbor')
        .slice(0, 3);
    const show = shows.items.find((item) => getXtreamTitle(item).length > 0);
    if (!harbor || others.length !== 3 || !show) {
        throw new Error('Expected three films, « Black Harbor » and a series');
    }
    const [started, seen] = others;
    const owned = [harbor, ...others];
    // The mock catalog's additions are old: the renderer's clock is set two
    // days after one unplayed title's `added`, so « Nouveau » shows on it.
    const addedAt = (item: (typeof owned)[number]) => Number(item.added) || 0;
    // Not « Black Harbor »: opened from its sheet, it says « D'où tu viens »
    // first (A5).
    const fresh = [others[2]].find((item) => addedAt(item) > 0);
    if (!fresh) throw new Error('Expected an `added` date in the catalog');
    const DAY_MS = 24 * 60 * 60 * 1000;
    const fakeNow = addedAt(fresh) * 1000 + 2 * DAY_MS;
    const showCredit = {
        id: 97001,
        media_type: 'tv',
        name: getXtreamTitle(show),
        character: 'Léger',
        poster_path: null,
        popularity: 30,
    };
    const app = await launchElectronWithChannelHolds(dataDir, [TMDB_ROW]);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1280, height: 800 });
        await openActorSheet(page, owned.map(getXtreamTitle), [showCredit]);
        const playlistId = new URL(page.url()).pathname.match(
            /xtreams\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('Expected the account in the URL');
        // 5 of 100 seconds: started — early enough for the 30-second clip
        // the stream routes serve to play on from there.
        await page.evaluate(
            async ({ id, xtreamId }) => {
                if (!window.electron)
                    throw new Error('Expected the playback-position bridge');
                await window.electron.dbSavePlaybackPosition(id, {
                    contentType: 'vod',
                    contentXtreamId: xtreamId,
                    positionSeconds: 5,
                    durationSeconds: 100,
                });
            },
            { id: playlistId, xtreamId: Number(started.stream_id) }
        );
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(
            page,
            new RegExp(`/actor/${PERSON_ID}\\?from=movie-\\d+$`)
        );
        const view = page.locator('app-actor-view');

        // `.i1-actions .btn`: « ▶ Reprendre « X » », #f4f4f6 on #0e0e12,
        // 15px 600, 12px 27px, round; the biography's round button 12px
        // after it, on the same line; no « 62 % vu ».
        const resume = view.locator('.actor-view__resume');
        await expect(resume).toHaveText(`Resume “${getXtreamTitle(started)}”`, {
            timeout: 30_000,
        });
        await expect(resume).toHaveCSS(
            'background-color',
            'rgb(244, 244, 246)'
        );
        await expect(resume).toHaveCSS('color', 'rgb(14, 14, 18)');
        await expect(resume).toHaveCSS('font-size', '15px');
        await expect(resume).toHaveCSS('font-weight', '600');
        await expect(resume).toHaveCSS('padding', '12px 27px');
        await expect(resume).toHaveCSS('column-gap', '10px');
        await expect(resume.locator('svg path')).toHaveCSS(
            'fill',
            'rgb(14, 14, 18)'
        );
        const resumeBox = await box(resume);
        expect(resumeBox.height).toBeCloseTo(42, 0);
        expect(resumeBox.height / 2).toBeLessThanOrEqual(
            parseFloat(
                await resume.evaluate(
                    (node) => getComputedStyle(node).borderTopLeftRadius
                )
            )
        );
        const round = await box(view.locator('.actor-view__round'));
        expect(round.x - (resumeBox.x + resumeBox.width)).toBeCloseTo(12, 0);
        expect(round.y + round.height / 2).toBeCloseTo(
            resumeBox.y + resumeBox.height / 2,
            0
        );
        // `.i1-actions` 18px under the biography: the 44px round sets the
        // row, the 42px button sits centred in it (19px), as in the mock-up.
        const bio = await box(view.locator('.actor-view__bio'));
        expect(round.y - (bio.y + bio.height)).toBeCloseTo(18, 0);
        expect(await view.innerText()).not.toMatch(/\d\s*%/);

        // `.i1-dispo .btn`: « ▶ Lire », 132 wide, 8px under the pill, on
        // each card the account has — the series too.
        const iptvRow = view.locator('.actor-view__row').nth(0);
        const card = (title: string) =>
            iptvRow.locator('.actor-card').filter({
                has: page.locator('.actor-card__title').getByText(title, {
                    exact: true,
                }),
            });
        await expect(iptvRow.locator('.actor-card__play')).toHaveCount(5);
        const harborCard = card('Black Harbor');
        const play = harborCard.locator('.actor-card__play');
        await expect(play).toHaveText('Play');
        await expect(play).toHaveAttribute('aria-label', 'Play “Black Harbor”');
        await expect(play).toHaveCSS('background-color', 'rgb(244, 244, 246)');
        await expect(play).toHaveCSS('color', 'rgb(14, 14, 18)');
        await expect(play).toHaveCSS('font-size', '15px');
        await expect(play).toHaveCSS('font-weight', '600');
        await expect(play).toHaveCSS('justify-content', 'center');
        const playBox = await box(play);
        const pill = await box(harborCard.locator('.actor-card__iptv'));
        const poster = await box(harborCard.locator('.actor-card__poster'));
        expect(playBox.width).toBeCloseTo(132, 0);
        expect(playBox.height).toBeCloseTo(42, 0);
        expect(playBox.x).toBeCloseTo(poster.x, 0);
        expect(playBox.y - (pill.y + pill.height)).toBeCloseTo(8, 0);
        await expect(
            card(getXtreamTitle(show)).locator('.actor-card__play')
        ).toHaveCount(1);
        // What the account lacks has none.
        await expect(
            view.locator('.actor-card--off .actor-card__play')
        ).toHaveCount(0);
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('actor-play-1280.png'),
        });
        await harborCard.locator('.actor-card__play').scrollIntoViewIfNeeded();
        await page.screenshot({
            path: test.info().outputPath('actor-play-cards-1280.png'),
        });

        // « ▶ Reprendre »: the film's sheet, and the film playing in it.
        await routePlayableStreams(page);
        await startAndConfirmPlayback(page, () => resume.click(), 1);
        await expect(page).toHaveURL(
            new RegExp(`/vod/[^/]+/${started.stream_id}$`)
        );
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toHaveCount(1);

        // Back: the sheet; « ▶ Lire » on the series plays its episode. The
        // film's Back closes its player first (S2-3b), as a real return does:
        // left while it plays, it would go on in the PC's mini (4b-1).
        await closePlayingDetail(page);
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toHaveCount(0);
        // The actor is in the first picture, not the spinner
        // (5-ACTEUR-REVENU-DES-LA-1RE-IMAGE-F4). TMDB's row two seconds away:
        // a test's small one is read before the first picture is painted.
        await delayIpcChannel(app, TMDB_ROW, 2_000);
        const named = await watchPaintedText(page, {
            items: 'app-actor-view',
            named: '',
            text: 'h1',
        });
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`/actor/${PERSON_ID}`));
        await expect(view.locator('h1')).toHaveText('Mara Delvaux');
        await page.screenshot({
            path: test.info().outputPath('acteur-revenu.png'),
        });
        await expect.poll(named).toEqual(['Mara Delvaux']);
        await delayIpcChannel(app, TMDB_ROW, 0);
        // Left on « Films », a little down (5-ACTEUR-RETOUR-EN-HAUT-F4).
        const PILL = '.actor-view__row:last-child .actor-view__kind';
        const films = view.locator(PILL).nth(1);
        await films.click();
        await expect(films).toHaveAttribute('aria-pressed', 'true');
        const filmsSaid = ((await films.textContent()) ?? '').trim();
        await view
            .locator('.actor-view')
            .evaluate((element) => (element.scrollTop = 150));
        await expect(
            card(getXtreamTitle(show)).locator('.actor-card__play')
        ).toBeInViewport({ ratio: 1 });
        await startAndConfirmPlayback(
            page,
            () =>
                card(getXtreamTitle(show)).locator('.actor-card__play').click(),
            1
        );
        await expect(page).toHaveURL(
            new RegExp(`/series/[^/]+/${show.series_id}$`)
        );
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toHaveCount(1);

        // Then where the viewer is, on the same sheet (once its own test,
        // « shows where the viewer is: the bar, « vu », « Nouveau » »): the
        // episode's player closed first, as the film's above.
        await closePlayingDetail(page);
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toHaveCount(0);
        // Its first picture is the place it was left at, not its top.
        const tops = await watchPaintedTop(page, '.actor-view');
        const pressed = await watchPaintedText(page, {
            items: 'app-actor-view',
            named: '',
            text: `${PILL}[aria-pressed="true"]`,
        });
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`/actor/${PERSON_ID}`));
        await page.mouse.move(1, 1);
        await expect(films).toBeVisible();
        await page.screenshot({
            path: test.info().outputPath('acteur-place.png'),
        });
        await expect.poll(tops).toEqual([150]);
        await expect.poll(pressed).toEqual([filmsSaid]);
        // 30 of 100 seconds: started; 97 of 100: seen (90 % and over).
        await page.evaluate(
            async ({ id, positions }) => {
                if (!window.electron)
                    throw new Error('Expected the playback-position bridge');
                for (const position of positions) {
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentType: 'vod',
                        contentXtreamId: position.xtreamId,
                        positionSeconds: position.at,
                        durationSeconds: 100,
                    });
                }
            },
            {
                id: playlistId,
                positions: [
                    { xtreamId: Number(started.stream_id), at: 30 },
                    { xtreamId: Number(seen.stream_id), at: 97 },
                ],
            }
        );
        await page.clock.setFixedTime(fakeNow);
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(
            page,
            new RegExp(`/actor/${PERSON_ID}\\?from=movie-\\d+$`)
        );
        expect(await page.evaluate(() => Date.now())).toBe(fakeNow);
        await expect(view.locator('.actor-view__row')).toHaveCount(2, {
            timeout: 30_000,
        });
        const row = view.locator('.actor-view__row').nth(1);
        const rowCard = (title: string) =>
            row.locator('.actor-card').filter({
                has: page.locator('.actor-card__title').getByText(title, {
                    exact: true,
                }),
            });

        // `.barre`: 4px at the poster's foot, 30 % filled, the gliding
        // gradient; no figure anywhere.
        const startedCard = rowCard(getXtreamTitle(started));
        const bar = startedCard.locator('.actor-card__bar');
        await expect(bar).toBeVisible({ timeout: 20_000 });
        const startedPoster = await box(
            startedCard.locator('.actor-card__poster')
        );
        const barBox = await box(bar);
        expect(barBox.height).toBeCloseTo(4, 0);
        expect(barBox.width).toBeCloseTo(132, 0);
        expect(barBox.y + barBox.height).toBeCloseTo(
            startedPoster.y + startedPoster.height,
            0
        );
        const fill = await box(bar.locator('i'));
        expect(fill.width).toBeCloseTo(132 * 0.3, 0);
        await expect(bar.locator('i')).toHaveCSS(
            'background-image',
            'linear-gradient(90deg, rgb(106, 92, 255), rgb(157, 92, 255), rgb(255, 108, 171))'
        );
        await expect(bar.locator('i')).toHaveCSS('animation-duration', '6s');
        await expect(bar).toHaveCSS(
            'background-color',
            'rgba(238, 238, 242, 0.16)'
        );

        // `.vu`: « 2019 · watched · Inès Garnier », the word in #38d18a.
        const seenCard = rowCard(getXtreamTitle(seen));
        const watched = seenCard.locator('.actor-card__watched');
        await expect(watched).toHaveText('watched');
        await expect(watched).toHaveCSS('color', 'rgb(56, 209, 138)');
        await expect(watched).toHaveCSS('font-style', 'normal');
        await expect(seenCard.locator('.actor-card__sub')).toHaveText(
            /^\s*\d{4}\s*·\s*watched\s*·\s*\S/
        );
        await expect(seenCard.locator('.actor-card__bar')).toHaveCount(0);
        expect(await view.innerText()).not.toMatch(/\d\s*%/);

        // « Nouveau »: what the provider added in the last two weeks and
        // was not played — the Films grid's rule, on the renderer's clock.
        const twoWeeksAgo = fakeNow - 14 * DAY_MS;
        const played = new Set([started, seen]);
        // A5: the film the page was opened from keeps « D'où tu viens »
        // after the reload — before any other mark.
        await expect(
            rowCard(getXtreamTitle(harbor)).locator(
                '.actor-card__badge--origin'
            )
        ).toHaveCount(1);
        let newCount = 0;
        for (const item of owned) {
            const isNew =
                item !== harbor &&
                !played.has(item) &&
                addedAt(item) * 1000 > twoWeeksAgo;
            expect(isNew || item !== fresh).toBe(true);
            const badge = rowCard(getXtreamTitle(item)).locator(
                '.actor-card__badge--new'
            );
            await expect(badge).toHaveCount(isNew ? 1 : 0);
            if (isNew) {
                newCount++;
                await expect(badge).toHaveText('New');
                await expect(badge).toHaveCSS('color', 'rgb(245, 165, 36)');
                await expect(badge).toHaveCSS('padding', '3px 9px');
                await expect(badge).toHaveCSS('font-size', '12.5px');
                await expect(badge).toHaveCSS(
                    'background-color',
                    'rgba(14, 14, 18, 0.82)'
                );
                const mark = await box(badge);
                const under = await box(
                    rowCard(getXtreamTitle(item)).locator('.actor-card__poster')
                );
                expect(mark.x - under.x).toBeCloseTo(8, 0);
                expect(mark.y - under.y).toBeCloseTo(8, 0);
            }
        }
        test.info().annotations.push({
            type: 'nouveau',
            description: `${newCount} new of ${owned.length}`,
        });
        expect(newCount).toBeGreaterThan(0);

        await row.scrollIntoViewIfNeeded();
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('actor-progress-1280.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
