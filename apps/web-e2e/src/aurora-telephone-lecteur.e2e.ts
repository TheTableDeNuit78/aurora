import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini, importRetenu } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisodeUpright,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    routeMovieClip,
} from './xtream-series-playback.fixture';

/**
 * Le lecteur des fiches au téléphone (3R-TEL-LECTEUR-2-F5, T-TEL-LECTEUR ;
 * Hugo, 7 déc. 2026 à 21:10, #2184, et la maquette lecteur.html) : tenu
 * debout ou tourné, « Lire » ouvre le lecteur sur tout l'écran, en noir, au-
 * dessus des barres du haut et du bas ; en haut, ‹ (qui le met en mini) et
 * le titre ; l'en-tête du PC n'y est plus. Sur le PC, rien ne change.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-lecteur`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const DEBOUT = { width: 390, height: 844 };
const TOURNE = { width: 844, height: 390 };

const lecteur = (page: Page) =>
    page.locator('app-portal-inline-player section.player-shell');
const retour = (page: Page) =>
    page.locator('[data-testid="inline-player-phone-back"]');

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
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
    await page.waitForURL(/\/vod\/[^/]+\/[^/]+/, { timeout: 15_000 });
    const lire = page.locator('[data-testid="vod-primary-action"]');
    await expect(lire).toBeVisible({ timeout: 20_000 });
    await lire.click();
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
}

/** Le film repris à son début, entre deux parties : il ne dure que 30 s. */
const reprendreAuDebut = (page: Page) =>
    page
        .locator('video')
        .first()
        .evaluate((video: HTMLVideoElement) => {
            video.currentTime = 0;
        });

/**
 * ‹ touché ; la barre du haut se cache 2,5 s après le dernier geste : un
 * toucher sur l'image (loin du bouton lecture) la ramène d'abord.
 */
async function reduire(page: Page): Promise<void> {
    await expect(async () => {
        const classes =
            (await page
                .locator('.player-shell__phone-top')
                .getAttribute('class')) ?? '';
        if (classes.includes('player-shell__phone-top--hidden')) {
            const b = await boite(page.locator('video').first());
            await page.touchscreen.tap(
                b.x + b.width / 2,
                b.y + b.height * 0.15
            );
        }
        await retour(page).click({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/** ✕ du mini le ferme ; caché, un toucher sur le mini le montre d'abord. */
async function fermerLeMini(page: Page): Promise<void> {
    const mini = page.locator('[data-testid="mini-player"]');
    const fermer = page.locator('[data-testid="mini-close"]');
    await expect(mini).toBeVisible();
    if (!(await fermer.isVisible())) {
        await mini.click();
    }
    await fermer.click();
    await expect(lecteur(page)).toHaveCount(0);
}

/**
 * 4.49 : les boutons partis, le film avance de 3 s sans que la page change ni
 * refasse un style ou une mise en page ; avant, la barre cachée la redessinait
 * 4 fois par seconde. Ce qui a bougé est nommé dans l'échec.
 */
async function pageImmobile(page: Page): Promise<void> {
    await expect(page.locator('.player-controls__bar--visible')).toHaveCount(
        0,
        { timeout: 10_000 }
    );
    // Le fondu des boutons (220 ms), fini.
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    document
                        .getAnimations()
                        .filter((a) => a instanceof CSSTransition).length
            )
        )
        .toBe(0);
    const film = page.locator('video').first();
    const temps = () =>
        film.evaluate((video: HTMLVideoElement) => video.currentTime);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const compter = async () => {
        const { metrics } = await cdp.send('Performance.getMetrics');
        const de = (nom: string) =>
            metrics.find((mesure) => mesure.name === nom)?.value ?? NaN;
        return [de('RecalcStyleCount'), de('LayoutCount')];
    };
    const guet = await page.evaluateHandle(() => {
        const vus: string[] = [];
        const observateur = new MutationObserver((changements) => {
            for (const { target, attributeName } of changements) {
                const element =
                    target instanceof Element ? target : target.parentElement;
                vus.push(
                    `${element?.tagName} .${element?.getAttribute('class')} ${attributeName ?? 'contenu'}`
                );
            }
        });
        observateur.observe(document, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
        });
        return { observateur, vus };
    });
    const debut = await temps();
    const [styles, pages] = await compter();
    // eslint-disable-next-line playwright/no-wait-for-timeout -- on compte ce que la page refait pendant ce temps-là
    await page.waitForTimeout(3_000);
    const [stylesApres, pagesApres] = await compter();
    const changes = await guet.evaluate(({ observateur, vus }) => {
        observateur.disconnect();
        return vus;
    });
    expect((await temps()) - debut).toBeGreaterThan(2);
    expect({
        changes,
        styles: stylesApres - styles,
        pages: pagesApres - pages,
    }).toEqual({ changes: [], styles: 0, pages: 0 });
    await cdp.detach();
}

/** Le lecteur couvre tout l'écran, à (0, 0), en noir. */
async function toutLEcran(
    page: Page,
    ecran: { width: number; height: number }
): Promise<void> {
    // Le verrou de la cause (la 5, 8 déc. 2026 à 06:26 et 06:36) : le fondu
    // de la fiche (`shell-fade-in`, gardé par `both`) piégeait le lecteur
    // deux fois — son transform faisait du parent le cadre du
    // `position: fixed` (une bande de 8 px), et son opacité seule gardait un
    // contexte d'empilement où la liste des épisodes passait par-dessus.
    // Aucun parent ne doit avoir ni l'un ni une animation en effet.
    await expect
        .poll(() =>
            page.evaluate(() => {
                const section = document.querySelector(
                    'app-portal-inline-player section.player-shell'
                );
                const pieges: string[] = [];
                for (let e = section?.parentElement; e; e = e.parentElement) {
                    const s = getComputedStyle(e);
                    const valeurs = [
                        s.transform,
                        s.filter,
                        s.backdropFilter,
                        s.contain,
                        s.willChange,
                        s.perspective,
                    ].filter(
                        (v) =>
                            v && v !== 'none' && v !== 'auto' && v !== 'normal'
                    );
                    if (e.getAnimations().length)
                        valeurs.push('animation en effet');
                    if (valeurs.length)
                        pieges.push(`${e.tagName} ${valeurs.join(',')}`);
                }
                return pieges;
            })
        )
        .toEqual([]);
    await expect
        .poll(async () => {
            const b = await boite(lecteur(page));
            return [b.x, b.y, b.width, b.height].map(Math.round).join(' ');
        })
        .toBe(`0 0 ${ecran.width} ${ecran.height}`);
    await expect(lecteur(page)).toHaveCSS('background-color', 'rgb(0, 0, 0)');
}

interface Place {
    x: number;
    y: number;
    w: number;
    h: number;
    droite: number;
    bas: number;
    milieu: number;
    police: string;
}

interface Ligne<T> {
    ligne: T;
    position: T;
    barre: T;
    reste: T;
    finiA: T;
    pouce: T;
}

/**
 * La ligne du temps du lecteur (3R-TEL-LECTEUR-TEMPS-DEBOUT-F5) : ses
 * boîtes par getBoundingClientRect — les commandes s'effacent par leur
 * opacité, leur place reste.
 */
function ligneDuTemps(page: Page): Promise<Ligne<Place | null>> {
    return page.evaluate(() => {
        const racine = document.querySelector(
            'app-portal-inline-player app-player-timeline'
        );
        const lire = (e: Element | null | undefined): Place | null => {
            if (!e) return null;
            const r = e.getBoundingClientRect();
            return {
                x: r.x,
                y: r.y,
                w: r.width,
                h: r.height,
                droite: r.right,
                bas: r.bottom,
                milieu: r.y + r.height / 2,
                police: getComputedStyle(e).fontSize,
            };
        };
        const dedans = (s: string) => lire(racine?.querySelector(s));
        return {
            ligne: lire(racine),
            position: dedans('.player-controls__time--current'),
            barre: dedans('.player-controls__timeline-bar'),
            reste: dedans('[data-test-id="player-controls-remaining-time"]'),
            finiA: dedans('[data-test-id="player-controls-ends-at"]'),
            pouce: dedans('.player-controls__timeline-knob'),
        };
    });
}

/** La ligne du temps prête : la barre, le reste et « fini à » rendus. */
async function tempsPret(page: Page): Promise<Ligne<Place>> {
    await expect
        .poll(
            async () => {
                const l = await ligneDuTemps(page);
                return !!(
                    l.ligne &&
                    l.position &&
                    l.barre &&
                    l.reste &&
                    l.finiA
                );
            },
            { timeout: 15_000 }
        )
        .toBe(true);
    return (await ligneDuTemps(page)) as Ligne<Place>;
}

/** Debout (lecteur.html:252-253) : la barre seule en haut, le temps dessous. */
async function tempsDebout(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const l = await tempsPret(page);
            return Math.round(l.barre.h * 2) / 2;
        })
        .toBe(44);
    const l = await tempsPret(page);
    // La barre seule sur sa ligne, toute la largeur.
    expect(Math.abs(l.barre.x - l.ligne.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(l.barre.w - l.ligne.w)).toBeLessThanOrEqual(1);
    // Dessous : la position à gauche, le reste puis « fini à » à droite.
    for (const t of [l.position, l.reste, l.finiA]) {
        expect(t.y).toBeGreaterThanOrEqual(l.barre.bas - 1);
    }
    expect(l.finiA.w).toBeGreaterThan(0);
    expect(Math.abs(l.position.x - l.ligne.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(l.finiA.droite - l.ligne.droite)).toBeLessThanOrEqual(1);
    expect(Math.abs(l.finiA.x - l.reste.droite - 10)).toBeLessThanOrEqual(1);
    expect(Math.abs(l.reste.milieu - l.finiA.milieu)).toBeLessThanOrEqual(2);
    expect(Math.abs(l.position.milieu - l.finiA.milieu)).toBeLessThanOrEqual(2);
    expect(l.position.police).toBe('13px');
    expect(l.reste.police).toBe('12px');
    expect(l.finiA.police).toBe('12px');
    expect([Math.round(l.pouce.w), Math.round(l.pouce.h)]).toEqual([14, 14]);
}

/** Tourné (lecteur.html:232) : la rangée du PC, la barre de 44 px. */
async function tempsTourne(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const l = await tempsPret(page);
            return [
                Math.round(l.barre.h * 2) / 2,
                l.position.droite <= l.barre.x,
                l.barre.droite <= l.reste.x,
                l.reste.droite <= l.finiA.x,
            ];
        })
        .toEqual([44, true, true, true]);
    const l = await tempsPret(page);
    expect(l.finiA.w).toBeGreaterThan(0);
    for (const t of [l.position, l.reste, l.finiA]) {
        expect(Math.abs(t.milieu - l.barre.milieu)).toBeLessThanOrEqual(2);
    }
}

/** Le film ou l'épisode ne se lit pas : des octets qui ne sont pas une vidéo. */
async function fluxIllisible(
    page: Page,
    type: 'movie' | 'series'
): Promise<void> {
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith(`/${type}/`),
        (route) =>
            route.fulfill({
                status: 200,
                contentType: 'video/mp4',
                body: 'pas une vidéo',
            })
    );
}

/**
 * 3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5 : l'écran d'erreur commence sous la
 * barre du haut (‹, le titre, le coin) et va jusqu'en bas ; rien de la barre
 * ne le couvre ; son bandeau est entier, jamais coupé par « … ».
 */
async function erreurSousLaBarre(
    page: Page,
    ecran: { width: number; height: number }
): Promise<void> {
    const mesure = () =>
        page.evaluate(() => {
            const boite = (selecteur: string) =>
                document.querySelector(selecteur)?.getBoundingClientRect() ??
                null;
            const barre = boite('.player-shell__phone-top');
            const carte = boite('[data-test-id="playback-diagnostic-banner"]');
            return barre && carte
                ? {
                      barreBas: Math.round(barre.bottom),
                      carte: [carte.x, carte.y, carte.width, carte.bottom].map(
                          Math.round
                      ),
                  }
                : null;
        });
    // La barre en haut, l'écran d'erreur dessous, jusqu'en bas.
    await expect
        .poll(async () => {
            const m = await mesure();
            return m && m.carte[1] >= m.barreBas && m.barreBas > 0;
        })
        .toBe(true);
    const m = await mesure();
    expect(m?.carte).toEqual([0, m?.barreBas, ecran.width, ecran.height]);
    await expect(page.locator('.player-shell__phone-top')).toHaveCSS(
        'opacity',
        '1'
    );

    // Chaque morceau est à sa place : sous le doigt, c'est lui.
    const dessus = (selecteur: string) =>
        page.evaluate((s) => {
            const e = document.querySelector(s);
            if (!e) return `${s} absent`;
            const r = e.getBoundingClientRect();
            const d = document.elementFromPoint(
                r.x + r.width / 2,
                r.y + r.height / 2
            );
            if (d && e.contains(d)) return 'oui';
            // Ce qui le couvre, et où : le nom seul dit d'où ça vient.
            const nom = d
                ? [d.tagName.toLowerCase(), ...d.classList].join('.')
                : 'rien';
            const lieu = [r.x, r.y, r.width, r.height].map(Math.round);
            return `${s} (${lieu.join(' ')}) couvert par ${nom}`;
        }, selecteur);
    for (const selecteur of [
        '[data-testid="inline-player-phone-back"]',
        '.web-player-diagnostic__badge',
        '.web-player-diagnostic__headline',
    ]) {
        expect(await dessus(selecteur)).toBe('oui');
    }
    // Le titre laisse passer les touchers (pointer-events: none) : il se
    // juge à sa boîte, finie au-dessus de l'écran d'erreur.
    const titre = await boite(
        page.locator('.player-shell__phone-title-primary')
    );
    const carte = await boite(page.getByTestId('playback-diagnostic-banner'));
    expect(titre.y + titre.height).toBeLessThanOrEqual(carte.y + 0.01);

    // Le bandeau entier : il passe à la ligne au téléphone (sous 520 px,
    // IPTVnator le remettait sur une ligne, coupée par « … »), rien ne
    // dépasse — quelle que soit la longueur de son texte.
    const bandeau = await page
        .locator('.web-player-diagnostic__badge span')
        .evaluate((span) => ({
            blanc: getComputedStyle(span).whiteSpace,
            coupe: span.scrollWidth > span.clientWidth + 1,
        }));
    expect(bandeau).toEqual({ blanc: 'normal', coupe: false });
}

/** Ce qui est sous un point de l'écran est-il dans le lecteur ? */
function dansLeLecteur(page: Page, x: number, y: number): Promise<boolean> {
    return page.evaluate(
        ([px, py]) => {
            const section = document.querySelector(
                'app-portal-inline-player section.player-shell'
            );
            const dessus = document.elementFromPoint(px, py);
            return !!section && !!dessus && section.contains(dessus);
        },
        [x, y]
    );
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await routeMovieClip(page);
    await ficheEnMp4(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone le lecteur des fiches au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('un film, debout, tourné, en mini et rouvert : tout l’écran en noir, ‹, le titre, le temps et les pastilles à leur place ; illisible, la barre du haut au-dessus de l’écran d’erreur', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await lireUnFilm(page);
        await expect(lecteur(page)).toHaveClass(/player-shell--phone/);
        await toutLEcran(page, DEBOUT);

        // Les barres du haut et du bas sont sous le lecteur.
        expect(await dansLeLecteur(page, 195, 20)).toBe(true);
        expect(await dansLeLecteur(page, 195, 830)).toBe(true);

        // Ni l'en-tête du PC ni son « Fermer le lecteur » ; ‹ à 14 px du bord,
        // 8 px du haut, rond de 44 px, qui dit ce qu'il fait.
        await expect(page.locator('.player-shell__header')).toHaveCount(0);
        const rond = await boite(retour(page));
        expect(Math.round(rond.x)).toBe(14);
        expect(Math.round(rond.y)).toBe(8);
        expect(Math.round(rond.width)).toBe(44);
        expect(Math.round(rond.height)).toBe(44);
        // Un rond : 50 % d'un bouton de 44 px (portal-inline-player-phone.scss).
        await expect(retour(page)).toHaveCSS('border-radius', '50%');
        // T-TEL-MINI-LECTEUR : le ‹ rapetisse (le mini), il ne ferme plus.
        await expect(retour(page)).toHaveAttribute(
            'aria-label',
            'Réduire le lecteur'
        );

        // Le titre du film sous la ligne du ‹.
        const titre = page.locator('.player-shell__phone-title-primary');
        await expect(titre).not.toBeEmpty();
        expect((await boite(titre)).y).toBeGreaterThanOrEqual(52);

        // Les boutons des commandes à 44 px, la lecture à 64 px. Les commandes
        // sont attendues d'abord : sinon la liste se lit vide sous la charge.
        const lecture = page.locator('.player-controls__play').first();
        await expect(lecture).toBeVisible();
        const tailles = await page
            .locator('.player-controls__bar button[mat-icon-button]')
            .evaluateAll((boutons) =>
                boutons.map((b) => {
                    const s = getComputedStyle(b);
                    return `${s.width} × ${s.height}`;
                })
            );
        expect(tailles.length).toBeGreaterThan(0);
        expect(new Set(tailles)).toEqual(new Set(['44px × 44px']));
        await expect(lecture).toHaveCSS('width', '64px');
        await expect(lecture).toHaveCSS('height', '64px');

        // Rien ne déborde sur le côté.
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(DEBOUT.width);

        // Tourné : tout l'écran, ‹ à 20 px et 16 px ; debout → tourné →
        // debout sans fermer.
        await page.setViewportSize(TOURNE);
        await toutLEcran(page, TOURNE);
        // 3R-TEL-VERTICAL-F5 : un film se regarde couché, le voile
        // « Tourne ton téléphone » n'est pas pour lui.
        await expect(page.locator('app-phone-turn-back')).toBeHidden();
        expect(await dansLeLecteur(page, 422, 10)).toBe(true);
        await expect
            .poll(async () => {
                const b = await boite(retour(page));
                return [b.x, b.y, b.width].map(Math.round).join(' ');
            })
            .toBe('20 16 44');
        // Le titre sur la ligne du ‹, à sa droite.
        const titreTourne = await boite(
            page.locator('.player-shell__phone-title-primary')
        );
        expect(titreTourne.x).toBeGreaterThan(64);
        expect(titreTourne.y).toBeLessThan(16 + 44);

        await page.setViewportSize(DEBOUT);
        await toutLEcran(page, DEBOUT);
        await expect
            .poll(async () => {
                const b = await boite(retour(page));
                return [b.x, b.y].map(Math.round).join(' ');
            })
            .toBe('14 8');

        // 3R-TEL-LECTEUR-TEMPS-DEBOUT-F5 (Hugo, 8 déc. 2026 à 01:42, #314 ; la
        // maquette lecteur.html) : la bande du doigt à 44 px ; debout, la barre
        // seule en haut, et dessous la position, le reste et « fini à » ;
        // tourné, la rangée du PC — chaque fois, sans fermer le lecteur.
        await reprendreAuDebut(page);
        await tempsDebout(page);
        await page.setViewportSize(TOURNE);
        await tempsTourne(page);
        await page.setViewportSize(DEBOUT);
        await tempsDebout(page);
        // Un petit téléphone tourné prend les deux requêtes : la rangée du PC.
        await page.setViewportSize({ width: 667, height: 375 });
        await tempsTourne(page);
        // Le lecteur n'a jamais été fermé en route.
        await expect(lecteur(page)).toBeVisible();

        await page.setViewportSize(DEBOUT);
        await reprendreAuDebut(page);
        await pageImmobile(page);

        // T-TEL-MINI-LECTEUR : le ‹ laisse le film jouer, en petit.
        // 3R-TEL-VERTICAL-F5 (Hugo, 8 déc. 2026 à 13:04 : « verrouiller qu'il
        // soit en vertical, pas d'horizontal, sauf pour le lecteur ») : en mini,
        // la fiche est l'app — tourné, le voile demande de redresser le
        // téléphone, le film reste dessous ; debout, le mini revient tel quel.
        await page.setViewportSize(DEBOUT);
        await reprendreAuDebut(page);
        await reduire(page);
        const mini = page.locator('[data-testid="mini-player"]');
        await expect(mini).toBeVisible();
        const voile = page.locator('app-phone-turn-back');
        await expect(voile).toBeHidden();

        await page.setViewportSize(TOURNE);
        await expect(voile).toBeVisible();
        await expect(voile).toContainText('Tourne ton téléphone');
        // Le lecteur n'est pas fermé : il attend sous le voile.
        await expect(lecteur(page)).toHaveCount(1);

        await page.setViewportSize(DEBOUT);
        await expect(voile).toBeHidden();
        await expect(mini).toBeVisible();

        // ✕ du mini le ferme ; « Lire » le rouvre en plein écran.
        await fermerLeMini(page);
        const lire = page.locator('[data-testid="vod-primary-action"]');
        await expect(lire).toBeVisible();
        await lire.click();
        await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
        await toutLEcran(page, DEBOUT);

        // 3R-TEL-LECTEUR-PASTILLES-PAYSAGE-F5 (la maquette lecteur.html, état
        // « Paysage », validée le 8 déc. 2026) : tourné, la rangée du PC avec
        // ses pastilles sous-titres et vitesse, sans rien qui déborde de
        // l'écran ; debout, elles repartent dans ⚙ ; un toucher sur la vitesse
        // ouvre son réglage, dans la feuille du bas du téléphone.
        await reprendreAuDebut(page);
        await page.setViewportSize(TOURNE);
        await toutLEcran(page, TOURNE);

        const sousTitres = page.getByTestId('player-controls-subtitle-chip');
        const vitesse = page.getByTestId('player-controls-speed-chip');
        await expect(sousTitres).toBeVisible();
        await expect(vitesse).toBeVisible();
        const rangee = page.locator('.player-controls__row');
        // Nothing drawn passes the row's edges. Not `scrollWidth`: the
        // invisible 48 px touch zone of Material's icon buttons
        // (`.mat-mdc-button-touch-target`) passes a 44 px button's edge by
        // 2 px on each side, and the row's ends are buttons (la 5, 8 déc.
        // 2026 à 11:00 : 782 contre 780, from those zones alone).
        const horsDeLaRangee = await rangee.evaluate((el) => {
            const bord = el.getBoundingClientRect();
            return Array.from(el.querySelectorAll('*'))
                .filter(
                    (n) => !n.classList.contains('mat-mdc-button-touch-target')
                )
                .map((n) => n.getBoundingClientRect())
                .filter(
                    (b) =>
                        b.width > 0 &&
                        (b.right > bord.right + 1 || b.left < bord.left - 1)
                ).length;
        });
        expect(horsDeLaRangee).toBe(0);
        for (const bouton of await rangee.locator('button:visible').all()) {
            const boite = await bouton.boundingBox();
            expect(boite).not.toBeNull();
            expect((boite?.x ?? 0) + (boite?.width ?? 0)).toBeLessThanOrEqual(
                844
            );
        }
        // 3R-TEL-LIRE-AU-MILIEU-COUCHE-F4 (Hugo, 22 déc. 2026 à 11:16 :
        // C627 B) : l'icône seule, à 44 px comme ses voisines ; le mot reste
        // le nom du bouton ; Lire est au milieu de l'écran pour un film. ⚙
        // sans ses points, les pastilles disent l'état.
        for (const pastille of [sousTitres, vitesse]) {
            await expect(pastille).toHaveCSS('width', '44px');
            await expect(pastille).toHaveCSS('height', '44px');
            await expect(
                pastille.locator('.player-controls__chip-label')
            ).toBeHidden();
        }
        await expect(vitesse).toHaveAccessibleName(/1×/);
        const auMilieu = await boite(
            page.locator('.player-controls__play').first()
        );
        expect(
            Math.abs(auMilieu.x + auMilieu.width / 2 - TOURNE.width / 2)
        ).toBeLessThanOrEqual(1);
        await expect(
            page.getByTestId('player-controls-settings-dots')
        ).toHaveCount(0);

        // 3R-TEL-BOUTON-SON-LECTEUR-F1 (Hugo, 22 déc. 2026 à 09:28 : « je veux
        // qu'on l'enlève, mais en gros qu'on le cache, quoi ») : pas de bouton
        // du son au téléphone, et le film à plein volume.
        await expect(page.locator('.player-controls__volume')).toHaveCount(0);
        const film = lecteur(page).locator('video');
        await expect
            .poll(() =>
                film.evaluate((v: HTMLVideoElement) => [v.volume, v.muted])
            )
            .toEqual([1, false]);
        // 3R-FORMAT-IMAGE-LECTEUR-F1 (à 09:27 : « mettre un bouton directement
        // sur le lecteur, quand j'appuie ça change le format ») : le film 16:9
        // sur l'écran plus large du téléphone, un toucher le remplit.
        const format = page.getByTestId('player-controls-picture-format');
        await page.mouse.move(TOURNE.width / 2, TOURNE.height / 2);
        await expect(format).toBeVisible();
        await page.screenshot({
            path: test.info().outputPath('format-entiere.png'),
        });
        await format.tap();
        await expect(film).toHaveAttribute('data-picture-format', 'cover');
        await expect(film).toHaveCSS('object-fit', 'cover');
        await page.screenshot({
            path: test.info().outputPath('format-remplie.png'),
        });

        // Debout, sans fermer : repliées dans ⚙ ; tourné, revenues.
        // 3R-TEL-FORMAT-COUCHE-SEULEMENT-F1 (Hugo, 22 déc. 2026 à 23:53 :
        // « cache le bouton en vertical et horizontal le fair apparaitre ») :
        // debout, ni bouton du format ni image agrandie ; tourné, les deux.
        await page.setViewportSize(DEBOUT);
        await expect(sousTitres).toHaveCount(0);
        await expect(vitesse).toHaveCount(0);
        await expect(lecteur(page)).toBeVisible();
        await page.mouse.move(DEBOUT.width / 2, DEBOUT.height / 2);
        await page.screenshot({
            path: test.info().outputPath('format-debout.png'),
        });
        await expect(format).toHaveCount(0);
        await expect(film).toHaveCSS('object-fit', 'contain');
        await page.setViewportSize(TOURNE);
        await expect(sousTitres).toBeVisible();
        await expect(vitesse).toBeVisible();
        await expect(format).toBeVisible();
        await expect(film).toHaveCSS('object-fit', 'cover');

        // Un toucher sur la vitesse : son réglage, dans la feuille du bas (le
        // panneau à côté de la vidéo reste au PC large). La souris montre
        // d'abord les commandes, qui s'effacent pendant la lecture.
        await page.mouse.move(TOURNE.width / 2, TOURNE.height / 2);
        await vitesse.tap();
        const reglages = page.getByTestId('player-controls-settings-panel');
        await expect(reglages).toBeVisible();
        await expect(reglages).toHaveClass(/player-controls__settings--sheet/);
        await expect(page.getByTestId('player-settings-speed')).toHaveClass(
            /player-settings__group--focused/
        );
        // Le réglage ouvert, les pastilles se cachent, comme au PC.
        await expect(sousTitres).toHaveCount(0);
        await expect(lecteur(page)).toBeVisible();

        // 3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5 (la capture de Hugo, 10 déc. 2026
        // à 02:00, Prison Break S01E11) : ‹, le titre, « Sur la télé » et la
        // copie passaient sur le bandeau et le titre de l'écran d'erreur, et le
        // bandeau était coupé (« …PAS PRIS EN C… »). La page rechargée, debout,
        // et le film qui ne se lit plus.
        await page.setViewportSize(DEBOUT);
        await fluxIllisible(page, 'movie');
        await page.reload();
        await expect(lire).toBeVisible({ timeout: 20_000 });
        // Le compte relu : son écran de chargement couvrirait « Lire ».
        await importFini(page);
        await lire.click();
        await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
        await expect(
            page.getByTestId('playback-diagnostic-banner')
        ).toBeVisible({ timeout: 20_000 });
        await toutLEcran(page, DEBOUT);
        await erreurSousLaBarre(page, DEBOUT);
        await page.setViewportSize(TOURNE);
        await toutLEcran(page, TOURNE);
        await erreurSousLaBarre(page, TOURNE);
        await page.setViewportSize(DEBOUT);
        await erreurSousLaBarre(page, DEBOUT);

        // 4.50 : dans l'app du téléphone, ni navigateur ni adresse à copier
        // (elle porte le mot de passe) : la vidéo part à un autre lecteur.
        await page.addInitScript(() => {
            const dits: unknown[][] = [];
            const tell = (...dit: unknown[]) => void dits.push(dit);
            Object.assign(window, { AuroraPhone: { tell }, dits });
        });
        await page.reload();
        await expect(lire).toBeVisible({ timeout: 20_000 });
        await lire.click();
        const erreur = page.getByTestId('playback-diagnostic-banner');
        await expect(erreur).toBeVisible({ timeout: 20_000 });
        await erreurSousLaBarre(page, DEBOUT);
        await pictureForCase(page, 'tel-lecteur-refus');
        await expect(erreur).toContainText('Ton téléphone n’a pas pu l’ouvrir');
        await expect(erreur).not.toContainText(/navigateur|CORS|URL/);
        await expect(page.getByTestId('playback-copy-url')).toHaveCount(0);
        await page.getByTestId('playback-other-player').tap();
        const dits = await page.evaluate(
            () => (window as unknown as { dits: unknown[][] }).dits
        );
        const partis = dits.filter(([ordre]) => ordre === 'openExternal');
        expect(partis).toEqual([
            [
                'openExternal',
                expect.stringContaining('/movie/'),
                expect.any(String),
                expect.any(Number),
                expect.any(String),
            ],
        ]);

        // C745 B (Hugo, 29 déc. 2026 à 19:31) : VLC fermé, Aurora reprend sa
        // place. L'app la dit à la page qui l'écoute ; notre lecteur fermé (le
        // ‹ le met en mini, ✕ le ferme), la fiche la montre : 50 min vues sur
        // 2 h.
        // Et « Compte plein » sait que c'était lui : l'arrêt est gardé, à son
        // heure à lui (DEFAUT-TELEPHONE-COMPTE-PLEIN-APRES-VLC-F5).
        expect(dits.map(([ordre]) => ordre)).toContain('hearsOtherPlayer');
        const ferme = Date.now() - 1234;
        await page.evaluate(
            ([film, at]) =>
                window.dispatchEvent(
                    new CustomEvent('aurora:app', {
                        detail: {
                            order: 'otherPlayerClosed',
                            args: [film, 3000, 7200, at, at],
                        },
                    })
                ),
            [partis[0][4], ferme] as const
        );
        await expect
            .poll(() =>
                page.evaluate(() =>
                    localStorage.getItem('aurora-stopped-streams')
                )
            )
            .toContain(JSON.stringify({ url: partis[0][1], at: ferme }));
        await retour(page).tap();
        await fermerLeMini(page);
        await expect(lire).toContainText('il reste 1 h 10 min');
    });

    // La 5, 8 déc. 2026 à 06:36 : la liste des épisodes de la fiche passait
    // par-dessus le lecteur et prenait ses touchers (le fondu de la fiche
    // gardait un contexte d'empilement autour du lecteur).
    // 3R-TEL-VERTICAL-F5 : l'épisode se trouve debout (couché, l'app demande
    // de redresser le téléphone) ; seul le film qui joue se couche.
    test('un épisode, tourné puis debout : la liste des épisodes reste sous le lecteur ; le compte relu ne le couvre pas de son écran de chargement ; illisible (le titre sur deux lignes) : la barre au-dessus de l’écran d’erreur', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        const tourneLarge = { width: 915, height: 412 };
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await playFirstSeriesEpisodeUpright(page);
        await expect(lecteur(page)).toHaveClass(/player-shell--phone/, {
            timeout: 15_000,
        });
        await page.setViewportSize(tourneLarge);
        await expect(page.locator('.shell__episodes')).not.toBeEmpty();
        await toutLEcran(page, tourneLarge);
        for (const [x, y] of [
            [457, 206],
            [100, 300],
            [457, 400],
            [900, 380],
        ]) {
            expect(await dansLeLecteur(page, x, y)).toBe(true);
        }

        await page.setViewportSize(DEBOUT);
        await toutLEcran(page, DEBOUT);
        for (const [x, y] of [
            [195, 422],
            [195, 700],
            [50, 830],
        ]) {
            expect(await dansLeLecteur(page, x, y)).toBe(true);
        }

        // DEFAUT-TEL-CHARGEMENT-SUR-LECTEUR (24 déc. 2026 à 07:03) : la page
        // rechargée relit le compte ; un épisode lancé aussitôt, l'écran de
        // chargement s'ouvrait par-dessus le lecteur (3 tours sur 10, son logo
        // devant Retour). Ici le compte ne répond qu'une fois l'épisode ouvert.
        const compte = await importRetenu(page);
        await page.reload();
        const premier = page.locator('.episode-item').first();
        await expect(premier).toBeVisible({ timeout: 20_000 });
        await premier.click();
        await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
        await compte.lacher();
        await page.screenshot({
            path: test.info().outputPath('compte-relu-sous-le-lecteur.png'),
        });
        await importFini(page);
        expect(await compte.vus()).toBe(0);
        await toutLEcran(page, DEBOUT);

        // La page rechargée, et l'épisode qui ne se lit plus. En anglais
        // (l'ajout du compte lit ses mots anglais) : le bandeau en deux lignes,
        // c'est l'essai du film, en français.
        await fluxIllisible(page, 'series');
        await page.reload();
        await expect(premier).toBeVisible({ timeout: 20_000 });
        await premier.click();
        await expect(
            page.getByTestId('playback-diagnostic-banner')
        ).toBeVisible({ timeout: 20_000 });
        await page.setViewportSize(tourneLarge);
        await toutLEcran(page, tourneLarge);
        await expect(
            page.locator('.player-shell__phone-title-secondary')
        ).not.toBeEmpty();
        await erreurSousLaBarre(page, tourneLarge);
        await page.setViewportSize(DEBOUT);
        await toutLEcran(page, DEBOUT);
        await erreurSousLaBarre(page, DEBOUT);
        // Le titre de l'épisode, sa 2e ligne, au-dessus de l'écran d'erreur.
        const episode = await boite(
            page.locator('.player-shell__phone-title-secondary')
        );
        const carte = await boite(
            page.getByTestId('playback-diagnostic-banner')
        );
        expect(episode.y + episode.height).toBeLessThanOrEqual(carte.y + 0.01);
    });
});

test.describe('@telephone le lecteur des fiches sur le PC', () => {
    // 3R-TEL-LECTEUR-PASTILLES-PAYSAGE-F5 : le PC garde sa règle — les
    // pastilles dans un lecteur d'au moins 960 px, sinon repliées dans ⚙.
    // Le seuil suit la largeur du lecteur, pas celle de la fenêtre : dans la
    // fiche, sa scène est bornée en hauteur (min(70vh, 720 px) en 16/9,
    // portal-inline-player.component.scss), d'où 1920 × 1080 en grand.
    test('le PC garde ses pastilles à 960 px : repliées dans ⚙ en petit, montrées en grand ; son en-tête et sa place dans la fiche', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 900, height: 600 });
        await lireUnFilm(page);
        await expect(lecteur(page)).not.toHaveClass(/player-shell--phone/);
        const sousTitres = page.getByTestId('player-controls-subtitle-chip');
        await expect(
            page.getByTestId('player-controls-settings-button')
        ).toBeVisible({ timeout: 15_000 });
        await expect(sousTitres).toHaveCount(0);

        await page.setViewportSize({ width: 1920, height: 1080 });
        await expect(sousTitres).toBeVisible();
        await expect(
            page.getByTestId('player-controls-speed-chip')
        ).toBeVisible();

        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(lecteur(page)).not.toHaveClass(/player-shell--phone/);
        await expect(retour(page)).toHaveCount(0);
        await expect(page.locator('.player-shell__header')).toBeVisible();
        const b = await boite(lecteur(page));
        expect(Math.round(b.width)).toBeLessThan(1280);
        // Sa ligne du temps aussi : la barre de 18 px à la souris (le petit
        // lecteur du PC peut laisser « fini à » de côté : pas attendu ici).
        await expect
            .poll(
                async () => {
                    const l = await ligneDuTemps(page);
                    return l.barre ? Math.round(l.barre.h) : null;
                },
                { timeout: 15_000 }
            )
            .toBe(18);
    });
});
