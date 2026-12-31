import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { setSwitch } from './e2e-helpers';
import { configureMockProviderBackend } from './provider-target-route';
import {
    donnerHeure,
    HEURE,
    paysage,
    photoHeure,
} from './telephone-heure.fixture';
import { tropPetits } from './touch-target.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, la fiche d'un acteur (3R-TEL-FICHE-ACTEUR-F5,
 * `notes/maquettes-appareils/maquettes/fiche-acteur.html`) : sur un téléphone
 * tenu debout, l'image du film d'où tu viens monte jusqu'en haut de l'écran,
 * la barre posée dessus ; le portrait 104 px chevauche son pied, « Distribution
 * de… », la carrière et le nom calés à côté de lui ; puis les puces, la
 * biographie, « Dans ton IPTV » en rangée jusqu'aux bords et toute la
 * filmographie en grille de trois, le nom de chaque titre sous son affiche
 * (C265 A). Le PC ne change pas (Hugo, 7 déc. 2026 à 19:53, #2170 : « fait les
 * autres ecrans de telephone »).
 *
 * Capture (`CAPTURE_DIR`, `CAPTURE_TAG`) :
 * 3R-TEL-ACTEUR-NOM-SOUS-AFFICHE-F6-<tag>.png, la rangée « Dans ton IPTV ».
 * Et recherche-personne-<ecran>.png, rangées par l'essai : son nom tapé dans la
 * Recherche (l'idée 116).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
const PERSONNE = 7000;
/** Le 1er film du compte : la fiche d'où l'on vient. */
const ORIGINE = 9001;
const IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><rect width="500" height="750" fill="#2b3a5c"/></svg>`;
const FOND = paysage(1280, 720, 30);
const BIO =
    'Mara Venn est une actrice et réalisatrice. Elle a joué dans des films et des séries, ' +
    'au cinéma comme à la télévision, et a fondé un studio qui a reçu plusieurs prix. ' +
    'Elle a aussi écrit le scénario de plusieurs films, dont un film d’horreur remarqué. ' +
    'Elle vit entre Paris et Montréal.';

/** Qui TMDB trouve par son nom : la page garde celui que le mot tapé nomme. */
const TROUVES = [
    { id: PERSONNE, name: 'Mara Venn', connuPour: 'Black Harbor' },
    { id: 7001, name: 'Nadia Harbor', connuPour: 'Crimson Skylark' },
].map(({ id, name, connuPour }) => ({
    id,
    name,
    profile_path: '/photo.jpg',
    popularity: 8,
    known_for: [{ id: ORIGINE, title: connuPour, vote_count: 5000 }],
}));

const film = (
    id: number,
    title: string,
    extra: Record<string, unknown> = {}
) => ({
    id,
    media_type: 'movie',
    title,
    original_title: title,
    release_date: '2020-01-01',
    character: 'Rôle',
    poster_path: '/affiche.jpg',
    popularity: 10,
    ...extra,
});

/**
 * Un faux TMDB : la personne, sa filmographie — trois films du compte (le 1er
 * est la fiche d'où l'on vient, avec son image), un film et deux séries
 * absents, une réalisation.
 */
async function servirTmdb(page: Page): Promise<void> {
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: route.request().url().includes('fond') ? FOND : IMAGE,
        })
    );
    await page.route('https://api.themoviedb.org/**', (route) => {
        const chemin = new URL(route.request().url()).pathname;
        if (!chemin.includes('/person/'))
            return route.fulfill({
                json: {
                    results: chemin.endsWith('/search/person') ? TROUVES : [],
                },
            });
        return route.fulfill({
            json: {
                id: PERSONNE,
                name: 'Mara Venn',
                biography: BIO,
                birthday: '1981-03-12',
                place_of_birth: 'Lyon, France',
                known_for_department: 'Acting',
                profile_path: '/photo.jpg',
                combined_credits: {
                    cast: [
                        film(ORIGINE, 'Black Harbor', {
                            release_date: '2026-04-18',
                            backdrop_path: '/fond.jpg',
                            popularity: 50,
                            order: 0,
                        }),
                        film(9002, 'Crimson Skylark', { popularity: 40 }),
                        film(9003, 'The Voltage Guard', { popularity: 30 }),
                        film(9100, 'Team Thor : Partie 2', { popularity: 20 }),
                        {
                            id: 9101,
                            media_type: 'tv',
                            name: 'The Strange Calls',
                            original_name: 'The Strange Calls',
                            first_air_date: '2012-01-01',
                            character: 'Darryl',
                            poster_path: null,
                            popularity: 15,
                        },
                        {
                            id: 9102,
                            media_type: 'tv',
                            name: 'Willy',
                            original_name: 'Willy',
                            character: 'Willy',
                            poster_path: null,
                            popularity: 5,
                        },
                    ],
                    crew: [
                        film(9200, 'Content', {
                            job: 'Director',
                            department: 'Directing',
                            character: undefined,
                            popularity: 8,
                        }),
                    ],
                },
            },
        });
    });
}

/**
 * Le compte, TMDB allumé et l'app en français par les Réglages (sur la largeur
 * du PC), puis la page de l'acteur, venue du 1er film, à la taille `ecran`.
 */
async function ouvrirActeur(
    page: Page,
    ecran: { width: number; height: number }
): Promise<Locator> {
    await servirTmdb(page);
    await addXtreamPortal(page, COMPTE);
    const base = page.url().replace(/\/vod.*$/, '');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.locator('[data-test-id="tmdb-api-key"]').fill('fixture-key');
    const enregistrer = page.getByRole('button', { name: 'Save changes' });
    await enregistrer.click();
    await expect(enregistrer).toBeHidden();
    await page.goto('/workspace/settings/general');
    await page.locator('[data-test-id="select-language"]').click();
    await page.locator('mat-option[data-test-id="fr"]').click();
    await enregistrer.click();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await page.setViewportSize(ecran);
    await page.goto(`${base}/actor/${PERSONNE}?from=movie-${ORIGINE}`);
    const vue = page.locator('app-actor-view .actor-view');
    await expect(vue.locator('h1')).toHaveText('Mara Venn', {
        timeout: 20_000,
    });
    // La rangée « Dans ton IPTV » : la filmographie rapprochée du compte.
    await expect(vue.locator('.actor-view__row--iptv .actor-card')).toHaveCount(
        3,
        { timeout: 20_000 }
    );
    return vue;
}

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/**
 * L'idée 116 : « tu tapes « Jason Statham » : sa photo sort en haut des
 * résultats, et un clic ouvre sa fiche, avec ses films qui sont chez toi ».
 * Une partie du nom, au-dessus des titres trouvés, son titre à `marge` px de
 * leur bord ; puis le nom entier, sans « Aucun résultat », et sa fiche.
 */
async function chercherParSonNom(
    page: Page,
    marge: number,
    ecran: 'telephone' | 'pc'
): Promise<void> {
    const recherche = page.url().replace(/\/actor\/.*$/, '/search');
    const rangee = page.getByTestId('search-people');
    const personnes = rangee.locator('.person');

    await page.goto(`${recherche}?q=harbor`);
    const affiche = page
        .locator('app-search-results .results-grid app-content-card')
        .first();
    await expect(affiche).toBeVisible({ timeout: 30_000 });
    await expect(personnes).toHaveCount(1);
    await expect(personnes).toContainText('Nadia Harbor');
    await expect(personnes).toContainText('Crimson Skylark');
    const titre = rangee.getByRole('heading');
    await expect(titre).toHaveText('Acteurs et réalisateurs');
    const [t, r, a] = [
        await boite(titre),
        await boite(rangee),
        await boite(affiche),
    ];
    expect(Math.round(t.x - a.x)).toBe(marge);
    expect(r.y + r.height).toBeLessThan(a.y);
    // Une rangée de fiche va jusqu'aux bords : ici, la liste ne glisse pas.
    // read once: la page est posée, ses boîtes viennent d’être lues.
    expect(
        await page
            .locator('app-search-results .results-container')
            .evaluate((liste) => liste.scrollWidth - liste.clientWidth)
    ).toBe(0);
    await page.screenshot({
        path: test.info().outputPath(`recherche-personne-${ecran}.png`),
    });

    await page.goto(`${recherche}?q=mara%20venn`);
    await expect(personnes).toContainText('Mara Venn', { timeout: 30_000 });
    await expect(page.locator('app-search-results')).not.toContainText(
        'Aucun résultat'
    );
    await personnes.click();
    await expect(page).toHaveURL(new RegExp(`/actor/${PERSONNE}$`));
    await expect(page.locator('app-actor-view h1')).toHaveText('Mara Venn', {
        timeout: 20_000,
    });
}

/** Combien de fiches TMDB l'app garde dans ce téléphone (4.9). */
async function fichesGardees(page: Page): Promise<number> {
    return page.evaluate(async () => {
        // Jamais ouverte avant l'app : elle la créerait vide à sa place.
        const bases = await indexedDB.databases();
        if (!bases.some((base) => base.name === 'aurora-tmdb')) return 0;
        return new Promise<number>((resolve) => {
            const ouverture = indexedDB.open('aurora-tmdb');
            ouverture.onerror = () => resolve(0);
            ouverture.onsuccess = () => {
                const base = ouverture.result;
                const nombre = base
                    .transaction('sheets')
                    .objectStore('sheets')
                    .count();
                nombre.onsuccess = () => {
                    base.close();
                    resolve(nombre.result);
                };
            };
        });
    });
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, rangee: Locator): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await rangee.scrollIntoViewIfNeeded();
    await page.screenshot({
        path: `${dir}/3R-TEL-ACTEUR-NOM-SOUS-AFFICHE-F6-${tag}.png`,
    });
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

test.describe('@telephone la fiche d’un acteur au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('l’image d’où tu viens et le portrait, la barre qui se voile, puis « Dans ton IPTV » et la filmographie', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const vue = await ouvrirActeur(page, TELEPHONE);

        await test.step('l’image d’où tu viens sous la barre, le portrait sur son pied, le nom à côté', async () => {
            // La page passe sous la barre : l'image du film monte jusqu'en haut,
            // 230 px, sur toute la largeur ; la barre reste transparente dessus,
            // ses ronds en verre.
            await expect(page.locator('.workspace-shell')).toHaveClass(
                /sheet-under-bar/
            );
            const image = await boite(vue.locator('.actor-view__origin-art'));
            expect(image).toMatchObject({
                x: 0,
                y: 0,
                width: 390,
                height: 230,
            });
            const barre = page.locator('aside.app-rail');
            await expect(barre).toHaveClass(/is-over-showcase/);
            await expect(
                barre.getByRole('button', { name: 'Retour' })
            ).toHaveCSS('backdrop-filter', 'blur(8px)');
            // La légende à droite, 2 px sous la barre, 11 px.
            const legende = vue.locator('.actor-view__origin-note');
            expect((await boite(legende)).y).toBe(58);
            await expect(legende).toHaveCSS('font-size', '11px');

            // Le portrait 104 × 130 sur la marge, 76 px sur le pied de l'image ;
            // « Distribution de… », la carrière et le nom à 16 px de lui, le nom
            // calé sur son pied.
            const portrait = await boite(vue.locator('.actor-view__photo'));
            expect(portrait).toMatchObject({ x: 16, y: 154, width: 104 });
            expect(Math.round(portrait.height)).toBe(130);
            const dou = await boite(vue.locator('.actor-view__from'));
            const carriere = await boite(vue.locator('.actor-view__career'));
            const nom = vue.locator('h1');
            const n = await boite(nom);
            for (const texte of [dou, carriere, n]) expect(texte.x).toBe(136);
            expect(dou.y).toBeLessThan(carriere.y);
            expect(carriere.y).toBeLessThan(n.y);
            // Sa dernière ligne, sans la place des queues (g, p…) gardée dessous
            // et reprise sur la marge (`_tight-lines.scss`).
            const queues = await nom.evaluate((h1) =>
                parseFloat(getComputedStyle(h1).paddingBottom)
            );
            expect(
                Math.abs(
                    n.y + n.height - queues - (portrait.y + portrait.height)
                )
            ).toBeLessThan(1);
            await expect(nom).toHaveCSS('font-size', '28px');
            // Dessus l'image, pas dessous.
            await expect(vue.locator('.actor-view__photo')).toHaveCSS(
                'z-index',
                '1'
            );

            // Puis, sur toute la largeur, 16 px sous le portrait : les puces, la
            // biographie sur trois lignes de 13 px, « Lire toute la biographie ».
            const faits = await boite(vue.locator('.actor-view__facts'));
            expect(faits.y).toBe(portrait.y + portrait.height + 16);
            expect(faits.x).toBe(16);
            const bio = vue.locator('#actor-view-bio');
            await expect(bio).toHaveCSS('font-size', '13px');
            expect(Math.round((await boite(bio)).height)).toBe(59);
            await expect(
                vue.locator('.actor-view__bio-toggle .actor-view__round')
            ).toHaveCSS('width', '32px');

            // Rien ne dépasse de l'écran sur le côté.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        await test.step('l’heure du téléphone au-dessus : l’image monte derrière elle, le reste descend d’autant (l’app mobile, 6.7)', async () => {
            const places = async () => {
                const image = await boite(
                    vue.locator('.actor-view__origin-art')
                );
                return [
                    image.y,
                    image.height,
                    (await boite(vue.locator('.actor-view__origin-note'))).y,
                    (await boite(vue.locator('.actor-view__photo'))).y,
                ];
            };
            await donnerHeure(page);
            await expect
                .poll(places)
                .toEqual([0, 230 + HEURE, 58 + HEURE, 154 + HEURE]);
            await photoHeure(page, 'acteur');
            await donnerHeure(page, 0);
            await expect.poll(places).toEqual([0, 230, 58, 154]);
        });

        await test.step('défilée, la barre prend son voile quand le portrait arrive sous elle', async () => {
            const barre = page.locator('aside.app-rail');
            // 80 px : le portrait encore sous la barre, l'image seule dessous.
            await vue.evaluate((v) => v.scrollTo({ top: 80 }));
            await expect(barre).toHaveClass(/is-over-showcase/);
            // 120 px : le portrait passé sous la barre.
            await vue.evaluate((v) => v.scrollTo({ top: 120 }));
            await expect(barre).not.toHaveClass(/is-over-showcase/);
            await vue.evaluate((v) => v.scrollTo({ top: 0 }));
            await expect(barre).toHaveClass(/is-over-showcase/);
        });

        await test.step('« Dans ton IPTV » en rangée jusqu’aux bords, la filmographie en grille de trois', async () => {
            // La rangée : des cartes de 112 px, 12 px l'une de l'autre, la 1re sur
            // la marge, jusqu'au bord de l'écran ; « ▶ Lire » 32 px sur la
            // carte ; la rangée ne redit pas « Dans ton IPTV » sur chacune.
            const rangee = vue.locator('.actor-view__row--iptv');
            await capture(page, rangee);
            const rang = await boite(rangee.locator('.actor-view__cards'));
            expect(rang).toMatchObject({ x: 0, width: 390 });
            const cartes = rangee.locator('.actor-card');
            const [a, b] = [
                await boite(cartes.nth(0)),
                await boite(cartes.nth(1)),
            ];
            expect(a).toMatchObject({ x: 16, width: 112 });
            expect(b.x - (a.x + a.width)).toBe(12);
            const lire = await boite(
                rangee.locator('.actor-card__play').first()
            );
            expect(lire).toMatchObject({ x: 16, width: 112, height: 32 });
            await expect(
                rangee.locator('.actor-card__iptv').first()
            ).toBeHidden();
            // Le nom SOUS l'affiche, à 6 px, comme le PC (C265 A,
            // 3R-TEL-ACTEUR-NOM-SOUS-AFFICHE-F6), et la ligne grise dessous.
            await expect(
                cartes.first().locator('.actor-card__open')
            ).toHaveAccessibleName(/Black Harbor/);
            const titre = cartes.first().locator('.actor-card__title');
            await expect(titre).toHaveText('Black Harbor');
            await expect(titre).toHaveCSS('font-size', '13px');
            const affiche = await boite(
                cartes.first().locator('.actor-card__poster')
            );
            const t = await boite(titre);
            expect(t).toMatchObject({ x: 16, width: 112 });
            expect(Math.round(t.y - (affiche.y + affiche.height))).toBe(6);
            const grise = await boite(
                cartes.first().locator('.actor-card__sub')
            );
            expect(Math.round(grise.y - (t.y + t.height))).toBe(6);

            // La filmographie : trois colonnes, 10 px entre elles ; les pastilles
            // de la maquette sur leur ligne (34 px) ; un titre absent à 0,45.
            const filmo = vue.locator(
                '.actor-view__row:not(.actor-view__row--iptv)'
            );
            await expect(filmo.locator('.actor-view__pill').first()).toHaveCSS(
                'height',
                '34px'
            );
            const grille = filmo.locator(
                '.actor-view__cards--grid .actor-card'
            );
            await expect(grille).toHaveCount(7);
            const [g1, g2, g3, g4] = await Promise.all(
                [0, 1, 2, 3].map((i) => boite(grille.nth(i)))
            );
            expect(g1.x).toBe(16);
            expect(Math.round(g2.x - (g1.x + g1.width))).toBe(10);
            expect(Math.round(g3.x + g3.width)).toBe(374);
            expect(g4.x).toBe(16);
            expect(g4.y).toBeGreaterThan(g1.y + g1.height);
            await expect(
                filmo.locator('.actor-card--off .actor-card__poster').first()
            ).toHaveCSS('opacity', '0.45');

            // Défilée jusqu'au bout : la dernière carte au-dessus de la barre
            // d'onglets.
            await vue.evaluate((v) => v.scrollTo({ top: v.scrollHeight }));
            const onglet = await boite(page.locator('a.bottom-tab').first());
            const derniere = await boite(grille.last());
            expect(derniere.y + derniere.height).toBeLessThanOrEqual(onglet.y);

            // Chaque bouton se touche sur 48 points (l'app mobile, 3.31).
            await expect
                .poll(() => tropPetits(page), { message: 'trop petits' })
                .toEqual([]);
        });

        await test.step('son nom tapé dans la Recherche : sa photo au-dessus des titres, puis sa fiche', async () => {
            await chercherParSonNom(page, 0, 'telephone');
        });
    });

    test("dans l'app, sans PC : sa fiche demandée à TMDB une fois, gardée par le téléphone à l'ouverture suivante (l'app mobile, 4.9)", async ({
        page,
    }) => {
        test.setTimeout(90_000);
        const vue = await ouvrirActeur(page, TELEPHONE);
        const demandes: string[] = [];
        page.on('request', (demande) => {
            const { host, pathname } = new URL(demande.url());
            if (host === 'api.themoviedb.org') demandes.push(pathname);
        });
        const rouvrir = async () => {
            demandes.length = 0;
            await page.reload();
            await expect(vue.locator('h1')).toHaveText('Mara Venn', {
                timeout: 20_000,
            });
            await expect(
                vue.locator('.actor-view__row--iptv .actor-card')
            ).toHaveCount(3, { timeout: 20_000 });
            return demandes.filter((chemin) => chemin.includes('/person/'));
        };

        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });
        // read once: rouvrir recharge la page et attend sa fiche, déjà demandée
        expect(await rouvrir()).toEqual([`/3/person/${PERSONNE}`]);
        await expect.poll(() => fichesGardees(page)).toBeGreaterThan(0);
        // read once: rouvrir attend la fiche entière, et rien n'a été demandé
        expect(await rouvrir()).toEqual([]);
    });
});

test('@telephone sur le PC, la fiche d’un acteur ne change pas, et son nom tapé dans la Recherche l’ouvre', async ({
    page,
}) => {
    test.setTimeout(90_000);
    const vue = await ouvrirActeur(page, { width: 1280, height: 900 });
    await expect(page.locator('.workspace-shell')).not.toHaveClass(
        /sheet-under-bar/
    );
    await expect(vue).toHaveCSS('display', 'block');
    await expect(vue).toHaveCSS('padding', '0px 40px 48px');
    expect((await boite(vue.locator('.actor-view__photo'))).width).toBe(196);
    await expect(vue.locator('h1')).toHaveCSS('font-size', '52px');
    expect(
        (await boite(vue.locator('.actor-view__row--iptv .actor-card').first()))
            .width
    ).toBe(132);
    await chercherParSonNom(page, 8, 'pc');
});
