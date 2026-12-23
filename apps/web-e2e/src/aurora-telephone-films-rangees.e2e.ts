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
 * App mobile, 3.28 (`notes/APK-MOBILE.md` ; Hugo, 22 déc. 2026, #316) : au
 * doigt aussi, Films ne garde dans la page que les rangées proches de l'écran.
 * Elle gardait chaque carte descendue, son affiche avec. Ce que jest ne voit
 * pas : un vrai doigt qui lance la liste, les vraies hauteurs des titres, la
 * place tenue par le navigateur.
 *
 * Deux passages du même geste, l'interrupteur (`grid-list:windowing`) coupé
 * puis non : les mêmes cartes aux mêmes places, et deux lignes « SEEN » à lire
 * (les images lentes, la pire, les affiches pas encore là).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-films-rangees`.
 */

const LANGUE = 'iptvnator:preferred-language';
const INTERRUPTEUR = 'grid-list:windowing';
/** 8 catégories de 40 films. */
const COMPTE = { username: 'user1', password: 'pass1' };
const TELEPHONE = { width: 412, height: 915 };
const AFFICHE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#3b5"/></svg>';

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await page.route('https://picsum.photos/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: AFFICHE })
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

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
            touchPoints: y === undefined ? [] : [{ x: 206, y }],
        });
    let coups = 0;
    // 320 films : 25 000 px, 600 et la lancée à chaque coup.
    while (coups < 90) {
        coups += 1;
        await doigt('touchStart', 760);
        for (let y = 700; y >= 160; y -= 60) {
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
async function places(page: Page): Promise<unknown> {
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

test.describe('@telephone Films : au doigt, les rangées proches seules (3.28)', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('300 titres descendus, moins de 45 cartes dans la page, chacune où elle était ; le retour d’une fiche au même titre', async ({
        page,
    }) => {
        test.setTimeout(180_000);
        await addXtreamPortal(page, COMPTE);
        await page.evaluate(
            (langue) => localStorage.setItem(langue, 'fr'),
            LANGUE
        );

        let avant: unknown;

        await test.step('l’interrupteur coupé : chaque carte descendue reste, comme avant', async () => {
            await rouvrirFilms(page, true);
            const descente = await descendreAuDoigt(page);
            const vu = `SEEN every card kept: ${JSON.stringify(descente)}`;
            console.log(vu);
            expect(descente.titres, vu).toBeGreaterThanOrEqual(300);
            expect(descente.cartesAuPlus, vu).toBeGreaterThanOrEqual(300);
            avant = await places(page);
        });

        await test.step('les rangées proches : peu de cartes, jamais un trou, les mêmes places', async () => {
            await rouvrirFilms(page, false);
            const descente = await descendreAuDoigt(page);
            const vu = `SEEN near rows only: ${JSON.stringify(descente)}`;
            console.log(vu);
            expect(descente.titres, vu).toBeGreaterThanOrEqual(300);
            expect(descente.cartesAuPlus, vu).toBeLessThan(45);
            expect(descente.vides, vu).toBeLessThanOrEqual(2);
            await expect.poll(() => places(page)).toEqual(avant);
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
