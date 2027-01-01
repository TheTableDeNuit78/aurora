import type { Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';

test('@downloads explains desktop availability without exposing file actions in the PWA', async ({
    page,
}) => {
    await page.goto('/workspace/downloads');
    await expect(
        page.getByRole('heading', { name: 'Downloads not available' })
    ).toBeVisible();
    await expect(
        page.getByText('This feature is only available in the desktop app')
    ).toBeVisible();
    await expect(page.locator('.downloads__header-actions')).toHaveCount(0);
    await expect(page.locator('.downloads__filters')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    const message = page.locator('.downloads__message');
    await expect(message).toBeVisible();
    expect(
        await message.evaluate((el) => el.scrollWidth <= el.clientWidth)
    ).toBe(true);
});

const GO = 1024 ** 3;
const AFFICHE = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#2b3a5c"/></svg>`;

/** Une ligne de la file du téléphone, comme `FilmDownloads.java` la dit. */
function ligne(id: number, title: string, status: string, plus: object = {}) {
    return {
        id,
        playlistId: 'salon',
        xtreamId: id,
        contentType: 'vod',
        title,
        url: `http://fournisseur.example.test/movie/${id}.mkv`,
        posterUrl: `https://affiches.example.test/${id}.svg`,
        status,
        fileAvailability: 'available',
        bytesDownloaded: status === 'completed' ? 2 * GO : 0,
        totalBytes: 2 * GO,
        filePath: `${id}/${title}.mkv`,
        ...plus,
    };
}

const FILE = [
    ligne(1, 'Le Dernier Observatoire', 'downloading', {
        bytesDownloaded: 0.7 * GO,
    }),
    ligne(
        2,
        'La Traversée des mers du Nord : une très longue expédition',
        'queued'
    ),
    ligne(3, 'Le Signal', 'queued'),
    ligne(4, 'La Carte des lieux calmes', 'paused', {
        errorMessage: `DOWNLOAD_WAITS_FOR_SPACE (${5 * GO})`,
    }),
    ligne(5, 'Les Lumières de la ville', 'failed', {
        errorMessage: 'DOWNLOAD_REFUSED (403)',
    }),
    ...['Dune', 'Le Phare', 'Une très longue nuit sur la côte de verre'].map(
        (title, at) => ligne(10 + at, title, 'completed')
    ),
    ...[1, 2, 3].map((episodeNumber) =>
        ligne(
            20 + episodeNumber,
            `La Côte de verre - S01E0${episodeNumber} - Épisode ${episodeNumber}`,
            'completed',
            {
                contentType: 'episode',
                seriesXtreamId: 90,
                seasonNumber: 1,
                episodeNumber,
            }
        )
    ),
    // Une émission passée (6.5), le 30 décembre 2026 à 20 h, à Paris.
    ligne(30, 'Les Grandes Traversées : au bout du monde', 'completed', {
        contentType: 'catchup',
        catchup: {
            channelName: 'La Chaîne des grands voyages',
            startTimestamp: Date.UTC(2026, 11, 30, 19) / 1000,
            stopTimestamp: Date.UTC(2026, 11, 30, 21) / 1000,
        },
        filePath: '30/Les Grandes Traversées.ts',
    }),
];

/** L'app du téléphone autour de la page, sa file remplacée (`phone.js`). */
async function dansLApp(page: Page) {
    await page.route('https://affiches.example.test/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: AFFICHE })
    );
    await page.addInitScript((lignes) => {
        localStorage.setItem('iptvnator:preferred-language', 'fr');
        const suivent = new Set<() => void>();
        let file = lignes;
        const reseau = {
            state: 'internet',
            counted: false,
            abroad: false,
            saving: false,
            waits: false,
        };
        const app = {
            tell: () => undefined,
            network: reseau,
            downloads: {
                downloadsGetList: async () => file,
                downloadsGetDefaultFolder: async () => 'phone',
                downloadsDiskSpace: async () => ({
                    freeBytes: 6 * 1024 ** 3,
                    ready: [],
                }),
                downloadsWatches: async () => undefined,
                onDownloadsUpdate: (suit: () => void) => {
                    suivent.add(suit);
                    return () => suivent.delete(suit);
                },
            },
        };
        Object.assign(window, {
            AuroraPhone: app,
            /** Le Wi-Fi s'en va : ce qui venait attend, puis l'app le dit. */
            sansWifi: () => {
                file = file.map((film) =>
                    film.status === 'downloading'
                        ? { ...film, status: 'queued' }
                        : film
                );
                app.network = { ...reseau, counted: true, waits: true };
                window.dispatchEvent(
                    new CustomEvent('aurora:app', {
                        detail: { order: 'network' },
                    })
                );
                suivent.forEach((suit) => suit());
            },
        });
    }, FILE);
}

/** Rien ne dépasse de l'écran, ni la page ni ce qu'elle montre. */
async function tientEnLargeur(page: Page) {
    await expect
        .poll(() =>
            page.evaluate(() => {
                const large = document.documentElement.clientWidth;
                const sortis = Array.from(
                    document.querySelectorAll(
                        '.downloads button, .downloads article, .downloads h1, .downloads__folder, .download-queue__item, .library-list__row, .library-list__bar'
                    )
                ).filter((e) => {
                    const { left, right, width } = e.getBoundingClientRect();
                    // Les filtres et les onglets défilent sur le côté.
                    const defile = e.closest(
                        '.downloads__filter-track, .downloads__tabs'
                    );
                    return width > 0 && !defile && (left < 0 || right > large);
                });
                return {
                    page: document.documentElement.scrollWidth <= large,
                    sortis: sortis.map((e) => e.className),
                };
            })
        )
        .toEqual({ page: true, sortis: [] });
}

test.describe('dans l’app du téléphone (6.3)', () => {
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        serviceWorkers: 'block',
        testIdAttribute: 'data-test-id',
        timezoneId: 'Europe/Paris',
    });

    test('@downloads @telephone montre ce que le téléphone garde, sans rien de ce que seul un PC a', async ({
        page,
    }) => {
        await dansLApp(page);
        await page.goto('/workspace/downloads');
        const film = (id: number) =>
            page.getByTestId(`download-queue-item-${id}`);
        await expect(film(1)).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('downloads-free-space')).toBeVisible();
        for (const duPc of [
            'downloads-change-folder',
            'download-waits-for-network',
        ]) {
            await expect(page.getByTestId(duPc)).toHaveCount(0);
        }
        await expect(film(4)).toContainText('de libre sur ton téléphone');
        await expect(
            film(4).getByRole('button', { name: 'Faire de la place' })
        ).toBeVisible();
        await tientEnLargeur(page);
        await pictureForCase(page, 'tel-telechargements-en-cours');

        await page.evaluate(() =>
            (window as unknown as { sansWifi(): void }).sansWifi()
        );
        const attend = page.getByTestId('download-waits-for-network');
        await expect(attend).toHaveText(
            Array(3).fill('Il attend le Wi-Fi, puis continuera tout seul.')
        );
        await tientEnLargeur(page);
        await pictureForCase(page, 'tel-telechargements-attend-le-wifi');

        const garde = page.getByTestId('downloads-tab-disk');
        await expect(garde).toContainText('Sur le téléphone');
        await garde.tap();
        const films = page.getByTestId('downloads-library-section');
        await expect(films).toContainText('Dune');
        await expect(films).toContainText('La Côte de verre');
        await expect(films).toContainText('Les Grandes Traversées');
        await tientEnLargeur(page);
        await pictureForCase(page, 'tel-telechargements-gardes');

        await page.getByTestId('downloads-disk-view-list').tap();
        const enListe = page.getByTestId('library-list');
        const dune = enListe.getByRole('button', { name: 'Dune', exact: true });
        await expect(dune).toBeVisible();
        expect((await dune.boundingBox())?.width).toBeGreaterThan(30);
        await enListe.getByTestId('library-list-check').first().tap();
        await expect(page.getByTestId('library-list-bar')).toBeVisible();
        await tientEnLargeur(page);
        await pictureForCase(page, 'tel-telechargements-liste');
        await page.getByTestId('library-list-uncheck').tap();
        await page.getByTestId('downloads-disk-view-posters').tap();

        await films
            .locator('article', { hasText: 'Dune' })
            .locator('.download-library__more')
            .tap();
        await expect(page.getByRole('menuitem').first()).toBeVisible();
        const menu = await page.getByRole('menuitem').allInnerTexts();
        expect(menu.join('\n')).toContain('Retirer du téléphone');
        expect(menu.join('\n')).not.toMatch(/dossier|disque|corbeille/i);
        await pictureForCase(page, 'tel-telechargements-menu');

        // Une émission passée a sa fiche : le téléphone n'a pas d'autre
        // lecteur pour elle (6.5). Rien d'un film n'y est.
        await page.goto('/workspace/downloads/30');
        const passee = page.getByTestId('offline-aired');
        await expect(passee).toHaveText(
            /^\s*La Chaîne des grands voyages ·\s+30 déc\. 2026,\s+20:00\s*$/
        );
        await expect(
            page.locator('[data-testid="offline-play"]')
        ).toBeVisible();
        await expect(
            page.locator('[data-testid="view-in-portal"]')
        ).toHaveCount(0);
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        document.documentElement.scrollWidth <=
                        document.documentElement.clientWidth
                )
            )
            .toBe(true);
        const { x, width } = (await passee.boundingBox()) ?? {
            x: -1,
            width: 0,
        };
        expect(x >= 0 && x + width <= 390).toBe(true);
        await pictureForCase(page, 'tel-emission-gardee');
    });
});
