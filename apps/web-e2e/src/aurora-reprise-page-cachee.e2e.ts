import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';
import { selectWebPlayer } from './xtream-series-playback.fixture';

// 3R-TEL-REPRISE-APRES-AUTRE-APPLI-F4 — Hugo, 10 déc. 2026 à 03:03 et 03:08 :
// revenu d'une autre appli sur son téléphone, le film ne reprenait pas là où
// il l'avait laissé ; 13:35, son choix B : la place s'écrit dès que la page
// passe cachée. Chrome peut geler puis jeter un onglet caché sans
// `beforeunload` ni `pagehide` : « hidden » est le dernier signal sûr. Avant,
// la place retenue (jusqu'à 15 s) n'était écrite qu'à la fermeture.

test.use({ serviceWorkers: 'block' });

/** La place écrite pour le film 42, ou null. */
function placeEcrite(page: Page) {
    return page.evaluate(() => {
        const positions = JSON.parse(
            localStorage.getItem('xtream-playback-positions') ?? '{}'
        ) as Record<
            string,
            { contentXtreamId: number; positionSeconds: number }[]
        >;
        const ligne = Object.values(positions)
            .flat()
            .find((row) => row.contentXtreamId === 42);
        return ligne?.positionSeconds ?? null;
    });
}

test('la page passe cachée (une autre appli) : la place retenue du film s’écrit aussitôt', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    const mediaUrl = `${MOCK_SERVER}/stream/tv-video.webm`;
    await page.route('**/stalker?**', async (route) => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('type') !== 'vod') return route.fallback();
        if (url.searchParams.get('action') === 'get_ordered_list')
            return route.fulfill({
                json: {
                    payload: {
                        js: {
                            data: [
                                {
                                    id: '42',
                                    name: 'Film repris',
                                    cmd: mediaUrl,
                                    use_http_tmp_link: 0,
                                    use_load_balancing: 0,
                                },
                            ],
                            total_items: 1,
                        },
                    },
                },
            });
        if (url.searchParams.get('action') === 'create_link')
            return route.fulfill({
                json: { payload: { js: { cmd: mediaUrl } } },
            });
        return route.fallback();
    });
    await selectWebPlayer(page, 'HTML5 video player');
    await page.goto('/');
    await addStalkerPortal(page, {
        name: 'Reprise page cachée',
        mac: '00:1A:79:AF:10:06',
    });
    const cards = page.locator('app-grid-list mat-card');
    await expect(cards).toHaveCount(1);
    await cards.first().click();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const video = page.locator('app-portal-inline-player video').first();
    await expect(video).toBeVisible();
    await expect
        .poll(() =>
            video.evaluate((element) => (element as HTMLVideoElement).duration)
        )
        .toBeGreaterThan(1.5);
    await video.evaluate((element) => (element as HTMLVideoElement).pause());
    await page.clock.install();

    /**
     * Le film joue, à `seconds` : ce que la vidéo dit à l'app 4 fois par
     * seconde. Dit sans déplacer la vraie vidéo, en pause ici : une pause ou un
     * saut s'écrit aussitôt (DEFAUT-PLACE-PAUSE-PAS-ECRITE-F7), et la fin d'un
     * vrai saut se dirait encore une fois, en pause.
     */
    const lireA = (seconds: number) =>
        video.evaluate((element, at) => {
            const dit = { currentTime: at, paused: false, seeking: false };
            for (const [nom, value] of Object.entries(dit))
                Object.defineProperty(element, nom, {
                    configurable: true,
                    writable: true,
                    value,
                });
            element.dispatchEvent(new Event('timeupdate'));
            for (const nom of Object.keys(dit))
                Reflect.deleteProperty(element, nom);
        }, seconds);

    // Plus de 15 s après la dernière écriture : celle-ci part tout de suite.
    await page.clock.fastForward(16_000);
    await lireA(0.1);
    await expect.poll(() => placeEcrite(page)).toBe(0);

    // Une seconde plus tard : retenue (au plus une écriture par 15 s).
    await page.clock.fastForward(1_000);
    await lireA(1.1);
    await page.clock.fastForward(200);
    expect(await placeEcrite(page)).toBe(0);

    // Il passe à une autre appli : la page devient cachée.
    await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'hidden',
        });
        document.dispatchEvent(
            new Event('visibilitychange', { bubbles: true })
        );
    });
    await expect.poll(() => placeEcrite(page)).toBe(1);
});
