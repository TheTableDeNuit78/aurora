import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    routeMovieClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * « Compte plein » sur les fiches (C97, Hugo, 20 nov. 2026 à 20:49 : « dans
 * C97 les 3 taches sont des regressions fait le ») : la maquette validée le
 * 17 nov. (notes/maquettes-validees/compte-plein.html) demande avant qu'un
 * film ou un épisode démarre quand toutes les places du compte sont prises
 * ailleurs. Annuler ne lance rien ; « Lancer quand même » lance ; l'épisode
 * suivant, pendant que l'app lit déjà sur ce compte, ne demande plus rien.
 * Le faux serveur : `plein:plein`, une place sur une, prise
 * (apps/xtream-mock-server/src/app/aurora-scenarios.ts).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @compte-plein`
 */

const COMPTE = { username: 'plein', password: 'plein' };
/** Ce que l'app garde sur le disque : `OTHERS_SEEN_KEY`, `STOPPED_STREAMS_KEY`. */
const QUELQU_UN_VU = 'aurora-others-seen';
const FILMS_LACHES = 'aurora-stopped-streams';

async function api<T>(
    request: APIRequestContext,
    action: string,
    params: Record<string, string> = {}
): Promise<T> {
    const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
        params: { ...COMPTE, action, ...params },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as T;
}

const feuille = (page: Page) =>
    page.locator('[data-test-id="account-full-sheet"]');
const lecteur = (page: Page) => page.locator('app-portal-inline-player');
const video = (page: Page) => lecteur(page).locator('video');

/**
 * Le lecteur HTML5 (un .mp4 servi par un petit clip), le compte, puis l'app
 * en français par Réglages › Général : les réglages enregistrés portent la
 * langue, et l'emportent sur l'indice du démarrage.
 */
async function preparer(page: Page): Promise<void> {
    await selectWebPlayer(page, 'HTML5 video player');
    await addXtreamPortal(page, { name: 'Compte plein', ...COMPTE });
    const portail = page.url();
    await page.goto('/workspace/settings/general');
    await page.locator('[data-test-id="select-language"]').click();
    await page.locator('mat-option[data-test-id="fr"]').click();
    const enregistrer = page.locator('[data-test-id="save-settings"]');
    await enregistrer.click();
    await expect(enregistrer).toBeHidden();
    await page.goto(portail);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
}

async function ouvrirCarte(page: Page, categorie: string, titre: string) {
    const item = page
        .locator('.context-panel .category-item')
        .filter({ hasText: categorie })
        .first();
    await expect(item).toBeVisible({ timeout: 10_000 });
    await item.click();
    const carte = page
        .locator('app-grid-list mat-card')
        .filter({ hasText: titre })
        .first();
    await expect(carte).toBeVisible({ timeout: 10_000 });
    await carte.click();
}

/** La feuille ouverte : le libellé et la phrase de la maquette. */
async function feuilleOuverte(page: Page): Promise<void> {
    await expect(feuille(page)).toBeVisible({ timeout: 10_000 });
    await expect(feuille(page)).toContainText('Compte plein');
    await expect(feuille(page)).toContainText(
        'Ce compte est déjà utilisé sur un autre appareil.'
    );
}

/**
 * Le panneau retouché par Hugo le 27 nov. 2026 (02:24 : « le carré est trop
 * grand […] trop d'espace à droite » ; « de la couleur en gros comme l'app » ;
 * 02:27 : « compte plein, tu peux un peu le monter ») : le cadre s'arrête à
 * son contenu (40 px de marge et 1 px de bord, rien de plus), l'étiquette a de
 * l'air sous elle, « Lancer quand même » a le violet de l'app. L'ancien cadre
 * de 640 px laissait 260 px vides à droite : ce verrou tombait sur lui.
 */
async function cadreALaTaille(page: Page): Promise<void> {
    const mesure = await feuille(page).evaluate((cadre) => {
        const droite = (el: Element | null) =>
            el ? el.getBoundingClientRect().right : 0;
        const phrase = cadre.querySelector('.account-full-sheet__phrase');
        const texte = document.createRange();
        if (phrase) texte.selectNodeContents(phrase);
        const finDuTexte = Math.max(
            0,
            ...[...texte.getClientRects()].map((r) => r.right)
        );
        const boutons = [...cadre.querySelectorAll('button')];
        const finDesBoutons = Math.max(0, ...boutons.map((b) => droite(b)));
        const etiquette = cadre
            .querySelector('.account-full-sheet__label')
            ?.getBoundingClientRect();
        const depart = cadre.querySelector(
            '[data-test-id="account-full-start"]'
        );
        return {
            videADroite:
                cadre.getBoundingClientRect().right -
                Math.max(finDuTexte, finDesBoutons),
            airSousEtiquette:
                (phrase?.getBoundingClientRect().top ?? 0) -
                (etiquette?.bottom ?? 0),
            fondDuDepart: depart
                ? getComputedStyle(depart).backgroundImage
                : '',
        };
    });
    expect(mesure.videADroite).toBeLessThanOrEqual(42);
    expect(mesure.airSousEtiquette).toBeGreaterThanOrEqual(12);
    expect(mesure.fondDuDepart).toContain('rgb(106, 92, 255)');
}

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

// 1280 × 800 : le cadre de la maquette, pour poser la capture à côté.
test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@compte-plein la fiche d’un film demande avant de lancer ; Aurora rouverte reconnaît le film qu’elle vient de lâcher, et demande un soir où quelqu’un d’autre était là', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    const [categorie] = await api<Array<{ category_name: string }>>(
        request,
        'get_vod_categories'
    );
    const [film] = await api<Array<{ name: string; stream_id: number }>>(
        request,
        'get_vod_streams'
    );
    await routeMovieClip(page);
    await ficheEnMp4(page);
    await preparer(page);
    await ouvrirCarte(page, categorie.category_name, film.name);

    // Un film s'ouvre à son premier octet ; ses autres morceaux se demandent en
    // jouant.
    const ouvertures: string[] = [];
    page.on('request', (demande) => {
        if (
            demande.url().endsWith(`/${film.stream_id}.mp4`) &&
            demande.headers()['range'] === 'bytes=0-'
        )
            ouvertures.push(demande.url());
    });
    const lire = page.locator('[data-testid="vod-primary-action"]');
    await lire.click();
    await feuilleOuverte(page);
    await cadreALaTaille(page);
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('compte-plein-film.png'),
    });

    // Annuler : rien ne démarre, la fiche reste prête.
    await feuille(page).locator('[data-test-id="account-full-cancel"]').click();
    await expect(feuille(page)).toHaveCount(0);
    await expect(lecteur(page)).toHaveCount(0);
    await expect(lire).toBeEnabled();
    expect(ouvertures).toHaveLength(0);

    // « Lancer quand même » : le film démarre.
    await lire.click();
    await feuilleOuverte(page);
    await feuille(page).locator('[data-test-id="account-full-start"]').click();
    await expect(feuille(page)).toHaveCount(0);
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
    await expect
        .poll(() =>
            video(page).evaluate((el) => (el as HTMLVideoElement).currentSrc)
        )
        .toContain(`/${film.stream_id}.mp4`);
    // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4 : demandé avant le dessin
    // de son lecteur, qui prend cette vidéo-là : ouvert une seule fois, sinon
    // un compte à une place refuserait la seconde.
    await expect
        .poll(() =>
            video(page).evaluate((el) => (el as HTMLVideoElement).readyState)
        )
        .toBeGreaterThanOrEqual(1);
    expect(ouvertures).toHaveLength(1);

    // C319 b (3R-COMPTE-PLEIN-RELANCE, Hugo, 3 déc. 2026 à 14:14 : « (b) ») : le
    // fournisseur compte encore ~5 min le film qu'Aurora vient d'arrêter. Aurora
    // fermée puis rouverte dans ces minutes le reconnaît pour le sien : plus de
    // « Compte plein » à tort. Le faux serveur garde sa place prise (une sur une),
    // comme le vrai le film d'avant.
    const lu = () =>
        video(page).evaluate((el) => (el as HTMLVideoElement).currentSrc);
    // Un jour où l'app n'a vu personne d'autre : ce qu'elle a noté à la
    // première feuille est mis de côté, pour la suite.
    const vu = await page.evaluate((cle) => {
        const note = localStorage.getItem(cle);
        localStorage.removeItem(cle);
        return note;
    }, QUELQU_UN_VU);
    expect(vu).toContain(`"${COMPTE.username}":`);
    // Aurora fermée pendant le film, puis rouverte aussitôt.
    await page.reload();
    await expect(lire).toBeEnabled({ timeout: 15_000 });
    await lire.click();
    await expect
        .poll(lu, { timeout: 15_000 })
        .toContain(`/${film.stream_id}.mp4`);
    await expect(feuille(page)).toHaveCount(0);
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('compte-plein-relance.png'),
    });

    // DEFAUT-PARENT-COUPE-SIX-MINUTES (C655 = 3, C684 = A, Hugo, 24 déc. 2026 à
    // 20:41) : le même film, lâché il y a une minute, un soir où quelqu'un
    // d'autre était là : la place peut être la sienne, l'app demande.
    await page.addInitScript(
        ({ cle, note, laches }) => {
            localStorage.setItem(cle, note);
            const arrets: { at: number }[] = JSON.parse(
                localStorage.getItem(laches) ?? '[]'
            );
            localStorage.setItem(
                laches,
                JSON.stringify(
                    arrets.map((arret) => ({ ...arret, at: arret.at - 60_000 }))
                )
            );
        },
        { cle: QUELQU_UN_VU, note: vu ?? '', laches: FILMS_LACHES }
    );
    await page.reload();
    await expect(lire).toBeEnabled({ timeout: 15_000 });
    // Le film est bien parmi ceux que l'app sait à elle, comme juste avant.
    expect(
        await page.evaluate((cle) => localStorage.getItem(cle), FILMS_LACHES)
    ).toContain(`/${film.stream_id}.`);
    await lire.click();
    await expect(feuille(page)).toBeVisible({ timeout: 10_000 });
    await expect(lecteur(page)).toHaveCount(0);
});

test('@compte-plein la fiche d’une série demande avant le premier épisode, pas avant le suivant', async ({
    page,
    request,
}, testInfo) => {
    const [categorie] = await api<
        Array<{ category_id: string; category_name: string }>
    >(request, 'get_series_categories');
    const [serie] = await api<Array<{ name: string; series_id: number }>>(
        request,
        'get_series',
        { category_id: categorie.category_id }
    );
    const info = await api<{ episodes: Record<string, Array<{ id: string }>> }>(
        request,
        'get_series_info',
        { series_id: String(serie.series_id) }
    );
    const [premier, second] = Object.values(info.episodes)[0];
    await routeEpisodeClip(page);
    await rewriteSeriesEpisodesToMp4(page);
    await preparer(page);
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    await ouvrirCarte(page, categorie.category_name, serie.name);

    const episodes = page.locator('.episode-item');
    await expect(episodes).toHaveCount(2, { timeout: 15_000 });
    await episodes.first().click();
    await feuilleOuverte(page);
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('compte-plein-serie.png'),
    });

    // Annuler : ni lecteur, ni épisode en cours.
    await feuille(page).locator('[data-test-id="account-full-cancel"]').click();
    await expect(feuille(page)).toHaveCount(0);
    await expect(lecteur(page)).toHaveCount(0);

    // « Lancer quand même » : le premier épisode démarre.
    await episodes.first().click();
    await feuilleOuverte(page);
    await feuille(page).locator('[data-test-id="account-full-start"]').click();
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
    await expect
        .poll(() =>
            video(page).evaluate((el) => (el as HTMLVideoElement).currentSrc)
        )
        .toContain(`/${premier.id}.mp4`);

    // Le suivant : l'app lit déjà sur ce compte, il prend sa place sans
    // rien demander.
    await episodes.nth(1).click();
    await expect
        .poll(() =>
            video(page).evaluate((el) => (el as HTMLVideoElement).currentSrc)
        )
        .toContain(`/${second.id}.mp4`);
    await expect(feuille(page)).toHaveCount(0);
});
