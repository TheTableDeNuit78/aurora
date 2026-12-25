import { copyFileSync, mkdirSync, truncateSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

// Pictures of « Mes fichiers », before and after: thrown away, never committed.
// Files of one minute, films of two hours: refused by their length, as Hugo's.
const SAGA = { id: 10, name: 'Star Wars - Saga' };
const FILMS = [
    {
        id: 1893,
        title: 'Star Wars, épisode I - La Menace fantôme',
        original_title: 'Star Wars: Episode I - The Phantom Menace',
        release_date: '1999-05-19',
        runtime: 133,
        overview: 'La Fédération du commerce assiège la planète Naboo.',
    },
    {
        id: 1891,
        title: "L'Empire contre-attaque",
        original_title: 'The Empire Strikes Back',
        release_date: '1980-05-20',
        runtime: 124,
        overview: "L'Empire a retrouvé les rebelles sur la planète Hoth.",
    },
    {
        id: 1894,
        title: "Star Wars, épisode II - L'Attaque des clones",
        original_title: 'Star Wars: Episode II - Attack of the Clones',
        release_date: '2002-05-15',
        runtime: 132,
        overview: 'Dix ans ont passé. Anakin protège Padmé Amidala.',
    },
].map((film) => ({
    ...film,
    backdrop_path: `/${film.id}-fond.jpg`,
    poster_path: `/${film.id}.jpg`,
    vote_average: 7.5,
}));
const FILES = [
    'Star.Wars.L.Attaque.Des.Clones.2001.mkv',
    'Star.Wars.L.Empire.Contre.Attaque.mkv',
    'Star.Wars.La.Menace.Fantome.mkv',
];

async function routeTmdb(page: Page): Promise<void> {
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/search/movie')) {
            return route.fulfill({ json: { results: FILMS } });
        }
        const film = FILMS.find(({ id }) =>
            url.pathname.endsWith(`/movie/${id}`)
        );
        if (!film) return route.fulfill({ status: 404, json: {} });
        const cast = ['Ewan McGregor', 'Natalie Portman', 'Mark Hamill'].map(
            (name, at) => ({ character: 'Rôle', id: at + 1, name, order: at })
        );
        return route.fulfill({
            json: {
                ...film,
                belongs_to_collection: SAGA,
                credits: { cast, crew: [] },
            },
        });
    });
    await page.route('https://image.tmdb.org/**', (route) => {
        const asked = route.request().url();
        const film = FILMS.find(({ id }) => asked.includes(`/${id}`));
        if (!film) return route.fulfill({ status: 404, body: '' });
        const isWide = asked.includes('-fond');
        const [width, height] = isWide ? [1280, 720] : [300, 450];
        const fill = `hsl(${(film.id % 10) * 60 + 20}, 45%, 36%)`;
        const words = isWide ? '' : `Affiche ${film.release_date.slice(0, 4)}`;
        return route.fulfill({
            contentType: 'image/svg+xml',
            body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${fill}"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="34" text-anchor="middle">${words}</text></svg>`,
        });
    });
}

test('@electron the three Star Wars of « Mes fichiers », in pictures', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await routeTmdb(page);
        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);

        const folder = join(dataDir, 'e2e-star-wars');
        mkdirSync(folder);
        for (const name of FILES) {
            const video = join(folder, name);
            copyFileSync(
                join(
                    workspaceRoot,
                    'apps/xtream-mock-server/src/fixtures/episode.mkv'
                ),
                video
            );
            // Any smaller, a video is not a film.
            truncateSync(video, 11 * 1024 * 1024);
        }
        await app.electronApp.evaluate(({ dialog }, chosen) => {
            dialog.showOpenDialog = async () =>
                ({
                    canceled: false,
                    filePaths: [chosen],
                }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
        }, folder);
        await navigateWithinWorkspace(page, '/workspace/downloads');
        await page.getByTestId('downloads-tab-files').click();
        await page
            .getByTestId('downloads-files-no-folder')
            .getByTestId('downloads-files-add')
            .click();
        const cards = page.getByTestId('downloads-files').locator('mat-card');
        await expect(cards).toHaveCount(3, { timeout: 20_000 });
        await expect
            .soft(cards)
            .toHaveText([/2002/, /1980/, /1999/], { timeout: 20_000 });
        await expect
            .soft(cards.locator('img[src*="image.tmdb.org"]'))
            .toHaveCount(3);
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('star-wars-liste.png'),
            animations: 'disabled',
        });

        await cards.filter({ hasText: /Clones/ }).click();
        await expect(
            page.locator('[data-testid="pc-library-play"]')
        ).toBeVisible();
        await expect
            .soft(page.getByText('Anakin protège'))
            .toBeVisible({ timeout: 20_000 });
        await expect
            .soft(page.locator('app-meta-chip').filter({ hasText: '2002' }))
            .toHaveCount(1);
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath('star-wars-fiche.png'),
            animations: 'disabled',
        });
    } finally {
        await closeElectronApp(app);
    }
});
