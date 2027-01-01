import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { chainesQuiJouent } from './live-channels-playing.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le lecteur du Direct au téléphone (3R-TEL-LECTEUR-DIRECT-F5) et son mini
 * (3R-TEL-MINI-DIRECT-F5) : une chaîne touchée joue sur tout l'écran noir,
 * avec ‹ et le nom de la chaîne (`lecteur.html`, vue « Direct », l. 699-738),
 * jamais dans la mise en page du PC (la colonne des chaînes au-dessus du
 * lecteur) ; ‹ la met en petit sur les chaînes, avec la pastille « Direct »
 * et sans −10 s ni +10 s (`mini-lecteur.html:151`) ; ✕ l'arrête. Le PC ne
 * change pas. Une chaîne tombée (3R-TEL-MINI-ERREUR-DEBORDE-F5) : le mini le
 * dit en une ligne, sa carte entière revient « en grand » ; la chaîne d'avant
 * et celle d'après y restent, de chaque côté de « Réessayer » (4.25).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-direct-lecteur`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
/** Une catégorie de 60 chaînes : plus que les 50 qu'une liste dessine d'abord. */
const LONGUE = { username: 'longue', password: 'longue' };
const LANGUE = 'iptvnator:preferred-language';
const DEBOUT = { width: 390, height: 844 };
const COUCHE = { width: 844, height: 390 };
const PC = { width: 1280, height: 800 };

/** Le lecteur du Direct : dans sa page, ou garé sous body en petit. */
const lecteur = (page: Page) =>
    page.locator(
        'app-live-stream-layout .video-player, .mini-parking .video-player'
    );
const retour = (page: Page) =>
    page.locator('[data-testid="live-player-phone-back"]');
const mini = (page: Page) => page.locator('[data-testid="mini-player"]');
const tuiles = (page: Page) =>
    page.locator('app-grid-list#live-channel-tiles mat-card.grid-card--tile');

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/**
 * Relève, image par image, les lignes de la page « Catégories » vues à l'écran.
 * À poser avant d'ouvrir l'app ; ce qui est rendu lit ce relevé et le vide.
 */
async function lignesVues(page: Page): Promise<() => Promise<number[]>> {
    type Releve = { __lignesVues: number[] };
    await page.addInitScript(() => {
        const releve = window as unknown as Releve;
        releve.__lignesVues = [];
        const image = () => {
            const ligne = document.querySelector(
                'app-workspace-shell-context-sidebar .category-item'
            );
            if (ligne && getComputedStyle(ligne).visibility === 'visible') {
                const { left, right } = ligne.getBoundingClientRect();
                if (left < innerWidth && right > 0) {
                    releve.__lignesVues.push(Math.round(left));
                }
            }
            requestAnimationFrame(image);
        };
        requestAnimationFrame(image);
    });
    return () =>
        page.evaluate(() =>
            (window as unknown as Releve).__lignesVues.splice(0)
        );
}

/** Le compte, l'app en français, les chaînes du Direct. */
async function leDirect(page: Page, compte = COMPTE): Promise<void> {
    await addXtreamPortal(page, compte);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(tuiles(page).nth(3)).toBeVisible({ timeout: 20_000 });
}

/** La chaîne n° `rang` touchée ; sa vidéo marquée pour la suivre. */
async function jouer(page: Page, rang: number): Promise<void> {
    await tuiles(page).nth(rang).click();
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
    await expect(lecteur(page).locator('video')).toHaveCount(1, {
        timeout: 15_000,
    });
    await lecteur(page)
        .locator('video')
        .evaluate(
            (video, marque) => video.setAttribute('data-marque', marque),
            `chaine-${rang}`
        );
}

/**
 * ‹ touché ; la barre du haut se cache 2,5 s après le dernier geste : un
 * toucher sur l'image (loin du bouton lecture) la ramène d'abord.
 */
async function reduire(page: Page): Promise<void> {
    await expect(async () => {
        const classes =
            (await page
                .locator('.live-player-phone__top')
                .getAttribute('class')) ?? '';
        if (classes.includes('live-player-phone__top--hidden')) {
            const b = await boite(lecteur(page).locator('video'));
            await page.touchscreen.tap(
                b.x + b.width / 2,
                b.y + b.height * 0.15
            );
        }
        await retour(page).click({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/** ⏮ ou ⏭ touché ; la barre, si elle s'est cachée, ramenée d'abord. */
async function changerDeChaine(
    page: Page,
    sens: 'before' | 'after'
): Promise<void> {
    await expect(async () => {
        const barre = lecteur(page).locator('.player-controls__bar');
        const classes = (await barre.getAttribute('class')) ?? '';
        if (!classes.includes('player-controls__bar--visible')) {
            const b = await boite(lecteur(page).locator('video'));
            await page.touchscreen.tap(
                b.x + b.width / 2,
                b.y + b.height * 0.15
            );
        }
        await lecteur(page)
            .getByTestId(`player-controls-channel-${sens}`)
            .click({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/**
 * Un vrai doigt qui glisse sur l'image, par ces points (fractions de sa
 * largeur) ; `tenu` se vérifie le doigt encore posé, avant qu'il se ramène.
 */
async function glisser(
    page: Page,
    [depart, ...points]: readonly number[],
    tenu?: () => Promise<void>,
    ramene: readonly number[] = []
): Promise<void> {
    const b = await boite(lecteur(page).locator('video'));
    const doigt = await page.context().newCDPSession(page);
    const envoyer = (type: 'touchStart' | 'touchMove', x: number) =>
        doigt.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: [{ x: b.x + b.width * x, y: b.y + b.height * 0.3 }],
        });
    await envoyer('touchStart', depart);
    for (const x of points) await envoyer('touchMove', x);
    await tenu?.();
    for (const x of ramene) await envoyer('touchMove', x);
    await doigt.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
    });
    await doigt.detach();
}

/**
 * Sur la carte d'une chaîne tombée : la chaîne d'avant, « Réessayer », celle
 * d'après, sur une ligne, tout entières dans l'écran, à la taille d'un doigt.
 */
async function deChaqueCote(
    carte: Locator,
    ecran: { width: number; height: number }
) {
    const avant = await boite(carte.getByTestId('playback-channel-before'));
    const apres = await boite(carte.getByTestId('playback-channel-after'));
    const offre = await boite(
        carte
            .getByTestId('playback-retry')
            .locator('.web-player-diagnostic__player-pill')
    );
    for (const bouton of [avant, apres]) {
        expect(Math.round(bouton.width)).toBe(48);
        expect(Math.round(bouton.height)).toBe(48);
        expect(
            Math.abs(
                bouton.y + bouton.height / 2 - (offre.y + offre.height / 2)
            )
        ).toBeLessThan(2);
    }
    expect(avant.x).toBeGreaterThanOrEqual(0);
    expect(avant.x + avant.width).toBeLessThanOrEqual(offre.x);
    expect(offre.x + offre.width).toBeLessThanOrEqual(apres.x);
    expect(apres.x + apres.width).toBeLessThanOrEqual(ecran.width);
    expect(apres.y + apres.height).toBeLessThanOrEqual(ecran.height);
}

/** Les boutons du mini : montrés d'un toucher s'ils ne le sont pas. */
async function boutonDuMini(page: Page, testId: string): Promise<Locator> {
    const bouton = page.locator(`[data-testid="${testId}"]`);
    if (!(await bouton.isVisible())) {
        await mini(page).click();
    }
    await expect(bouton).toBeVisible();
    return bouton;
}

/**
 * Le mini montre ces boutons et aucun autre, lus d'un seul coup. Ils se
 * cachent seuls après 3 s (`MINI_CONTROLS_HIDE_MS`) : un `toHaveCount(0)`
 * attend plus longtemps, et passe même sur un bouton de trop.
 */
async function lesBoutonsDuMini(page: Page, attendus: string[]) {
    await expect(async () => {
        await boutonDuMini(page, 'mini-expand');
        const montres = await page
            .locator('app-inline-player-mini button')
            .evaluateAll((boutons) =>
                boutons.map((bouton) => bouton.getAttribute('data-testid'))
            );
        expect(montres).toEqual(attendus);
    }).toPass({ timeout: 10_000 });
}

/**
 * La ligne « Lecture impossible » du mini : sur une ligne, tout entière dans
 * le mini, au-dessus de la pastille « Direct » sans la toucher.
 */
async function ligneDansLeMini(page: Page, ligne: Locator, largeur: number) {
    const m = await boite(mini(page));
    expect(Math.round(m.width)).toBe(largeur);
    const l = await boite(ligne);
    expect(l.x).toBeGreaterThanOrEqual(m.x);
    expect(l.y).toBeGreaterThanOrEqual(m.y);
    expect(l.x + l.width).toBeLessThanOrEqual(m.x + m.width);
    expect(l.y + l.height).toBeLessThanOrEqual(m.y + m.height);
    expect(l.height).toBeLessThan(30);
    const p = await boite(page.locator('[data-testid="mini-live"]'));
    expect(l.y + l.height).toBeLessThanOrEqual(p.y);
}

/**
 * L'émission en cours (5-BARRE-PROGRAMME-F5), debout : sa barre sur toute la
 * ligne ; dessous, son début à gauche, sa fin puis « Direct » à droite.
 */
async function lEmissionEnCours(page: Page) {
    const ligne = lecteur(page).locator('app-player-timeline');
    const heure = (bout: string) =>
        ligne.getByTestId(`player-controls-programme-${bout}`);
    await expect(heure('start')).toHaveText(/^\s*\d{2}:\d{2}\s*$/);
    await expect(heure('stop')).toHaveText(/^\s*\d{2}:\d{2}\s*$/);
    const l = await boite(ligne);
    const barre = await boite(ligne.getByTestId('player-controls-programme'));
    const debut = await boite(heure('start'));
    const fin = await boite(heure('stop'));
    const direct = await boite(ligne.locator('.player-controls__live-badge'));
    expect(Math.abs(barre.width - l.width)).toBeLessThan(1);
    for (const dessous of [debut, fin, direct]) {
        expect(dessous.y).toBeGreaterThanOrEqual(barre.y + barre.height - 0.5);
    }
    expect(Math.abs(debut.x - l.x)).toBeLessThan(1);
    expect(Math.abs(direct.x + direct.width - (l.x + l.width))).toBeLessThan(1);
    expect(fin.x).toBeGreaterThan(debut.x + debut.width);
    const entre = direct.x - (fin.x + fin.width);
    expect(entre).toBeGreaterThan(0);
    expect(entre).toBeLessThan(20);
}

/** La rangée du haut ramenée d'un toucher sur l'image, si elle s'est cachée. */
async function rangeeDuHaut(page: Page): Promise<void> {
    const haut = page.locator('.live-player-phone__top');
    await expect(async () => {
        const classes = (await haut.getAttribute('class')) ?? '';
        if (classes.includes('live-player-phone__top--hidden')) {
            const b = await boite(lecteur(page).locator('video'));
            await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.3);
        }
        await expect(haut).not.toHaveClass(/__top--hidden/, {
            timeout: 1_000,
        });
    }).toPass({ timeout: 15_000 });
}

/**
 * 4.58 : le nom d'une émission touché ouvre sa fiche, celle du PC : le même
 * nom, l'heure et le résumé ; fermée, la même chaîne joue encore, en grand.
 */
async function laFiche(
    page: Page,
    laquelle: 'now' | 'next',
    image: string
): Promise<void> {
    const nom = page.locator(`[data-testid="live-player-phone-${laquelle}"]`);
    const fiche = page.locator('.epg-programme-dialog-panel');
    await page
        .locator('video')
        .evaluate((video) => video.setAttribute('data-avant-la-fiche', ''));
    // `soft` jusqu'à l'image : le code d'avant y arrive aussi, puis tombe.
    await expect
        .soft(async () => {
            await rangeeDuHaut(page);
            await nom.tap({ timeout: 1_500 });
            await expect(fiche).toBeVisible({ timeout: 1_500 });
        })
        .toPass({ timeout: 15_000 });
    await expect.soft(fiche.locator('.epg-dialog__desc')).not.toBeEmpty();
    if (!(await fiche.isVisible())) await rangeeDuHaut(page);
    await pictureForCase(page, image);
    await expect(fiche).toBeVisible();
    // Attendu, pas lu une seule fois à l'ouverture de la fiche.
    const ligneDuTitre = fiche.locator('.epg-dialog__title');
    await expect(ligneDuTitre).toHaveText(/\S/);
    const titre = (await ligneDuTitre.textContent())?.trim() ?? '';
    await expect(nom).toContainText(titre);
    await fiche.locator('.epg-dialog__close').tap();
    await expect(fiche).toHaveCount(0);
    await expect(lecteur(page)).not.toHaveClass(/live-player-phone--mini/);
    await expect(page.locator('video')).toHaveCount(1);
    await expect(page.locator('video[data-avant-la-fiche]')).toHaveCount(1);
}

/** 600 lettres : plus que la fiche n'en montre d'un coup. */
const LONG_RESUME = Array(5)
    .fill(
        'Dans un village de montagne que la neige coupe du monde, trois voisins que tout oppose tiennent ensemble tout un hiver.'
    )
    .join(' ');

/** Le guide du faux fournisseur, sa première émission au long résumé. */
async function premierResumeLong(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const demandee = new URL(route.request().url());
        if (demandee.searchParams.get('action') !== 'get_simple_data_table') {
            return route.fallback();
        }
        const url = new URL(`${MOCK_SERVER}/xtream`);
        demandee.searchParams.forEach((valeur, cle) => {
            if (cle !== 'targetId') url.searchParams.set(cle, valeur);
        });
        const response = await route.fetch({ url: url.toString() });
        const json = await response.json();
        json.payload.epg_listings[0].description =
            Buffer.from(LONG_RESUME).toString('base64');
        await route.fulfill({ response, json });
    });
}

/** Ce que l'app du téléphone reçoit de « Télécharger ». */
interface Demande {
    readonly contentType: string;
    readonly title: string;
    readonly url: string;
    readonly otherUrls?: readonly string[];
    readonly catchup: { startTimestamp: number; stopTimestamp: number };
}

/** L'app du téléphone autour de la page (`phone.js`) ; rend ses demandes. */
async function dansLApp(page: Page): Promise<() => Promise<Demande[]>> {
    await page.addInitScript(() => {
        const demandes: unknown[] = [];
        Object.assign(window, {
            demandes,
            AuroraPhone: {
                tell: () => undefined,
                player: true,
                network: {
                    state: 'internet',
                    counted: false,
                    abroad: false,
                    saving: false,
                    waits: false,
                },
                downloads: {
                    downloadsGetList: async () => [],
                    downloadsGetDefaultFolder: async () => 'phone',
                    downloadsDiskSpace: async () => ({
                        freeBytes: 6 * 1024 ** 3,
                        ready: [],
                    }),
                    downloadsWatches: async () => undefined,
                    onDownloadsUpdate: () => () => undefined,
                    downloadsStart: async (demande: unknown) => {
                        demandes.push(demande);
                        return { success: true, id: 1 };
                    },
                },
            },
        });
    });
    return () =>
        page.evaluate(
            () => (window as unknown as { demandes: Demande[] }).demandes
        );
}

/** Le lecteur couvre tout l'écran, barres comprises. */
async function toutLEcran(
    page: Page,
    ecran: { width: number; height: number }
) {
    await expect(lecteur(page)).toHaveClass(/live-player-phone/);
    await expect(lecteur(page)).not.toHaveClass(/live-player-phone--mini/);
    await expect
        .poll(async () => {
            const b = await boite(lecteur(page));
            return [b.x, b.y, Math.round(b.width), Math.round(b.height)];
        })
        .toEqual([0, 0, ecran.width, ecran.height]);
    // Le bas de l'écran (la barre des onglets) est sous le lecteur.
    const dessus = await page.evaluate(
        ({ x, y }) =>
            document.elementFromPoint(x, y)?.closest('.video-player') !== null,
        { x: ecran.width / 2, y: ecran.height - 8 }
    );
    expect(dessus).toBe(true);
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

test.describe('@telephone le lecteur du Direct au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );

    test.describe('tenu debout', () => {
        test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

        test('une chaîne joue sur tout l’écran : ‹ puis son nom dessous, ni la colonne des chaînes ni le guide ; ‹ : la même vidéo en petit sur les chaînes ; en grand, puis ✕ ; le retour d’Android la met en petit ; une autre chaîne touchée joue en grand ; couché, ‹ et le nom sur une seule ligne', async ({
            page,
        }, testInfo) => {
            test.setTimeout(90_000);
            // La chaîne joue : tombée, le mini n'aurait pas de pause (le
            // test « une chaîne tombée » plus bas).
            await chainesQuiJouent(page);
            await leDirect(page);
            const avant = await tuiles(page).count();
            await jouer(page, 0);
            await toutLEcran(page, DEBOUT);
            await expect(retour(page)).toBeVisible();
            const nom = page.locator('.live-player-phone__title');
            await expect(nom).not.toBeEmpty();
            // Debout : ‹ sur la 1re ligne, le nom sous lui.
            const b = await boite(retour(page));
            const n = await boite(nom);
            expect(b.width).toBe(44);
            expect(b.height).toBe(44);
            expect(n.y).toBeGreaterThanOrEqual(b.y + b.height);
            await page.screenshot({
                path: testInfo.outputPath('direct-emission-en-cours.png'),
            });
            await lEmissionEnCours(page);
            await laFiche(page, 'now', 'tel-direct-fiche-emission');
            // La page du PC n'est plus là : ni la colonne, ni le guide.
            await expect(
                page.locator('app-live-stream-layout .sidebar')
            ).toHaveCount(0);
            await expect(
                page.locator('app-live-stream-layout .epg--inline')
            ).toHaveCount(0);
            // Les chaînes restent vivantes dessous, pour le mini.
            await expect(tuiles(page).first()).toBeAttached();
            const premier = await nom.innerText();

            // ‹ : la même vidéo en petit sur les chaînes, « Direct », sans
            // −10 s ni +10 s ; en grand, puis ✕.
            await reduire(page);

            await expect(mini(page)).toBeVisible();
            // Les chaînes là où on les a laissées : « Tout », pas la
            // catégorie de la chaîne jouée.
            await expect(tuiles(page)).toHaveCount(avant);
            await expect(lecteur(page)).toHaveClass(/live-player-phone--mini/);
            await expect(page.locator('video')).toHaveCount(1);
            await expect(
                page.locator('video[data-marque="chaine-0"]')
            ).toHaveCount(1);
            const pastille = page.locator('[data-testid="mini-live"]');
            await expect(pastille).toBeVisible();
            await expect(pastille).toHaveText('Direct');
            // En bas à droite, tout entier dans l'écran.
            const m = await boite(mini(page));
            expect(m.x).toBeGreaterThanOrEqual(0);
            expect(m.y).toBeGreaterThanOrEqual(0);
            expect(m.x + m.width).toBeLessThanOrEqual(DEBOUT.width);
            expect(m.y + m.height).toBeLessThanOrEqual(DEBOUT.height);
            expect(m.x + m.width / 2).toBeGreaterThan(DEBOUT.width / 2);
            expect(m.width).toBeLessThan(DEBOUT.width);
            // Les chaînes de nouveau à l'œil, sans la colonne du PC.
            await expect(tuiles(page).nth(1)).toBeVisible();
            await expect(
                page.locator('app-live-stream-layout .sidebar')
            ).toHaveCount(0);
            await lesBoutonsDuMini(page, [
                'mini-expand',
                'mini-close',
                'mini-toggle',
            ]);

            await (await boutonDuMini(page, 'mini-expand')).click();
            await toutLEcran(page, DEBOUT);
            await expect(
                page.locator('video[data-marque="chaine-0"]')
            ).toHaveCount(1);

            await reduire(page);
            await expect(mini(page)).toBeVisible();
            await (await boutonDuMini(page, 'mini-close')).click();
            await expect(lecteur(page)).toHaveCount(0);
            await expect(page.locator('video')).toHaveCount(0);
            await expect(tuiles(page).first()).toBeVisible();
            await expect(
                page.locator('app-live-stream-layout .sidebar')
            ).toHaveCount(0);

            // Le retour d'Android met la chaîne en petit, jamais ne l'arrête.
            await jouer(page, 0);
            await toutLEcran(page, DEBOUT);
            await page.goBack();
            await expect(mini(page)).toBeVisible();
            await expect(
                page.locator('video[data-marque="chaine-0"]')
            ).toHaveCount(1);

            // Une autre chaîne touchée sous le mini joue en grand.
            // Une chaîne d'une autre catégorie : la liste est restée sur
            // « Tout » (sa catégorie, Newsroom, n'en a que deux).
            await tuiles(page).nth(2).click();
            await toutLEcran(page, DEBOUT);
            await expect(page.locator('video')).toHaveCount(1);
            await expect(
                page.locator('.live-player-phone__title')
            ).not.toHaveText(premier);

            // De chaque côté de Lecture : la chaîne d'après dans la liste,
            // puis celle d'avant, sans repasser par les chaînes (3.35).
            const jouee = await nom.innerText();
            await changerDeChaine(page, 'after');
            await expect(nom).not.toHaveText(jouee);
            const suivante = await nom.innerText();
            await toutLEcran(page, DEBOUT);
            await expect(page.locator('video')).toHaveCount(1);
            await changerDeChaine(page, 'before');
            await expect(nom).toHaveText(jouee);

            // Le doigt glissé (4.25, C720 A) : avant de lâcher, le nom de la
            // chaîne visée et son émission, ceux de sa tuile, sur une ligne ;
            // ramené, il ne change rien.
            const bulle = lecteur(page).locator('.player-controls__feedback');
            const emission = tuiles(page)
                .filter({ has: page.getByText(suivante, { exact: true }) })
                .locator('.channel-tile-now-title');
            const nommee = async () => {
                // Tenue par le doigt : elle ne s'efface pas.
                await expect(bulle).toHaveCSS('animation-name', 'none');
                await pictureForCase(page, 'glisser-chaine-telephone');
                await expect(bulle.locator('span')).toHaveText(suivante);
                await expect(bulle.locator('small')).toHaveText(
                    await emission.allTextContents()
                );
                const place = await boite(bulle);
                expect(place.x).toBeGreaterThanOrEqual(0);
                expect(place.x + place.width).toBeLessThanOrEqual(DEBOUT.width);
                expect(place.height).toBeLessThan(50);
                // Au-dessus de Lecture, jamais dessus
                // (DEFAUT-TELEPHONE-NOM-CHAINE-SUR-LECTURE-F1).
                const lecture = await boite(
                    lecteur(page).locator('.player-controls__play')
                );
                expect(place.y + place.height).toBeLessThanOrEqual(lecture.y);
            };
            await glisser(page, [0.7, 0.5, 0.3], nommee, [0.5, 0.68]);
            await expect(bulle).toHaveCount(0);
            await expect(nom).toHaveText(jouee);
            await glisser(page, [0.7, 0.5, 0.3]);
            await expect(nom).toHaveText(suivante);
            await glisser(page, [0.3, 0.5, 0.7]);
            await expect(nom).toHaveText(jouee);
            await expect(page.locator('video')).toHaveCount(1);

            // Couché : tout l'écran, ‹ et le nom sur une seule ligne. Couchées,
            // les chaînes disent « Tourne ton téléphone » : la chaîne s'est
            // touchée debout, puis le téléphone se couche avec elle.
            await page.setViewportSize(COUCHE);
            await toutLEcran(page, COUCHE);
            await expect(page.locator('app-phone-turn-back')).toBeHidden();
            const bCouche = await boite(retour(page));
            const nCouche = await boite(nom);
            expect(nCouche.x).toBeGreaterThan(bCouche.x + bCouche.width);
            expect(
                Math.abs(
                    nCouche.y +
                        nCouche.height / 2 -
                        (bCouche.y + bCouche.height / 2)
                )
            ).toBeLessThan(4);

            // L'émission et « Ensuite » à la suite du nom, sur sa ligne (3.35).
            await rangeeDuHaut(page);
            const emissions = page.locator(
                '[data-testid="live-player-phone-guide"]'
            );
            await expect(emissions).toBeVisible({ timeout: 10_000 });
            const suite = await boite(emissions);
            expect(suite.x).toBeGreaterThan(nCouche.x + nCouche.width);
            await page.screenshot({
                path: test.info().outputPath('direct-couche-emission.png'),
            });
            await laFiche(page, 'next', 'tel-direct-fiche-suivante');

            // En plein écran, les commandes montraient le nom seul : le nom,
            // l'émission et « Ensuite » y sont, sur la ligne du cadenas, et la
            // fiche s'ouvre au-dessus
            // (DEFAUT-TELEPHONE-DIRECT-EMISSION-ABSENTE-COUCHE-F1).
            await expect(async () => {
                await rangeeDuHaut(page);
                await lecteur(page)
                    .getByRole('button', {
                        name: 'Passer en plein écran',
                        exact: true,
                    })
                    .tap({ timeout: 1_500 });
            }).toPass({ timeout: 15_000 });
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(true);
            await rangeeDuHaut(page);
            await pictureForCase(page, 'tel-direct-plein-ecran');
            await laFiche(page, 'next', 'tel-direct-plein-ecran-fiche');
            const enGrand = page.locator(':fullscreen');
            const nomEnGrand = enGrand.locator('.live-player-phone__title');
            await expect(nomEnGrand).toHaveText(jouee);
            await expect(
                enGrand.locator('.player-controls__title')
            ).toBeHidden();
            const [n1, e1, c1] = await Promise.all([
                boite(nomEnGrand),
                boite(enGrand.locator('.live-player-phone__guide')),
                boite(enGrand.locator('[data-testid="live-player-lock"]')),
            ]);
            expect(n1.x).toBeGreaterThanOrEqual(0);
            expect(e1.x).toBeGreaterThan(n1.x + n1.width);
            expect(c1.x).toBeGreaterThanOrEqual(e1.x + e1.width);
            const milieu = c1.y + c1.height / 2;
            expect(Math.abs(n1.y + n1.height / 2 - milieu)).toBeLessThan(4);
            expect(Math.abs(e1.y + e1.height / 2 - milieu)).toBeLessThan(4);
        });

        // 6.5 : aucune vue du guide au téléphone. La fiche de l'émission en
        // cours y mène à celle d'avant : revue, ou téléchargée.
        test('dans l’app, la fiche de l’émission en cours mène à celle d’avant, sans que rien bouge sous le doigt ; « Télécharger » la demande au téléphone', async ({
            page,
        }) => {
            test.setTimeout(90_000);
            await chainesQuiJouent(page);
            await premierResumeLong(page);
            const demandes = await dansLApp(page);
            await leDirect(page);
            await jouer(page, 0);
            const nom = page.locator('[data-testid="live-player-phone-now"]');
            const fiche = page.locator('.epg-programme-dialog-panel');
            const titre = fiche.locator('.epg-dialog__title');
            const rangee = fiche.locator('.epg-dialog__around');
            const vers = (cote: 'before' | 'after') =>
                fiche.locator(`[data-testid="programme-${cote}"]`);
            const telecharger = fiche.locator(
                '[data-testid="download-catchup"]'
            );
            await expect(async () => {
                await rangeeDuHaut(page);
                await nom.tap({ timeout: 1_500 });
                await expect(fiche).toBeVisible({ timeout: 1_500 });
            }).toPass({ timeout: 15_000 });
            await expect(titre).toHaveText(/\S/);
            const enCours = (await titre.innerText()).trim();
            await pictureForCase(page, 'tel-emission-en-cours');
            await expect(telecharger).toHaveCount(0);

            const nomAvant = vers('before').locator('.epg-dialog__step-name');
            await expect(nomAvant).toHaveText(/\S/);
            const avant = (await nomAvant.innerText()).trim();
            // « trial » attend que la fiche ait fini de s'ouvrir.
            await vers('before').tap({ trial: true });
            const place = await boite(rangee);
            await vers('before').tap();
            await expect(titre).toHaveText(avant);
            await expect(vers('after')).toContainText(enCours);
            await expect(telecharger).toBeVisible();
            await pictureForCase(page, 'tel-emission-avant');
            await expect.poll(() => boite(rangee)).toEqual(place);

            // Un long résumé défile seul : les boutons ne bougent pas non plus.
            const resume = fiche.locator('.epg-dialog__desc');
            const revoir = fiche.locator('.epg-dialog__btn--primary');
            const places = [await boite(telecharger), await boite(revoir)];
            // Un résumé court ne laisse pas de vide au-dessus des boutons.
            const finDuTexte = await resume.evaluate((p) => {
                const texte = document.createRange();
                texte.selectNodeContents(p);
                return texte.getBoundingClientRect().bottom;
            });
            expect(places[0].y - finDuTexte).toBeLessThan(40);
            await vers('before').tap();
            await expect(resume).toHaveText(LONG_RESUME);
            await pictureForCase(page, 'tel-emission-long-resume');
            await expect(telecharger).toBeInViewport({ ratio: 1 });
            await expect(revoir).toBeInViewport({ ratio: 1 });
            expect([await boite(telecharger), await boite(revoir)]).toEqual(
                places
            );
            await expect.poll(() => boite(rangee)).toEqual(place);
            await resume.evaluate((p) => p.scrollBy(0, p.scrollHeight));
            await expect
                .poll(() => resume.evaluate((p) => p.scrollTop))
                .toBeGreaterThan(0);
            await vers('after').tap();
            await expect(titre).toHaveText(avant);

            // Couchée, la rangée reste tout entière à l'écran.
            await page.setViewportSize(COUCHE);
            await expect(rangee).toBeInViewport({ ratio: 1 });
            await pictureForCase(page, 'tel-emission-avant-couche');
            await page.setViewportSize(DEBOUT);

            await telecharger.tap();
            await expect(fiche).toHaveCount(0);
            await expect.poll(demandes).toHaveLength(1);
            const [demande] = await demandes();
            expect(demande).toMatchObject({
                contentType: 'catchup',
                title: avant,
            });
            const { startTimestamp, stopTimestamp } = demande.catchup;
            expect(stopTimestamp - startTimestamp).toBe(30 * 60);
            expect(stopTimestamp * 1000).toBeLessThanOrEqual(Date.now());
            expect(Date.now() - stopTimestamp * 1000).toBeLessThan(31 * 60_000);
            // Le téléphone les essaie l'une après l'autre, la place libre.
            const adresses = [demande.url, ...(demande.otherUrls ?? [])];
            expect(new Set(adresses).size).toBe(3);
            for (const adresse of adresses) {
                expect(adresse.startsWith(MOCK_SERVER)).toBe(true);
            }
            // La chaîne joue encore, en grand.
            await expect(lecteur(page)).not.toHaveClass(
                /live-player-phone--mini/
            );
            await expect(
                page.locator('video[data-marque="chaine-0"]')
            ).toHaveCount(1);
        });

        // DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 déc. 2026) : les chaînes
        // revenaient en haut ; et Films ne rendait que les 50 premières.
        test('une longue catégorie de chaînes, la dernière joue en petit ; un tour à l’Accueil, puis dans Films, « en grand » : les chaînes sont là où on les a laissées', async ({
            page,
        }, testInfo) => {
            test.setTimeout(90_000);
            await chainesQuiJouent(page);
            const vues = await lignesVues(page);
            await leDirect(page, LONGUE);
            // La page Catégories de la maquette (`categories-tel.png`), que
            // le Direct seul ouvre encore : Films et Séries ouvrent leur boîte
            // (aurora-telephone-films.e2e.ts, d'où viennent ces lignes). Toute
            // la largeur, du haut à la barre du bas, sans ✕ ni voile ; ‹ la
            // ferme (le Retour d'Android : phone-back-closes.spec.ts).
            const tiroir = page.getByTestId('context-drawer-toggle');
            const colonne = page.locator('app-workspace-shell-context-sidebar');
            const dessous = page.locator('main.workspace-content');
            // Fermée, elle attend hors de l'écran, ses lignes déjà dessinées
            // et hors d'atteinte (5-TEL-DIRECT-CATEGORIES-141MS-F1).
            await expect(colonne).toHaveAttribute('inert', '');
            await expect(colonne.locator('.category-item').first()).toHaveCSS(
                'visibility',
                'visible'
            );
            // read once: lire vide le relevé, relire cacherait une ligne vue.
            expect(await vues(), 'en arrivant, rien ne traverse').toEqual([]);
            expect((await boite(colonne)).x).toBeGreaterThanOrEqual(
                page.viewportSize()?.width ?? 0
            );
            await tiroir.tap();
            await expect(colonne).toHaveClass(/drawer-open/);
            // Ouverte : elle seule à portée, le focus entré dedans.
            await expect(colonne).not.toHaveAttribute('inert');
            await expect(dessous).toHaveAttribute('inert', '');
            await expect(colonne.locator(':focus')).toHaveCount(1);
            await expect
                .poll(async () => (await colonne.boundingBox())?.x)
                .toBe(0);
            const cadre = await boite(colonne);
            expect(cadre.width).toBe(page.viewportSize()?.width);
            expect(cadre.y).toBe(0);
            expect(cadre.y + cadre.height).toBeLessThanOrEqual(
                (await boite(page.locator('nav.bottom-bar'))).y + 1
            );
            await expect(page.getByTestId('context-drawer-close')).toBeHidden();
            await expect(
                page.getByTestId('context-drawer-backdrop')
            ).toHaveCount(0);
            await page.getByTestId('context-category-page-back').tap();
            await expect(colonne).not.toHaveClass(/drawer-open/);
            await expect(dessous).not.toHaveAttribute('inert');
            await expect(colonne).toHaveAttribute('inert', '');
            await expect(tiroir).toBeFocused();

            await tiroir.tap();
            const categorie = page
                .locator('.context-panel .category-item')
                .last();
            await expect(categorie).toBeVisible({ timeout: 10_000 });
            await categorie.tap();
            await expect(categorie).toHaveAttribute('aria-current', 'true');

            const chaines = page.locator('app-grid-list#live-channel-tiles');
            const place = () =>
                chaines.evaluate((grille) => Math.round(grille.scrollTop));
            await expect(async () => {
                await chaines.evaluate((grille) =>
                    grille.scrollTo({ top: grille.scrollHeight })
                );
                expect(await tuiles(page).count()).toBe(60);
            }).toPass({ timeout: 15_000 });
            await jouer(page, 59);
            await reduire(page);
            await expect(mini(page)).toBeVisible();
            await expect(tuiles(page).last()).toBeInViewport();
            const laissees = await place();

            for (const [par, onglet, adresse] of [
                ['accueil', 'bottom-tab-home', /\/workspace\/dashboard/],
                ['films', 'bottom-tab-movies', /\/vod/],
            ] as const) {
                await page.getByTestId(onglet).tap();
                await expect(page).toHaveURL(adresse);
                await expect(chaines).toHaveCount(0);
                await vues();
                await (await boutonDuMini(page, 'mini-expand')).click();
                await toutLEcran(page, DEBOUT);
                await expect(
                    page.locator('video[data-marque="chaine-59"]')
                ).toHaveCount(1);
                await reduire(page);
                await expect(mini(page)).toBeVisible();
                await expect(tuiles(page).first()).toBeAttached();
                // read once: lire vide le relevé, relire cacherait une ligne.
                expect(await vues(), par).toEqual([]);
                await page.screenshot({
                    path: testInfo.outputPath(`chaines-retour-${par}.png`),
                });
                expect(await place(), par).toBe(laissees);
                await expect(tuiles(page), par).toHaveCount(60);
            }
        });

        test('une chaîne tombée : le mini le dit en une ligne, sans pause, jusqu’au plus petit ; en grand, la carte entière', async ({
            page,
        }, testInfo) => {
            test.setTimeout(150_000);
            await leDirect(page);
            await jouer(page, 0);
            // Le faux serveur renvoie la chaîne vers une adresse que l'essai
            // coupe : la carte d'erreur, en grand.
            const carte = page.getByTestId('playback-diagnostic-banner');
            await expect(carte).toBeVisible({ timeout: 30_000 });

            // La chaîne d'avant et celle d'après restent sous le doigt, sans
            // repasser par les chaînes (4.25). Les deux images d'abord : le
            // code d'avant y arrive aussi, puis tombe.
            const tenues = [
                [COUCHE, 'tel-chaine-tombee-couche'],
                [DEBOUT, 'tel-chaine-tombee'],
            ] as const;
            for (const [ecran, image] of tenues) {
                await page.setViewportSize(ecran);
                await toutLEcran(page, ecran);
                await pictureForCase(page, image);
            }
            const dAvant = carte.getByTestId('playback-channel-before');
            await expect(dAvant).toBeVisible();
            for (const [ecran] of tenues) {
                await page.setViewportSize(ecran);
                await toutLEcran(page, ecran);
                await deChaqueCote(carte, ecran);
            }
            const nom = page.locator('.live-player-phone__title');
            const tombee = await nom.innerText();
            await carte.getByTestId('playback-channel-after').tap();
            await expect(nom).not.toHaveText(tombee);
            // Tombée elle aussi : il continue depuis sa carte.
            await expect(carte).toBeVisible({ timeout: 30_000 });
            await dAvant.tap();
            await expect(nom).toHaveText(tombee);
            await expect(carte).toBeVisible({ timeout: 30_000 });

            await retour(page).click();
            await expect(mini(page)).toBeVisible();

            const ligne = page.locator('[data-testid="mini-failure"]');
            await expect(ligne).toBeVisible();
            await expect(ligne).toHaveText('Lecture impossible');
            // La carte reste dans le lecteur, cachée : « en grand » la rend.
            await expect(carte).toBeAttached();
            await expect(carte).toBeHidden();
            // La capture « après » (notes/captures-cases) ; l'« avant » :
            // 3R-TEL-LECTEUR-DIRECT-F5-mini-apres.png, la carte coupée.
            await page.screenshot({
                path:
                    process.env['CAPTURE_PNG'] ||
                    testInfo.outputPath('mini-chaine-tombee.png'),
            });
            await ligneDansLeMini(page, ligne, 212);

            // Ses boutons : « en grand », ✕ et la poignée ; ni pause ; la
            // ligne reste par-dessus le voile.
            await lesBoutonsDuMini(page, ['mini-expand', 'mini-close']);
            await boutonDuMini(page, 'mini-resize');
            await expect(ligne).toBeVisible();

            await (await boutonDuMini(page, 'mini-expand')).click();
            await toutLEcran(page, DEBOUT);
            await expect(carte).toBeVisible();
            await expect(ligne).toHaveCount(0);

            // Le plus petit mini (160 px, gardé d'une fois sur l'autre) : la
            // même ligne, toujours une seule.
            await page.evaluate(() =>
                localStorage.setItem(
                    'aurora:mini-lecteur',
                    JSON.stringify({ x: 200, y: 600, width: 160 })
                )
            );
            await retour(page).click();
            await expect(mini(page)).toBeVisible();
            await expect(ligne).toBeVisible();
            await ligneDansLeMini(page, ligne, 160);
        });
    });

    test.describe('le PC', () => {
        test.use({ viewport: PC });

        test('rien ne change : la colonne des chaînes et le lecteur, sans ‹ ni cadenas', async ({
            page,
        }) => {
            // La chaîne joue : tombée, sa carte ôterait aussi le cadenas.
            await chainesQuiJouent(page);
            await leDirect(page);
            await jouer(page, 0);
            await expect(
                page.locator('app-live-stream-layout .sidebar')
            ).toBeVisible();
            await expect(lecteur(page)).not.toHaveClass(
                /live-player-phone|player-shell--locked/
            );
            await expect(retour(page)).toHaveCount(0);
            await expect(
                page.getByRole('button', { name: 'Verrouiller l’écran' })
            ).toHaveCount(0);
            await expect(
                page.locator('[data-testid="live-player-lock-layer"]')
            ).toHaveCount(0);
            await expect(mini(page)).toHaveCount(0);
            const b = await boite(lecteur(page));
            expect(b.width).toBeLessThan(PC.width);
        });
    });
});
