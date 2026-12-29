import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-11 (C123 1, Hugo, 24 nov. 2026 : « Un oui » ; le choix : « Une liste
 * neuve se pose sous les filtres, au lieu de remonter sur la vitrine à chaque
 * catégorie ») : une autre catégorie, un mot cherché — la liste neuve commence
 * sous les filtres, la vitrine reste au-dessus, hors de l'écran ; la page
 * encore sur sa vitrine, rien ne bouge (l'ancienne : `VirtualGrid.tsx:386-401`,
 * D559). Au téléphone : la vitrine n'est que là dans le navigateur
 * (`aurora-telephone-films.e2e.ts`, « aucune vitrine » au PC).
 *
 * App mobile, 3.28 (`notes/APK-MOBILE.md`) : au doigt, Films ne garde dans la
 * page que les rangées proches de l'écran. Le nombre de cartes est à jest
 * (`grid-list.near-rows.spec.ts`) ; ici, ce qu'il ne voit pas : un vrai doigt
 * qui lance la liste, les vraies hauteurs, la place tenue par le navigateur.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-films-liste-neuve`.
 */

const LANGUE = 'iptvnator:preferred-language';
/** Coupé, la liste garde chaque carte : l'ancienne façon, la référence. */
const INTERRUPTEUR = 'grid-list:windowing';
/** 8 catégories de 40 films. */
const COMPTE = { username: 'user1', password: 'pass1' };
const TELEPHONE = { width: 390, height: 844 };
const AFFICHE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#3b5"/></svg>';

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.route('https://picsum.photos/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: AFFICHE })
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

/** Le compte ajouté, l'app en français, Films ouvert et son import fini. */
async function ouvrirFilms(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((langue) => localStorage.setItem(langue, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(page.locator('lib-catalog-hero')).toBeVisible({
        timeout: 20_000,
    });
    await expect(page.getByTestId('catalog-result-count')).toHaveText(
        /\d+ résultat/,
        { timeout: 20_000 }
    );
    // Sinon l'écran de chargement des Séries prend les touchers.
    await importFini(page);
}

/** Où sont la vitrine, l'en-tête des filtres et la 1re carte, dans la grille. */
async function places(page: Page) {
    return page.evaluate(() => {
        const grille = document.querySelector('app-grid-list') as HTMLElement;
        const haut = grille.getBoundingClientRect().top;
        const boite = (selecteur: string) => {
            const el = grille.querySelector(selecteur);
            const r = el?.getBoundingClientRect();
            return r ? { haut: r.top - haut, bas: r.bottom - haut } : null;
        };
        return {
            defile: grille.scrollTop,
            // La page au bout : une liste courte l'arrête avant les filtres.
            auBout:
                grille.scrollTop > 0 &&
                grille.scrollTop + grille.clientHeight >=
                    grille.scrollHeight - 1,
            vitrine: boite('lib-catalog-hero'),
            entete: boite('.catalog-showcase-header'),
            carte: boite('.grid-list__grid > mat-card'),
        };
    });
}

/** « Tout » de nouveau choisi, la page remontée sur sa vitrine. */
async function revenirATout(page: Page): Promise<void> {
    await page.getByTestId('catalog-category-pill').first().tap();
    await expect(page.getByTestId('catalog-result-scope')).toHaveText('· Tout');
    await defiler(page, 0);
}

/** La grille défilée à `top` (sa vitrine et son en-tête dedans). */
async function defiler(page: Page, top: number): Promise<void> {
    await page
        .locator('app-grid-list')
        .evaluate((grille, y) => grille.scrollTo({ top: y }), top);
    await expect
        .poll(() => page.locator('app-grid-list').evaluate((g) => g.scrollTop))
        .toBe(top);
}

/**
 * La pastille d'une catégorie, touchée : Films filtré. `rang` : sa place dans
 * la colonne (hors de l'écran au téléphone, elle seule dit combien de titres a
 * chacune), ou « la plus grande » (le plus de titres, « Tout » à part) — une
 * liste de 6 titres ne laisse pas la page descendre jusqu'aux filtres
 * (essai-1129 : la vitrine encore 110 px à l'écran, la page au bout).
 */
async function choisirUneCategorie(
    page: Page,
    rang: number | 'la plus grande'
): Promise<void> {
    const pageCategories = page.locator('app-workspace-shell-context-sidebar');
    const lignes = pageCategories.locator('.category-item');
    await expect.poll(() => lignes.count()).toBeGreaterThan(1);
    let place = rang;
    if (place === 'la plus grande') {
        await expect(
            pageCategories.locator('.item-count--loading')
        ).toHaveCount(0);
        const nombres = await lignes.evaluateAll((items) =>
            items.map((item) =>
                Number(
                    item
                        .querySelector('.item-count')
                        ?.textContent?.replace(/\D/g, '') || 0
                )
            )
        );
        // « Tout » en tête compte tout le compte : pas une liste neuve.
        place = nombres.reduce(
            (meilleure, n, i) =>
                i > 0 && n > nombres[meilleure] ? i : meilleure,
            1
        );
    }
    const id = await lignes.nth(place).getAttribute('data-category-id');
    const pastille = page.locator(
        `[data-test-id="catalog-category-pill"][data-category-id="${id}"]`
    );
    const nom = (await pastille.innerText()).trim();
    await pastille.tap();
    await expect(page.getByTestId('catalog-result-scope')).toHaveText(
        `· ${nom}`
    );
}

/** La liste neuve sous les filtres : la vitrine au-dessus, hors de l'écran. */
async function sousLesFiltres(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const p = await places(page);
            return (
                p.vitrine !== null &&
                p.entete !== null &&
                p.carte !== null &&
                // La 1re carte de la liste neuve juste dessous, à l'écran.
                p.carte.haut >= p.entete.bas - 1 &&
                p.carte.haut < TELEPHONE.height / 2 &&
                // La vitrine passée, au-dessus de la grille, et les filtres
                // entiers en haut, sous la barre — ou la page descendue
                // aussi loin qu'elle peut (jamais revenue en haut).
                ((p.vitrine.bas <= 1 &&
                    p.entete.haut >= -1 &&
                    p.entete.haut <= 80) ||
                    p.auBout)
            );
        })
        .toBe(true);
}

/** Ce qu'une descente au doigt a montré, image par image. */
interface Descente {
    titres: number;
    cartesAuPlus: number;
    images: number;
    /** Les images de plus de 34 ms : deux de l'écran manquées. */
    lentes: number;
    pire: number;
    /** Les images où une place de l'écran ne montrait aucune carte. */
    vides: number;
    sansAffiche: number;
    /** Les coups de doigt donnés, et où la liste s'est arrêtée (px). */
    coups: number;
    fond: number;
}

/** Films rouvert, l'interrupteur mis comme demandé. */
async function rouvrirFilms(page: Page, coupe: boolean): Promise<void> {
    await page.evaluate(
        ([cle, valeur]) => localStorage.setItem(cle, valeur),
        [INTERRUPTEUR, coupe ? 'off' : 'on']
    );
    await page.reload();
    await expect(
        page.locator('app-grid-list.grid-list--aurora mat-card').first()
    ).toBeVisible({ timeout: 20_000 });
    await importFini(page);
}

/** La liste lancée au doigt jusqu'au bout, chaque image relevée après elle. */
async function descendreAuDoigt(page: Page): Promise<Descente> {
    await page.evaluate(() => {
        const titres = new Set<string>();
        const releve = {
            titres: 0,
            cartesAuPlus: 0,
            images: 0,
            lentes: 0,
            pire: 0,
            vides: 0,
            sansAffiche: 0,
        };
        let marche = true;
        let avant = 0;
        // Après l'image : la page telle qu'elle vient d'être peinte.
        const apres = new MessageChannel();
        apres.port1.onmessage = () => {
            const grille = document.querySelector('app-grid-list');
            if (!grille) return;
            const cartes = grille.querySelectorAll<HTMLElement>(
                '.grid-list__grid > mat-card'
            );
            for (const { dataset } of cartes) {
                titres.add(dataset['catalogFocusKey'] ?? '');
            }
            releve.titres = titres.size;
            releve.cartesAuPlus = Math.max(releve.cartesAuPlus, cartes.length);
            const boite = grille.getBoundingClientRect();
            const vus = [0.35, 0.6, 0.85].map((part) =>
                document.elementFromPoint(
                    boite.left + boite.width / 2,
                    boite.top + boite.height * part
                )
            );
            if (vus.some((vu) => vu?.closest('.grid-list__spacer'))) {
                releve.vides += 1;
            }
            const affiches = vus.map((vu) =>
                vu?.closest('mat-card')?.querySelector('img')
            );
            if (affiches.some((image) => image && !image.complete)) {
                releve.sansAffiche += 1;
            }
        };
        const image = (maintenant: number) => {
            if (!marche) return;
            if (avant) {
                const ecart = maintenant - avant;
                releve.images += 1;
                if (ecart > 34) releve.lentes += 1;
                releve.pire = Math.max(releve.pire, Math.round(ecart));
            }
            avant = maintenant;
            apres.port2.postMessage(null);
            requestAnimationFrame(image);
        };
        requestAnimationFrame(image);
        (window as unknown as { __descente: () => object }).__descente = () => {
            marche = false;
            return releve;
        };
    });

    const cdp = await page.context().newCDPSession(page);
    const auBout = () =>
        page
            .locator('app-grid-list')
            .evaluate(
                (grille) =>
                    grille.scrollTop + grille.clientHeight >=
                    grille.scrollHeight - 2
            );
    // Le doigt posé, glissé de 600 px, puis levé en pleine course : la liste
    // continue sur sa lancée. Point par point (`dispatchTouchEvent`) :
    // `Input.synthesizeScrollGesture` n'a rien fait descendre sur GitHub.
    const doigt = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
        cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: y === undefined ? [] : [{ x: 195, y }],
        });
    let coups = 0;
    // 320 films : 25 000 px, 600 et la lancée à chaque coup.
    while (coups < 90) {
        coups += 1;
        await doigt('touchStart', 740);
        for (let y = 680; y >= 140; y -= 60) {
            // eslint-disable-next-line playwright/no-wait-for-timeout -- le rythme du doigt
            await page.waitForTimeout(12);
            await doigt('touchMove', y);
        }
        await doigt('touchEnd');
        // eslint-disable-next-line playwright/no-wait-for-timeout -- la liste court sur sa lancée
        await page.waitForTimeout(120);
        if (!(await auBout())) continue;
        // Le bout de ce qui est chargé, ou de la liste ?
        // eslint-disable-next-line playwright/no-wait-for-timeout -- la suite a ce temps pour arriver
        await page.waitForTimeout(400);
        if (await auBout()) break;
    }
    await cdp.detach();
    const fond = await page
        .locator('app-grid-list')
        .evaluate((grille) => Math.round(grille.scrollTop));
    const releve = await page.evaluate(() =>
        (
            window as unknown as {
                __descente: () => Omit<Descente, 'coups' | 'fond'>;
            }
        ).__descente()
    );
    return { ...releve, coups, fond };
}

/**
 * Les cartes à l'écran et leurs places, à trois hauteurs de la liste. Chaque
 * rangée d'abord dessinée une fois : sans cela, l'ancienne façon ne sait pas
 * la hauteur de celles qu'elle a sautées.
 */
async function placesDesCartes(page: Page): Promise<unknown> {
    return page.evaluate(async () => {
        const grille = document.querySelector('app-grid-list') as HTMLElement;
        const deuxImages = () =>
            new Promise((fini) =>
                requestAnimationFrame(() => requestAnimationFrame(fini))
            );
        const aller = async (top: number) => {
            grille.scrollTo({ top, behavior: 'instant' });
            await deuxImages();
        };
        for (let top = 0; top < grille.scrollHeight; top += 500) {
            await aller(top);
            // Le bout de ce qui est chargé, ou de la liste ?
            if (top + 500 >= grille.scrollHeight) {
                await new Promise((fini) => setTimeout(fini, 400));
            }
        }
        await aller(0);
        const cartes = grille.querySelector('.grid-list__grid') as HTMLElement;
        const haut = grille.getBoundingClientRect().top;
        const debut = cartes.getBoundingClientRect().top - haut;
        const releve: unknown[] = [Math.round(cartes.offsetHeight)];
        for (const plusBas of [0, 6000, 18_000]) {
            await aller(debut + plusBas);
            releve.push(
                [...cartes.querySelectorAll<HTMLElement>(':scope > mat-card')]
                    .map((carte) => {
                        const { left, top, width, height } =
                            carte.getBoundingClientRect();
                        return {
                            titre: carte.dataset['catalogFocusKey'],
                            boite: [left, top - haut, width, height].map(
                                Math.round
                            ),
                        };
                    })
                    .filter(
                        ({ boite: [, top, , height] }) =>
                            top + height > 0 && top < grille.clientHeight
                    )
            );
        }
        return releve;
    });
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-11-LISTE-NEUVE-${name}-${tag}.png` })
        .catch(() => undefined);
}

test.describe('@telephone Films : la liste, une neuve sous les filtres (4-11), une longue au doigt (3.28)', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('une autre catégorie ne bouge pas la page sur sa vitrine ; descendue, une catégorie ou un mot cherché commence sous les filtres ; 300 titres au doigt, chacun à sa place, le retour d’une fiche au même', async ({
        page,
    }) => {
        test.setTimeout(180_000);
        await ouvrirFilms(page);

        await test.step('la page encore sur sa vitrine : une autre catégorie ne la bouge pas', async () => {
            await defiler(page, 0);

            await choisirUneCategorie(page, 1);

            // Ni en haut forcé ni plus bas : là où elle était.
            await expect
                .poll(() =>
                    page.locator('app-grid-list').evaluate((g) => g.scrollTop)
                )
                .toBe(0);
            await expect(page.locator('lib-catalog-hero')).toBeInViewport();
            await capture(page, 'VITRINE');
        });

        await test.step('une autre catégorie, la page descendue : la liste commence sous les filtres, pas sur la vitrine', async () => {
            await revenirATout(page);
            // Descendue jusqu'à garder « Catégories (N) » à l'écran : la vitrine
            // passée, l'en-tête au ras du haut.
            const avant = await places(page);
            expect(avant.vitrine).not.toBeNull();
            expect(avant.entete).not.toBeNull();
            await defiler(page, Math.round((avant.entete?.haut ?? 0) + 24));
            await expect(
                page.getByTestId('catalog-category-pills-all-list')
            ).toBeInViewport();

            await choisirUneCategorie(page, 'la plus grande');

            // La capture même rouge : « avant », l'ancien code remonte la vitrine.
            try {
                await sousLesFiltres(page);
            } finally {
                await capture(page, 'CATEGORIE');
            }
        });

        await test.step('un mot cherché, la page descendue : la vitrine partie, la liste sous les filtres', async () => {
            await revenirATout(page);
            const avant = await places(page);
            await defiler(page, Math.round((avant.entete?.haut ?? 0) + 24));
            const champ = page.getByTestId('catalog-list-search');
            await expect(champ).toBeInViewport();

            // `catalog-list-search` est l'<input> lui-même.
            await champ.fill('a');
            await expect(page).toHaveURL(/[?&]q=a\b/);

            // Plus de vitrine pendant une recherche (D558) : le titre seul
            // au-dessus des filtres, et ceux-ci en haut.
            await expect(page.locator('lib-catalog-hero')).toHaveCount(0);
            try {
                await expect
                    .poll(async () => {
                        const p = await places(page);
                        return (
                            p.entete !== null &&
                            p.carte !== null &&
                            p.entete.haut >= -1 &&
                            p.entete.haut <= 80 &&
                            p.carte.haut >= p.entete.bas - 1 &&
                            p.carte.haut < TELEPHONE.height / 2
                        );
                    })
                    .toBe(true);
            } finally {
                await capture(page, 'RECHERCHE');
            }
        });

        await test.step('une longue liste lancée au doigt : peu de cartes, jamais un trou, chacune où elle serait avec toutes', async () => {
            await page.getByTestId('catalog-list-search').fill('');
            await expect(page).not.toHaveURL(/[?&]q=/);
            await revenirATout(page);

            // L'interrupteur coupé : chaque carte reste, les places à tenir.
            await rouvrirFilms(page, true);
            const avant = await placesDesCartes(page);
            // Sa descente, juste au-dessus, est ce qui les fait toutes venir.
            await expect
                .poll(
                    () =>
                        page
                            .locator(
                                'app-grid-list .grid-list__grid > mat-card'
                            )
                            .count(),
                    {
                        message:
                            'sans toutes les cartes, la comparaison ne prouverait rien',
                    }
                )
                .toBeGreaterThanOrEqual(300);

            await rouvrirFilms(page, false);
            const descente = await descendreAuDoigt(page);
            const vu = `SEEN near rows only: ${JSON.stringify(descente)}`;
            expect(descente.titres, vu).toBeGreaterThanOrEqual(300);
            expect(descente.cartesAuPlus, vu).toBeLessThan(45);
            expect(descente.vides, vu).toBeLessThanOrEqual(2);
            // Une relecture descend toute la liste, cinquante pas de deux
            // images : les 5 s d'une attente n'en finissaient aucune.
            await expect
                .poll(() => placesDesCartes(page), { timeout: 30_000 })
                .toEqual(avant);
        });

        await test.step('une fiche ouverte au milieu, puis Retour : le même titre au même endroit', async () => {
            const grille = page.locator('app-grid-list');
            await grille.evaluate((boite) =>
                boite.scrollTo({ top: 9000, behavior: 'instant' })
            );
            const carteAuMilieu = () =>
                page.evaluate(() => {
                    const boite = (
                        document.querySelector('app-grid-list') as HTMLElement
                    ).getBoundingClientRect();
                    const carte = document
                        .elementFromPoint(
                            boite.left + boite.width / 2,
                            boite.top + boite.height / 2
                        )
                        ?.closest<HTMLElement>('mat-card');
                    return carte
                        ? {
                              titre: carte.dataset['catalogFocusKey'],
                              haut: Math.round(
                                  carte.getBoundingClientRect().top
                              ),
                          }
                        : null;
                });
            await expect.poll(carteAuMilieu).not.toBeNull();
            const quittee = await carteAuMilieu();
            await page
                .locator(
                    `app-grid-list mat-card[data-catalog-focus-key="${quittee?.titre}"]`
                )
                .tap();
            await expect(grille).toHaveCount(0, { timeout: 20_000 });

            await page.goBack();

            await expect(grille).toBeVisible({ timeout: 20_000 });
            await expect.poll(carteAuMilieu).toEqual(quittee);
            await expect
                .poll(() =>
                    grille.locator('.grid-list__grid > mat-card').count()
                )
                .toBeLessThan(45);
        });
    });
});
