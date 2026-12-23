import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { glisserSurLImage } from './phone-finger.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
} from './xtream-series-playback.fixture';

/**
 * Le cadenas du grand lecteur au téléphone (3R-TEL-LECTEUR-VERROU-F5 ;
 * Hugo, 8 déc. 2026 à 03:31-03:32 : « un bouton pour […] verrouiller les
 * commandes du téléphone […] si je clique ou si je balaye sur le lecteur » ;
 * la maquette `lecteur.html:397-409`). Verrouillé : plus aucune commande,
 * un toucher ne fait rien (le film continue) sauf montrer 3 s le rond qui
 * déverrouille. Sur le PC : aucun cadenas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-verrou`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const DEBOUT = { width: 390, height: 844 };
const FICHE = /\/vod\/[^/]+\/[^/]+/;

const lecteur = (page: Page) =>
    page.locator('app-portal-inline-player section.player-shell');
const video = (page: Page) => page.locator('video').first();
const barreDuHaut = (page: Page) => page.locator('.player-shell__phone-top');
const dock = (page: Page) => page.locator('.player-controls__bar');
const cadenas = (page: Page) =>
    page.getByRole('button', { name: 'Verrouiller l’écran', exact: true });
const rond = (page: Page) =>
    page.getByRole('button', { name: 'Déverrouiller l’écran', exact: true });

/** Le .mkv du faux serveur irait à hls.js : la fiche le reçoit en .mp4. */
async function ficheEnMp4(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_vod_info') {
            return route.fallback();
        }
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        body.payload.movie_data.container_extension = 'mp4';
        await route.fulfill({ response, json: body });
    });
}

/** Le compte, l'app en français, la fiche du 1er film, puis « Lire ». */
async function lireUnFilm(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    const base = page.url().replace(/\/vod.*$/, '');
    await page.goto(`${base}/vod`);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const carte = page.locator('app-grid-list mat-card').first();
    await expect(carte).toBeVisible({ timeout: 20_000 });
    await carte.click();
    await page.waitForURL((url) => FICHE.test(url.toString()), {
        timeout: 15_000,
    });
    const bouton = page.locator('[data-testid="vod-primary-action"]');
    await expect(bouton).toBeVisible({ timeout: 20_000 });
    await bouton.click();
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('video')).toHaveCount(1, { timeout: 15_000 });
}

const enPause = (page: Page) =>
    video(page).evaluate((v: HTMLVideoElement) => v.paused);
const temps = (page: Page) =>
    video(page).evaluate((v: HTMLVideoElement) => v.currentTime);

/** Le point du doigt sur l'image : `x`, `y` en fractions de la vidéo. */
async function toucherLaVue(page: Page, x = 0.5, y = 0.5): Promise<void> {
    const b = await video(page).boundingBox();
    expect(b).not.toBeNull();
    if (b) {
        await page.touchscreen.tap(b.x + b.width * x, b.y + b.height * y);
    }
}

/** Un vrai glissement du doigt sur l'image, de `de` à `a` (fractions de sa
 * largeur) ; `avantDeLacher` se vérifie le doigt encore posé. */
const glisser = (
    page: Page,
    de: number,
    a: number,
    avantDeLacher?: () => Promise<void>
): Promise<void> =>
    glisserSurLImage(page, { x: de, y: 0.3 }, { x: a, y: 0.3 }, avantDeLacher);

/** Le film repris à son début, entre deux parties : il ne dure que 30 s. */
const reprendreAuDebut = (page: Page) =>
    video(page).evaluate((v: HTMLVideoElement) => {
        v.currentTime = 0;
    });

/** Les commandes montrées (la barre du haut suit le dock). */
async function commandesMontrees(page: Page): Promise<boolean> {
    const classes = (await barreDuHaut(page).getAttribute('class')) ?? '';
    return !classes.includes('player-shell__phone-top--hidden');
}

/** Touche un bouton de la barre du haut, montrée d'un toucher sur l'image
 * (loin du milieu, où se tient le bouton lecture) si elle est cachée. */
async function toucherEnHaut(page: Page, bouton: Locator): Promise<void> {
    await expect(async () => {
        if (!(await commandesMontrees(page))) {
            await toucherLaVue(page, 0.5, 0.15);
        }
        await bouton.tap({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await routeMovieClip(page);
    await ficheEnMp4(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone le cadenas du lecteur au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('verrouillé : plus de commandes, le film continue, un toucher montre le rond 3 s ; le rond déverrouille ; en grand, l’écran se couche, le bouton le redresse et le cadenas y est ; verrouillé, « retour » ne ferme rien et montre le rond', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await noterOrientation(page);
        await lireUnFilm(page);
        await expect.poll(() => appelsOrientation(page)).toEqual([]);
        await expect
            .poll(
                async () => !(await enPause(page)) && (await temps(page)) > 0,
                {
                    timeout: 20_000,
                }
            )
            .toBe(true);

        // 1. Le cadenas du coin : touché, tout part.
        await expect(
            page.getByRole('button', { name: 'Verrouiller l’écran' })
        ).toBeVisible();
        await toucherEnHaut(page, cadenas(page));
        // verrouillé
        await expect(
            page.locator('[data-testid="inline-player-phone-back"]')
        ).toBeHidden();
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await expect(
            lecteur(page).locator('button').filter({ visible: true })
        ).toHaveCount(0);
        const avant = await temps(page);
        await expect
            .poll(() => temps(page), { timeout: 5_000 })
            .toBeGreaterThanOrEqual(avant + 1);

        // Le dock se cache seul (2,5 s sans geste) : un toucher, verrouillé,
        // ne le montre plus (déverrouillé, il le montrerait).
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/,
            { timeout: 10_000 }
        );

        // 2. Un toucher au milieu de l'image (là où se tient le bouton
        // lecture) : pas de pause, pas de commandes ; le rond.
        await toucherLaVue(page);
        expect(
            await page
                .locator('video')
                .first()
                .evaluate((v: HTMLVideoElement) => v.paused)
        ).toBe(false);
        await expect(
            page.getByRole('button', { name: 'Déverrouiller l’écran' })
        ).toBeVisible();
        await expect(page.getByText('Écran verrouillé')).toBeVisible();
        await expect(
            page.getByText('Touche le cadenas pour déverrouiller')
        ).toBeVisible();
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/
        );

        // Deux touchers rapides, puis le doigt glissé (il avancerait de 11 s) :
        // ni plein écran, ni saut dans le film.
        const avantDouble = await temps(page);
        await toucherLaVue(page, 0.8);
        await toucherLaVue(page, 0.8);
        await glisser(page, 0.2, 0.8);
        expect(await enPause(page)).toBe(false);
        expect(
            await page.evaluate(() => document.fullscreenElement === null)
        ).toBe(true);
        expect(await temps(page)).toBeLessThan(avantDouble + 5);

        // 3. Le rond part tout seul.
        await expect(
            page.getByRole('button', { name: 'Déverrouiller l’écran' })
        ).toBeHidden({ timeout: 4500 });
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);

        // 4. Un toucher, puis le rond : tout revient, les commandes montrées.
        await toucherLaVue(page);
        await rond(page).tap();
        await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        await expect(
            page.locator('[data-testid="inline-player-phone-back"]')
        ).toBeVisible();
        await expect(dock(page)).toHaveClass(/player-controls__bar--visible/);
        await expect.poll(() => commandesMontrees(page)).toBe(true);
        expect(await enPause(page)).toBe(false);

        // Comme avant : cachées seules, un toucher les montre de nouveau.
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/,
            { timeout: 10_000 }
        );
        await toucherLaVue(page, 0.5, 0.15);
        await expect(dock(page)).toHaveClass(/player-controls__bar--visible/);

        // La répétition : verrouillé de nouveau, le même état.
        await toucherEnHaut(page, cadenas(page));
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await expect(
            lecteur(page).locator('button').filter({ visible: true })
        ).toHaveCount(0);
        expect(await enPause(page)).toBe(false);
        await toucherLaVue(page);
        await rond(page).tap();
        await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        await reprendreAuDebut(page);

        // 3R-TEL-COUCHE-SORTIE-BOUTON-F5 (Hugo, TESTS.md du 9 déc. 2026 à
        // 02:30 : « quand le lecteur est couche et que je quitte le grand
        // lecteur en appuyant sur le bouton direct sur le lecteur le tel reste
        // couche et ne revient pas en vertical ») : Chrome garde l'orientation
        // du moment quand le verrou se lève ; le bouton redresse donc l'écran,
        // puis sort.
        await toucherEnHaut(
            page,
            dock(page).getByRole('button', {
                name: 'Passer en plein écran',
                exact: true,
            })
        );
        await expect
            .poll(() => appelsOrientation(page))
            .toEqual(['lock:landscape']);

        await toucherEnHaut(
            page,
            dock(page).getByRole('button', {
                name: 'Quitter le plein écran',
                exact: true,
            })
        );
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(false);
        await expect
            .poll(() => appelsOrientation(page))
            .toEqual(['lock:landscape', 'lock:portrait', 'unlock']);
        expect(await page.evaluate(() => screen.orientation.type)).toBe(
            'portrait-primary'
        );

        // 3R-TEL-CADENAS-PLEIN-ECRAN-F5 (Hugo, 8 déc. 2026 à 14:35 : « quand je
        // met le lecteur en grand vertical ou horizontal je n'ai pas le bouton
        // cadenas ») : le plein écran des commandes vise le lecteur seul ; le
        // cadenas et sa couche y entrent. 3R-TEL-GRAND-COUCHE-SEUL-F5 (Hugo,
        // 8 déc. 2026 à 22:37 : « quand je suis en vertical et que je met en
        // grand le tel se tourne automatiquement ? » ; son choix à 22:48,
        // C420 « B ») : en grand depuis debout, l'écran se couche ; quitté, il
        // est libre.
        await oublierOrientation(page);
        await reprendreAuDebut(page);
        // 3R-TEL-LECTEUR-CAST-F5 : plus de bouton cast de Chrome sur la vidéo.
        expect(
            await video(page).evaluate(
                (v) => (v as HTMLVideoElement).disableRemotePlayback
            )
        ).toBe(true);

        await toucherEnHaut(
            page,
            dock(page).getByRole('button', {
                name: 'Passer en plein écran',
                exact: true,
            })
        );
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(true);
        await expect
            .poll(() => appelsOrientation(page))
            .toEqual(['lock:landscape']);

        expect(
            await page.evaluate(
                () =>
                    !!document.fullscreenElement?.querySelector(
                        '[data-testid="inline-player-lock"]'
                    )
            )
        ).toBe(true);
        await expect(cadenas(page)).toHaveCount(1);

        // Idée 173 (Hugo, 22 déc. 2026 : « le double tap, soit à gauche, soit
        // à droite de l'écran, à avance ou au recul du 10 secondes, mais
        // n'enlève plus le mode plein écran ») : chaque toucher de plus, 10 s
        // de plus ; les commandes restent cachées ; au milieu, deux touchers
        // ne quittent rien non plus. Refait si la machine, chargée, a séparé
        // les deux de plus de 300 ms. Une sortie, même brève, se lirait plus
        // bas (appelsOrientation).
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/,
            { timeout: 10_000 }
        );
        const saut = page.locator('.player-controls__feedback span');
        for (const [cote, x, depart, touchers, dit] of [
            ['droite', 0.85, 2, 2, '+10s'],
            ['droite', 0.85, 2, 3, '+20s'],
            ['gauche', 0.15, 25, 2, '-10s'],
            ['gauche', 0.15, 25, 3, '-20s'],
        ] as const) {
            await expect(async () => {
                // Le saut d'avant effacé : un toucher ne s'y ajoute plus.
                await expect(saut).toHaveCount(0);
                await video(page).evaluate((v, t) => {
                    (v as HTMLVideoElement).currentTime = t;
                }, depart);
                for (let n = 0; n < touchers; n++) {
                    await toucherLaVue(page, x, 0.3);
                }
                // Il ne reste que 700 ms : son image aussitôt.
                await expect(saut).toHaveText(dit, { timeout: 600 });
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath(`touchers-${cote}-${touchers}.png`),
                });
                const arrivee = depart + parseInt(dit, 10);
                expect(Math.abs((await temps(page)) - arrivee)).toBeLessThan(3);
            }).toPass({ timeout: 20_000 });
            await expect(dock(page)).not.toHaveClass(
                /player-controls__bar--visible/
            );
        }
        await expect(saut).toHaveCount(0);
        await toucherLaVue(page, 0.5, 0.3);
        await toucherLaVue(page, 0.5, 0.3);
        await expect.poll(() => enPause(page)).toBe(false);
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(true);

        // Idée 180 (« tu glisses le doigt vers la droite ou la gauche, n'importe
        // où sur l'image ; l'heure visée s'affiche en grand, et le film y va
        // quand tu lâches ») : un seul saut, au lâcher ; les commandes restent
        // cachées. 60 % de la largeur, au carré, d'un film de 30 s : 11 s.
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/,
            { timeout: 10_000 }
        );
        await video(page).evaluate(async (v) => {
            const film = v as HTMLVideoElement;
            film.currentTime = 5;
            await new Promise((fini) =>
                film.addEventListener('seeked', fini, { once: true })
            );
            film.dataset['sauts'] = '0';
            film.addEventListener('seeking', () => {
                film.dataset['sauts'] = String(
                    Number(film.dataset['sauts']) + 1
                );
            });
        });
        await glisser(page, 0.2, 0.8, async () => {
            await expect(
                page.locator('.player-controls__feedback small')
            ).toHaveText('+0:11');
            await page.screenshot({
                path: test.info().outputPath('glisser-le-doigt.png'),
            });
            await expect(video(page)).toHaveAttribute('data-sauts', '0');
        });
        await expect
            .poll(async () => Math.abs((await temps(page)) - 17))
            .toBeLessThan(3);
        await expect(video(page)).toHaveAttribute('data-sauts', '1');
        await expect(dock(page)).not.toHaveClass(
            /player-controls__bar--visible/
        );
        await reprendreAuDebut(page);

        await toucherEnHaut(page, cadenas(page));
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        expect(
            await page.evaluate(
                () =>
                    !!document.fullscreenElement?.querySelector(
                        '[data-testid="inline-player-lock-layer"]'
                    )
            )
        ).toBe(true);
        await expect(
            page.locator('[data-testid="inline-player-lock-layer"]')
        ).toHaveCount(1);
        // Plus de commandes, comme dans le grand lecteur (essai d'avant).
        await expect(
            lecteur(page).locator('button').filter({ visible: true })
        ).toHaveCount(0);

        await toucherLaVue(page);
        await expect(rond(page)).toBeVisible();
        expect(
            await page.evaluate(
                () =>
                    !!document.fullscreenElement?.querySelector(
                        '[data-testid="inline-player-unlock"]'
                    )
            )
        ).toBe(true);
        expect(await enPause(page)).toBe(false);
        expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(
            true
        );

        await rond(page).tap();
        await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(
            true
        );

        // Reverrouillé, puis le plein écran quitté : le verrou suit ses
        // règles d'avant (il reste), sa couche revient sur le grand lecteur.
        await toucherEnHaut(page, cadenas(page));
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await page.evaluate(() => document.exitFullscreen());
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(false);
        await expect
            .poll(() => appelsOrientation(page))
            .toEqual(['lock:landscape', 'unlock']);
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await expect(
            page.locator('[data-testid="inline-player-lock-layer"]')
        ).toHaveCount(1);
        await expect(
            lecteur(page).locator(
                ':scope > [data-testid="inline-player-lock-layer"]'
            )
        ).toBeVisible();

        // 3R-TEL-CADENAS-BOUTONS-F5 (Hugo, 8 déc. 2026 à 14:35 : « les boutons
        // en bas ils ne sont pas verrouillés ») : verrouillé, le « retour »
        // d'Android ne fait que montrer le rond, deux fois ; déverrouillé,
        // comme avant (le grand lecteur passe en mini). L'accueil et les
        // onglets de Chrome, aucune page ne peut les tenir.
        await reprendreAuDebut(page);
        const adresse = page.url();
        const couche = page.locator('[data-testid="inline-player-lock-layer"]');
        const mini = page.locator('[data-testid="mini-player"]');
        const entrees = await page.evaluate(() => history.length);

        await page.goBack();
        await expect(couche).toBeVisible();
        await expect(rond(page)).toBeVisible();
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await expect(mini).toHaveCount(0);
        expect(page.url()).toBe(adresse);
        expect(await enPause(page)).toBe(false);

        // Le rond s'efface (3 s), un 2e retour le remontre.
        await expect(rond(page)).toHaveCount(0, { timeout: 6_000 });
        await page.goBack();
        await expect(couche).toBeVisible();
        await expect(rond(page)).toBeVisible();
        await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
        await expect(mini).toHaveCount(0);
        expect(page.url()).toBe(adresse);
        expect(await page.evaluate(() => history.length)).toBe(entrees);

        // Déverrouillé : le retour d'avant, le grand lecteur en mini.
        await rond(page).tap();
        await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        await page.goBack();
        await expect(mini).toBeVisible();
        await expect(couche).toHaveCount(0);
    });
});

/** Les appels de la page à l'orientation de l'écran, notés (Chrome sans
 * téléphone refuse le verrou : on le remplace pour voir ce qu'elle demande).
 * Comme un vrai téléphone, l'écran verrouillé couché se dit couché : sans
 * cela, l'événement `change` du plein écran le dirait encore debout, et
 * l'app le recoucherait — ce qu'elle doit faire quand c'est vrai. */
async function noterOrientation(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const appels: string[] = [];
        (window as unknown as { __orientation: string[] }).__orientation =
            appels;
        const orientation = screen.orientation;
        let sens: OrientationType = orientation.type;
        Object.defineProperty(orientation, 'type', { get: () => sens });
        orientation.lock = ((sorte: string) => {
            appels.push(`lock:${sorte}`);
            if (sorte === 'landscape') sens = 'landscape-primary';
            if (sorte === 'portrait') sens = 'portrait-primary';
            return Promise.resolve();
        }) as typeof orientation.lock;
        orientation.unlock = () => {
            appels.push('unlock');
        };
    });
}

const appelsOrientation = (page: Page) =>
    page.evaluate(
        () =>
            (window as unknown as { __orientation?: string[] }).__orientation ??
            []
    );

/** Une partie neuve : ses propres appels, l'écran déjà revenu debout. */
const oublierOrientation = (page: Page) =>
    page.evaluate(() => {
        const appels = (window as unknown as { __orientation?: string[] })
            .__orientation;
        if (appels) appels.length = 0;
    });
