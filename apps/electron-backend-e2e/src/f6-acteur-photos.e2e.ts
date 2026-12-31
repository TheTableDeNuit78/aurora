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
    await expect(page.locator('app-actor-view mat-spinner')).toBeVisible({
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
    await whileAsked();
    answer();
    await expect(
        page.locator('app-actor-view .actor-card').first()
    ).toBeVisible({ timeout: 20_000 });
}

// UN ESSAI JETABLE, jamais commité (la 6, 31 déc. 2026) : les photos avant et après.
test.describe.configure({ retries: 0 });
test('les photos de la page d un acteur, TMDB retenu puis répondu', async ({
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
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const photo = async (nom: string) => {
        await page.waitForTimeout(600);
        await page.screenshot({ path: test.info().outputPath(nom) });
    };
    try {
        await page.setViewportSize({ width: 1280, height: 800 });
        await openActorSheet(
            page,
            ['Black Harbor', ...titles],
            [SERIES_CREDIT],
            () => photo('acteur-attend-1280.png')
        );
        await photo('acteur-arrive-1280.png');
    } finally {
        await closeElectronApp(app);
    }
});
