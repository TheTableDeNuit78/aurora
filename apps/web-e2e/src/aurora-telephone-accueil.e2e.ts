// 3R-TEL-ACCUEIL-F5 — l'Accueil au téléphone tenu debout, comme sa maquette
// (`notes/maquettes-appareils/maquettes/accueil.html`) ; le PC ne change pas.
// Hugo, 7 déc. 2026 à 19:53 : « fait les ecrans de telephone » ; 9 déc. à 03:02 :
// « tu termines les maquettes du telephone ». Les affiches gardent le titre
// dessous et la langue en bas à droite, comme le PC (C265 a, 1 déc. 2026).
import type { Page, Route } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import { tropPetits } from './touch-target.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
/** 24 films et 24 séries, datés comme un vrai fournisseur les date. */
const NOUVEAUTES = { username: 'nouveautes', password: 'nouveautes' };
const TELEPHONE = { width: 390, height: 844 };
const PC = { width: 1280, height: 900 };

type Fiche = { cle: string; type: 'movie' | 'series' | 'live'; titre: string };

const FICHES: readonly Fiche[] = [
    { cle: 'movie:99999', type: 'movie', titre: 'Film en cours' },
    { cle: 'movie:99998', type: 'movie', titre: 'Un film gardé' },
    { cle: 'series:99997', type: 'series', titre: 'Une série gardée' },
    { cle: 'live:99201', type: 'live', titre: 'Chaîne gardée' },
];

/**
 * Le compte ajouté ; un film en cours (Reprendre), deux affiches et une
 * chaîne en favoris, la chaîne et le film vus ; l'app en français.
 */
async function preparer(page: Page, compte = COMPTE): Promise<void> {
    await addXtreamPortal(page, compte);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    await page.evaluate(
        ({ id, fiches, langue }) => {
            const parCle: Record<string, unknown> = {};
            fiches.forEach((fiche, rang) => {
                const n = Number(fiche.cle.split(':')[1]);
                parCle[fiche.cle] = {
                    id: n,
                    xtream_id: n,
                    type: fiche.type,
                    title: fiche.titre,
                    poster_url: '/assets/icons/icon-192x192.png',
                    added_at: '2026-12-01',
                    position: rang + 1,
                    catalog_status: 'present',
                };
            });
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ [id]: fiches.slice(1).map((f) => f.cle) })
            );
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    [id]: [
                        { id: 'movie:99999', viewedAt: '2026-12-08' },
                        { id: 'live:99201', viewedAt: '2026-12-08' },
                    ],
                })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ [id]: parCle })
            );
            localStorage.setItem(
                'xtream-playback-positions',
                JSON.stringify({
                    [id]: [
                        {
                            contentXtreamId: 99999,
                            contentType: 'vod',
                            positionSeconds: 1800,
                            durationSeconds: 5400,
                            playlistId: id,
                        },
                    ],
                })
            );
            localStorage.setItem(langue, 'fr');
        },
        { id, fiches: FICHES, langue: LANGUE }
    );
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
}

/** Width of a row's first card, its head's font size, where its track runs. */
async function mesurerRangee(page: Page, testId: string) {
    const rangee = page.getByTestId(testId);
    await expect(rangee).toBeVisible();
    return rangee.evaluate((section) => {
        const carte = section.querySelector('.rail__card') as HTMLElement;
        const piste = section.querySelector('.rail__track') as HTMLElement;
        const titre = section.querySelector('.rail__title') as HTMLElement;
        const liens = [
            ...section.querySelectorAll<HTMLElement>(
                '.rail__clear-all, .rail__see-all'
            ),
        ];
        const boitePiste = piste.getBoundingClientRect();
        const dernierLien = liens.at(-1)?.getBoundingClientRect();
        return {
            carte: Math.round(carte.getBoundingClientRect().width),
            titre: getComputedStyle(titre).fontSize,
            pisteGauche: Math.round(boitePiste.left),
            pisteDroite: Math.round(boitePiste.right),
            // The scrollbar's room: the track's height left under its cards.
            sousLesCartes: Math.round(
                boitePiste.bottom - carte.getBoundingClientRect().bottom
            ),
            lienDroite: dernierLien ? Math.round(dernierLien.right) : null,
            titreDroite: Math.round(titre.getBoundingClientRect().right),
        };
    });
}

async function ouvrirAccueil(page: Page): Promise<void> {
    await preparer(page);
    await page.goto('/workspace/dashboard');
    await expect(
        page.getByTestId('dashboard-continue-watching-rail')
    ).toBeVisible({ timeout: 20_000 });
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone l’Accueil, téléphone tenu debout', () => {
    // eslint-disable-next-line playwright/no-skipped-test -- Touch-screen emulation (isMobile) targets Chromium.
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('les rangées de la maquette : 252, 152 et 112 px, jusqu’aux bords, sans barre', async ({
        page,
    }) => {
        await ouvrirAccueil(page);
        const reprendre = await mesurerRangee(
            page,
            'dashboard-continue-watching-rail'
        );
        const direct = await mesurerRangee(page, 'dashboard-recent-live-rail');
        const favoris = await mesurerRangee(
            page,
            'dashboard-favorite-vod-rail'
        );
        console.log(
            'téléphone',
            JSON.stringify({ reprendre, direct, favoris })
        );

        expect(reprendre.carte).toBe(252);
        expect(direct.carte).toBe(152);
        expect(favoris.carte).toBe(112);
        for (const rangee of [reprendre, direct, favoris]) {
            expect(rangee.titre).toBe('18px');
            // The track runs from one edge of the screen to the other.
            expect(rangee.pisteGauche).toBe(0);
            expect(rangee.pisteDroite).toBe(TELEPHONE.width);
            // « Tout voir › » at the right, on the page's 16px gutter.
            expect(rangee.lienDroite).toBe(TELEPHONE.width - 16);
        }
        // No scrollbar room under the cards: the mock's 2px.
        expect(reprendre.sousLesCartes).toBe(2);
        expect(favoris.sousLesCartes).toBe(2);

        // The round ▶ is there without a hover, 34px.
        const lire = page
            .getByTestId('dashboard-continue-watching-rail')
            .locator('.rail__resume-pill')
            .first();
        await expect(lire).toHaveCSS('opacity', '1');
        const boite = await lire.boundingBox();
        expect(Math.round(boite?.width ?? 0)).toBe(34);
        expect(Math.round(boite?.height ?? 0)).toBe(34);

        // 4-7: the posters' star is drawn, but hidden on a touch screen, as
        // on Films' cards (it shows on a hover a finger never makes).
        const etoiles = page
            .getByTestId('dashboard-favorite-vod-rail')
            .locator('.rail__fav-zone');
        await expect(etoiles.first()).toBeAttached();
        await expect(etoiles.first()).toBeHidden();

        // The capture, once measured: the page scrolls in the shell, not the
        // document, so a tall phone shows every row in one picture (the
        // phone's query reads the width only).
        await page.setViewportSize({ width: TELEPHONE.width, height: 2000 });
        await page.screenshot({ path: 'dist/accueil-tel.png' });
    });

    // 3.42 — Hugo, 23 déc. 2026 à 02:54 : « Dans accueil, j'ai que 3 films ou
    // séries, alors que c'est 5 » ; à 03:13 : « je n'ai pas nouveau film,
    // nouvelle série ». L'app du téléphone (`AuroraPhone`) n'a pas de PC à qui
    // les demander : ils viennent des listes du fournisseur.
    test('dans l’app, sans PC : cinq titres dans la vitrine, « Nouveaux films » et « Nouvelles séries »', async ({
        page,
    }) => {
        test.setTimeout(240_000);
        await preparer(page, NOUVEAUTES);
        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });
        await page.goto('/workspace/dashboard');
        await page.setViewportSize({ width: TELEPHONE.width, height: 2000 });
        const vitrine = page.getByTestId('dashboard-hero-dot');
        const nouveautes = [
            page.getByTestId('dashboard-xtream-recently-added-rail'),
            page.getByTestId('dashboard-xtream-recent-series-rail'),
        ];
        // Ses titres à lui d'abord : ce que Hugo voyait.
        await expect(vitrine).toHaveCount(3, { timeout: 20_000 });
        await page.screenshot({ path: 'dist/accueil-sans-pc-avant.png' });

        // Rien de gardé encore : les listes sont demandées derrière, dès que
        // plus aucun doigt ne touche l'écran, puis l'Accueil se complète seul.
        for (const rangee of nouveautes)
            await expect(rangee).toBeVisible({ timeout: 45_000 });
        await expect(vitrine).toHaveCount(5);
        await page.screenshot({ path: 'dist/accueil-sans-pc.png' });

        // Une page neuve les a tout de suite, sans rien demander.
        const demandes: string[] = [];
        page.on('request', (demande) => {
            const action = /action=(get_(?:vod|series)\w*)/.exec(demande.url());
            if (action) demandes.push(action[1]);
        });
        await page.reload();
        for (const rangee of nouveautes)
            await expect(rangee).toBeVisible({ timeout: 20_000 });
        await expect(vitrine).toHaveCount(5);
        expect(demandes).toEqual([]);

        // 4.68 — il n'a ni PC ni base : les titres neufs d'une mise à jour, eux
        // seuls, dans « Nouveautés », par « Voir » et par le lien des rangées.
        await test.step('une mise à jour : « Voir » et « Nouveautés › » ouvrent ses titres neufs', async () => {
            const ADRESSE = /\/workspace\/new-titles$/;
            const FILMS = [
                'Le Phare des brumes',
                'Minuit à Valdor',
                'Les Eaux dormantes',
                'Retour aux Aravis',
            ];
            const SERIES = ['Les Veilleurs du canal'];
            const neufs = async (route: Route) => {
                const demande = new URL(route.request().url());
                const action = demande.searchParams.get('action');
                const films = action === 'get_vod_streams';
                if (!films && action !== 'get_series') return route.fallback();
                const adresse = new URL(`${MOCK_SERVER}/xtream`);
                adresse.search = demande.search;
                adresse.searchParams.delete('targetId');
                const response = await route.fetch({ url: adresse.toString() });
                const json = (await response.json()) as {
                    payload: Array<Record<string, unknown>>;
                };
                const numero = films ? 'stream_id' : 'series_id';
                const date = films ? 'added' : 'last_modified';
                const dernier = Math.max(
                    ...json.payload.map((titre) => Number(titre[date] ?? 0))
                );
                (films ? FILMS : SERIES).forEach((name, rang) =>
                    json.payload.push({
                        ...json.payload[rang],
                        name,
                        [numero]: 9_000_001 + rang,
                        [date]: String(dernier + 600 - rang * 60),
                    })
                );
                return route.fulfill({ response, json });
            };
            await page.route('**/localhost:3000/xtream**', neufs);
            await page.setViewportSize(TELEPHONE);
            await page.getByTestId('bottom-tab-movies').tap();
            await importFini(page);
            await page.getByTestId('catalog-refresh').tap();
            const message = page.locator('mat-snack-bar-container', {
                hasText: 'est à jour : 4 nouveaux films, 1 nouvelle série',
            });
            await expect(message).toBeVisible({ timeout: 30_000 });
            await message.getByRole('button', { name: 'Voir' }).tap();
            await expect(message).toHaveCount(0);

            // L'image d'abord : l'ancien code ouvrait Films ici, trié par date.
            await page
                .waitForURL(ADRESSE, { timeout: 10_000 })
                .catch(() => undefined);
            await expect(
                page.locator('app-grid-list mat-card').first()
            ).toBeVisible({ timeout: 20_000 });
            await pictureForCase(page, 'tel-nouveautes');
            await expect(page).toHaveURL(ADRESSE);

            const laPage = page.getByTestId('new-titles-page');
            const grilles = laPage.locator('app-grid-list');
            const films = grilles.nth(0).locator('mat-card .title');
            await expect(films).toHaveText(FILMS);
            await expect(grilles.nth(1).locator('mat-card .title')).toHaveText(
                SERIES
            );
            // Trois affiches par rangée, comme Films ; rien ne glisse de côté.
            await expect
                .poll(() =>
                    grilles
                        .nth(0)
                        .locator('mat-card')
                        .evaluateAll((cartes) => {
                            const [a, b, c, d] = cartes.map((e) =>
                                Math.round(e.getBoundingClientRect().top)
                            );
                            return a === b && b === c && d > a;
                        })
                )
                .toBe(true);
            await expect
                .poll(() =>
                    laPage.evaluate(({ parentElement: hote }) =>
                        hote ? hote.scrollWidth - hote.clientWidth : null
                    )
                )
                .toBe(0);
            await expect.poll(() => tropPetits(page)).toEqual([]);

            await page.getByTestId('new-titles-chip-series').tap();
            await expect(grilles.nth(0)).toBeHidden();
            await expect(grilles.nth(1)).toBeVisible();

            // Le lien de l'Accueil, puis l'app rouverte sur la page par Android :
            // les mêmes titres, sans rien redemander.
            await page.getByTestId('bottom-tab-home').tap();
            await page
                .getByTestId('dashboard-xtream-recently-added-rail-new-titles')
                .tap();
            await expect(page).toHaveURL(ADRESSE);
            await expect(films).toHaveText(FILMS);
            demandes.length = 0;
            await page.reload();
            await expect(films).toHaveText(FILMS, { timeout: 20_000 });
            expect(demandes).toEqual([]);

            await page.unroute('**/localhost:3000/xtream**', neufs);
            await page.setViewportSize({
                width: TELEPHONE.width,
                height: 2000,
            });
            await page.goto('/workspace/dashboard');
        });

        // 4.41 — l'app rouverte en mode avion : l'Accueil est le même. (Au PC,
        // sans réseau, la vitrine laisse la place aux téléchargements : 4-26.)
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'onLine', { get: () => false });
        });
        await page.reload();
        for (const rangee of nouveautes)
            await expect(rangee).toBeVisible({ timeout: 20_000 });
        expect(await page.evaluate(() => navigator.onLine)).toBe(false);
        await page.screenshot({ path: 'dist/accueil-sans-pc-avion.png' });
        await expect(vitrine).toHaveCount(5);
        expect(demandes).toEqual([]);
    });
});

test.describe('le PC', () => {
    test.use({ viewport: PC });

    test('le PC garde ses rangées : 254, 224 et 132 px, 19 px, la barre de défilement', async ({
        page,
    }) => {
        await ouvrirAccueil(page);
        const reprendre = await mesurerRangee(
            page,
            'dashboard-continue-watching-rail'
        );
        const direct = await mesurerRangee(page, 'dashboard-recent-live-rail');
        const favoris = await mesurerRangee(
            page,
            'dashboard-favorite-vod-rail'
        );
        console.log('PC', JSON.stringify({ reprendre, direct, favoris }));

        expect(reprendre.carte).toBe(254);
        expect(direct.carte).toBe(224);
        expect(favoris.carte).toBe(132);
        for (const rangee of [reprendre, direct, favoris]) {
            expect(rangee.titre).toBe('19px');
            // « Tout voir › » right after the title, not at the far right.
            expect(rangee.lienDroite ?? 0).toBeLessThan(
                rangee.titreDroite + 200
            );
        }
        // The 10px bleed under the cards (headless Chromium draws its
        // scrollbars over the content: the 16px room does not show here).
        expect(reprendre.sousLesCartes).toBe(10);
        expect(reprendre.pisteGauche).toBeGreaterThan(0);
        // The ▶ pill waits for the pointer.
        await expect(
            page
                .getByTestId('dashboard-continue-watching-rail')
                .locator('.rail__resume-pill')
                .first()
        ).toHaveCSS('opacity', '0');

        await page.setViewportSize({ width: PC.width, height: 1800 });
        await page.screenshot({ path: 'dist/accueil-pc.png' });
    });
});
