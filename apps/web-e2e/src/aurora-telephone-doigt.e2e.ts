import type { APIRequestContext, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { chainesQuiJouent } from './live-channels-playing.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { sansNom, tropPetits } from './touch-target.fixture';
import { showM3uPlaylists } from './workspace-bar.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
} from './xtream-series-playback.fixture';

/**
 * Chaque bouton se touche sur 48 points (l'app mobile, 3.31) : la mesure de
 * Google, environ 9 mm, plus petite que le bout d'un doigt. Un bouton dessiné
 * plus petit garde son dessin : une zone que rien ne montre l'entoure. La
 * mesure est celle du doigt : depuis le centre du bouton, point par point,
 * jusqu'à ce que l'appui aille ailleurs. Un côté plus court ne se pardonne
 * que devant un autre bouton, ou au bord de l'écran. L'étoile d'une tuile n'est
 * pas un bouton pour la page (la carte l'est) : elle se mesure aussi. Un essai
 * dit d'un coup tous ses écrans, et celui qui ne s'est pas ouvert.
 *
 * Et chaque écran tient avec les gros caractères du téléphone (3.36) : l'app les
 * suit jusqu'à 130 % (`TextSize.java`). La page grossit ici par
 * `text-size-adjust`, le même calcul dans Chromium (`font_builder.cc`,
 * `style_builder_converter.cc`) : le texte et ses lignes, jamais les cadres.
 * Ne compte que ce que cette taille abîme : un mot coupé, deux textes l'un sur
 * l'autre, un bouton hors de l'écran, un bouton qui finit par « … », un rond de
 * la fiche plus bas que ses voisins.
 *
 * Et chaque bouton, lien ou champ dit son nom au lecteur d'écran d'Android, qui
 * lit une page d'app par ces mêmes noms (6.9, `sansNom`).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-doigt`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
/** Un compte dont une chaîne a deux versions : le bouton « FHD » (idée 44). */
const VERSIONS = { username: 'versions', password: 'versions' };
const DEBOUT = { width: 390, height: 844 };
const GROS = 130;
const CHARGE = { timeout: 20_000 };

/**
 * La vidéo en pause : en lecture, ses commandes se cachent 2,5 s après le
 * dernier geste, et la mesure les sauterait. La pause attend que l'image joue :
 * une chaîne montre son nom avant elle, et arrêtée trop tôt, elle repartait.
 * Des commandes déjà cachées reviennent d'un appui en haut de l'image. Elle
 * reprend à la fin, si les commandes sont encore là : le mini-lecteur part
 * d'un film qui joue.
 */
const enPause = (page: Page) => {
    const commandes = page.locator('.player-controls__bar--visible');
    return {
        avant: async () => {
            const video = page.locator('video').first();
            await expect
                .poll(
                    () =>
                        video.evaluate(
                            (v: HTMLVideoElement) =>
                                v.ended || (!v.paused && v.currentTime > 0)
                        ),
                    CHARGE
                )
                .toBe(true);
            await video.evaluate((v: HTMLVideoElement) => v.pause());
            await expect(async () => {
                if (!(await commandes.isVisible())) {
                    const cadre = await video.boundingBox();
                    if (cadre)
                        await page.touchscreen.tap(
                            cadre.x + cadre.width / 2,
                            cadre.y + cadre.height * 0.15
                        );
                }
                await expect(commandes).toBeVisible({ timeout: 1_000 });
            }).toPass(CHARGE);
        },
        apres: async () => {
            await expect(commandes, 'les commandes mesurées').toBeVisible({
                timeout: 1_000,
            });
            await page
                .locator('video')
                .first()
                .evaluate((v: HTMLVideoElement) => void v.play());
        },
    };
};

/** Ce qui ne tient pas dans la page ouverte, telle qu'elle est. */
async function abime(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        type Zone = { g: number; d: number; h: number; b: number };
        const BOUTON =
            'button, a[href], select, [role="button"], [role="tab"], ' +
            '[role="radio"], [role="switch"], [role="menuitem"]';
        // Dans une carte, ou le nom d'une émission en haut du lecteur (4.58) :
        // un titre, même quand il se touche.
        const CARTE =
            'mat-card, app-content-card, li, .poster, .live-player-phone__programme';
        const nom = (e: Element) =>
            [e, e.parentElement]
                .map(
                    (x) =>
                        `${x?.tagName.toLowerCase()}.${[...(x?.classList ?? [])]
                            .filter((c) => !/^(ng|cdk|mat-mdc)-/.test(c))
                            .slice(0, 2)
                            .join('.')}`
                )
                .join(' dans ');
        // Ni ce qui est hors d'atteinte : la page « Catégories » du Direct,
        // fermée, attend toute dessinée hors de l'écran.
        const visible = (e: Element) =>
            !e.closest('[inert]') &&
            e.checkVisibility({
                opacityProperty: true,
                visibilityProperty: true,
            });
        /** Ce qui reste d'une zone sous les cadres qui coupent, et ce qui en est coupé. */
        const tenir = (e: Element, zone: Zone) => {
            const vue = { ...zone };
            let [suitX, suitY] = [true, true];
            let coupe = '';
            let calque: Element | null = null;
            for (let a: Element | null = e; a; a = a.parentElement) {
                const s = getComputedStyle(a);
                const r = a.getBoundingClientRect();
                const [x, y] = [s.overflowX, s.overflowY];
                if (x !== 'visible') {
                    if (/auto|scroll/.test(x)) suitX = false;
                    else if (
                        suitX &&
                        (zone.d > r.right + 1 || zone.g < r.left - 1)
                    )
                        coupe ||= `coupé de côté par ${nom(a)}`;
                    vue.g = Math.max(vue.g, r.left);
                    vue.d = Math.min(vue.d, r.right);
                }
                if (y !== 'visible') {
                    if (/auto|scroll/.test(y)) suitY = false;
                    else if (
                        suitY &&
                        (zone.b > r.bottom + 1 || zone.h < r.top - 1)
                    )
                        coupe ||= `coupé en hauteur par ${nom(a)}`;
                    vue.h = Math.max(vue.h, r.top);
                    vue.b = Math.min(vue.b, r.bottom);
                }
                if (/fixed|sticky/.test(s.position)) {
                    calque = a;
                    if (s.position === 'fixed') break;
                }
            }
            if (suitX && (zone.d > innerWidth + 1 || zone.g < -1))
                coupe ||= 'hors de l’écran, de côté';
            if (suitY && (zone.b > innerHeight + 1 || zone.h < -1))
                coupe ||= 'hors de l’écran, en hauteur';
            return { vue, coupe, calque };
        };
        const dit = new Set<string>();
        const textes: Array<{
            e: Element;
            texte: string;
            vue: Zone;
            calque: Element | null;
        }> = [];
        const marche = document.createTreeWalker(
            document.body,
            NodeFilter.SHOW_TEXT
        );
        for (let n = marche.nextNode(); n; n = marche.nextNode()) {
            const texte = (n.textContent ?? '').trim().replace(/\s+/g, ' ');
            const e = n.parentElement;
            if (!texte || !e || /^(SCRIPT|STYLE)$/.test(e.tagName)) continue;
            if (!visible(e)) continue;
            const portee = document.createRange();
            portee.selectNodeContents(n);
            const r = portee.getBoundingClientRect();
            const cadre = e.getBoundingClientRect();
            // Un texte pour les lecteurs d'écran tient dans un point.
            if (!r.width || cadre.width <= 1 || cadre.height <= 1) continue;
            const s = getComputedStyle(e);
            const lettre = parseFloat(s.fontSize);
            const quoi = `« ${texte.slice(0, 40)} », ${nom(e)}`;
            const bouton = e.closest(BOUTON);
            const finit =
                s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none';
            if (finit) {
                // Un titre qui finit par « … » est voulu ; un bouton, non.
                if (
                    bouton &&
                    !bouton.closest(CARTE) &&
                    (e.scrollWidth > e.clientWidth + 1 ||
                        e.scrollHeight > e.clientHeight + 2)
                )
                    dit.add(`${quoi} : un bouton qui finit par « … »`);
            }
            // L'encre, sans le blanc du dessus et du dessous des lettres.
            const zone = {
                g: finit ? Math.max(r.left, cadre.left) : r.left,
                d: finit ? Math.min(r.right, cadre.right) : r.right,
                h: r.top + lettre * 0.25,
                b:
                    (finit ? Math.min(r.bottom, cadre.bottom) : r.bottom) -
                    lettre * 0.1,
            };
            const { vue, coupe, calque } = tenir(e, zone);
            if (coupe) dit.add(`${quoi} : ${coupe}`);
            // Ligne par ligne : le bloc d'un texte qui passe à la ligne couvre
            // aussi ce qui le précède et ce qui le suit.
            for (const ligne of portee.getClientRects()) {
                const bout = {
                    g: Math.max(vue.g, ligne.left),
                    d: Math.min(vue.d, ligne.right),
                    h: Math.max(vue.h, ligne.top + lettre * 0.25),
                    b: Math.min(vue.b, ligne.bottom - lettre * 0.1),
                };
                if (bout.d - bout.g > 1 && bout.b - bout.h > 1)
                    textes.push({ e, texte: quoi, vue: bout, calque });
            }
        }
        textes.forEach((un, rang) => {
            for (const deux of textes.slice(rang + 1)) {
                if (un.calque !== deux.calque || un.e === deux.e) continue;
                const large =
                    Math.min(un.vue.d, deux.vue.d) -
                    Math.max(un.vue.g, deux.vue.g);
                const haut =
                    Math.min(un.vue.b, deux.vue.b) -
                    Math.max(un.vue.h, deux.vue.h);
                if (large > 2 && haut > 2)
                    dit.add(`${un.texte} : sur ${deux.texte}`);
            }
        });
        for (const e of document.querySelectorAll(BOUTON)) {
            const r = e.getBoundingClientRect();
            if (!r.width || !r.height || !visible(e)) continue;
            const { coupe } = tenir(e.parentElement ?? e, {
                g: r.left,
                d: r.right,
                h: r.top,
                b: r.bottom,
            });
            if (coupe)
                dit.add(
                    `le bouton ${e.getAttribute('data-test-id') ?? nom(e)} : ${coupe}`
                );
        }
        // Un nom sur deux lignes ne descend pas les ronds de sa rangée.
        for (const rangee of document.querySelectorAll(
            '.action-buttons, .season-actions'
        )) {
            const ronds = [
                ...rangee.querySelectorAll(
                    '.play-btn--secondary mat-icon, .more-trigger:not(.more-trigger--labelled) mat-icon'
                ),
            ]
                .filter(visible)
                .map((e) => ({ e, haut: e.getBoundingClientRect().top }));
            for (const { e, haut } of ronds) {
                const plusBas = Math.max(
                    ...ronds
                        .map((autre) => haut - autre.haut)
                        .filter((n) => n < 46)
                );
                if (plusBas > 1)
                    dit.add(
                        `le rond de « ${e.closest('button')?.textContent?.trim()} » : ${Math.round(plusBas)} points plus bas que ses voisins`
                    );
            }
        }
        // Le mot d'aide d'un champ vide : sa copie, large comme ses mots.
        for (const e of document.querySelectorAll('input')) {
            if (e.value || !e.placeholder || !visible(e)) continue;
            const copie = e.cloneNode() as HTMLInputElement;
            copie.style.cssText =
                'position:absolute;visibility:hidden;width:auto;min-width:0;max-width:none;field-sizing:content';
            e.after(copie);
            const manque = copie.offsetWidth - e.offsetWidth;
            copie.remove();
            if (manque > 1)
                dit.add(
                    `« ${e.placeholder} », ${nom(e)} : un mot d'aide coupé, de ${manque} points, le champ en a ${e.offsetWidth}`
                );
        }
        return [...dit];
    });
}

/**
 * Les lettres à cette taille, en % ; rend la hauteur d'une ligne de 100 points
 * dans un cadre de 200, qui ne doit pas bouger.
 */
async function grossir(page: Page, taille: number): Promise<string> {
    return page.evaluate(async (t) => {
        document.documentElement.style.setProperty(
            'text-size-adjust',
            t === 100 ? '' : `${t}%`
        );
        const essai = document.createElement('div');
        essai.style.cssText =
            'position:fixed;visibility:hidden;width:200px;font-size:100px;line-height:1';
        essai.textContent = 'a';
        document.body.append(essai);
        // Ce que la page refait quand ses cadres changent de hauteur.
        await new Promise((fait) => setTimeout(fait, 400));
        const { width, height } = essai.getBoundingClientRect();
        essai.remove();
        return `${Math.round(width)} × ${Math.round(height)}`;
    }, taille);
}

/** Ce que les gros caractères abîment sur l'écran ouvert, et son image. */
async function abimeEnGros(page: Page, nom: string): Promise<string[]> {
    const avant = new Set(await abime(page));
    const lettres = await grossir(page, GROS);
    const maux = (await abime(page)).filter((mal) => !avant.has(mal));
    await page.screenshot({
        path: test
            .info()
            .outputPath(`gros-${nom.replace(/[^\p{L}\d]+/gu, '-')}.png`),
    });
    await grossir(page, 100);
    // Sans cette ligne, une page restée à 100 % serait toujours juste.
    if (lettres !== `200 × ${GROS}`) maux.push(`lettres de ${lettres}`);
    return maux;
}

/** Son nom, et comment il s'ouvre depuis l'écran d'avant. */
type Ecran = [
    nom: string,
    ouvre: () => Promise<unknown>,
    tenu?: ReturnType<typeof enPause>,
];

/** Chaque écran ouvert puis mesuré ; le premier qui manque n'arrête rien. */
async function juger(page: Page, ecrans: Ecran[]): Promise<void> {
    const dits: string[] = [];
    for (const [nom, ouvre, tenu] of ecrans) {
        try {
            await ouvre();
            await tenu?.avant();
            // Rien qui glisse encore.
            await page.waitForTimeout(1_000);
            for (const petit of await tropPetits(page))
                dits.push(`${nom} — ${petit}`);
            for (const muet of await sansNom(page))
                dits.push(`${nom} — sans nom : ${muet}`);
            for (const mal of await abimeEnGros(page, nom))
                dits.push(`${nom}, à ${GROS} % — ${mal}`);
            await tenu?.apres();
        } catch (erreur) {
            const [ligne] = String(erreur).split('\n');
            dits.push(`${nom} — PAS MESURÉ : ${ligne} (${page.url()})`);
        }
    }
    expect(
        dits,
        'trop petits sous le doigt, sans nom, ou abîmés à 130 %'
    ).toEqual([]);
}

/** Le compte, un film dans ses favoris et son historique, l'app en français. */
async function preparer(
    page: Page,
    request: APIRequestContext
): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    const base = page.url().replace(/\/vod.*$/, '');
    const id = decodeURIComponent(base.split('/').pop() ?? '');
    const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
    const films = (
        (await (
            await request.get(
                `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
            )
        ).json()) as Array<{ stream_id: number; name: string }>
    ).slice(0, 4);
    await page.evaluate(
        ({ id, films, langue }) => {
            const cles = films.map((f) => `movie:${f.stream_id}`);
            const poser = (nom: string, valeur: unknown) =>
                localStorage.setItem(nom, JSON.stringify({ [id]: valeur }));
            poser('xtream-favorites', cles);
            poser(
                'xtream-recent-items',
                cles.map((cle) => ({ id: cle, viewedAt: '2026-12-07' }))
            );
            poser(
                'xtream-collection-items',
                Object.fromEntries(
                    films.map((f, rang) => [
                        cles[rang],
                        {
                            id: f.stream_id,
                            xtream_id: f.stream_id,
                            type: 'movie',
                            title: f.name,
                            poster_url: '/assets/icons/icon-192x192.png',
                            release_year: '2024',
                            added_at: '2026-12-01',
                            position: rang,
                            catalog_status: 'present',
                        },
                    ])
                )
            );
            localStorage.setItem(langue, 'fr');
        },
        { id, films, langue: LANGUE }
    );
    return base;
}

/**
 * Le faux fournisseur n'a aucune bande-annonce : ses fiches en reçoivent une,
 * et leur rangée le bouton au nom le plus long. Après interceptXtreamRequests.
 */
async function avecBandeAnnonce(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const demande = new URL(route.request().url());
        const action = demande.searchParams.get('action') ?? '';
        if (!/^get_(vod|series)_info$/.test(action)) return route.fallback();
        const vers = new URL(`${MOCK_SERVER}/xtream`);
        demande.searchParams.forEach((valeur, cle) => {
            if (cle !== 'targetId') vers.searchParams.set(cle, valeur);
        });
        const response = await route.fetch({ url: vers.toString() });
        const corps = await response.json();
        corps.payload.info = {
            ...corps.payload.info,
            youtube_trailer: 'dQw4w9WgXcQ',
        };
        return route.fulfill({ response, json: corps });
    });
}

/** L'écran ouvert, et ce qu'il attend là. */
async function ouvrir(page: Page, ou: string, quoi: string): Promise<void> {
    await page.goto(ou);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(
        page.locator(quoi).filter({ visible: true }).first()
    ).toBeVisible(CHARGE);
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await routeMovieClip(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone chaque bouton se touche sur 48 points, chaque texte tient à 130 %', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('l’Accueil, le catalogue et une fiche', async ({ page, request }) => {
        test.setTimeout(180_000);
        const base = await preparer(page, request);
        await avecBandeAnnonce(page);
        const catalogue = (nom: string, liste: string): Ecran[] => [
            [
                nom,
                () =>
                    ouvrir(page, `${base}/${liste}`, 'app-grid-list mat-card'),
            ],
            [
                `${nom}, une fiche`,
                async () => {
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click();
                    await page.waitForURL(new RegExp(`/${liste}/[^/]+/[^/]+`));
                    await expect(
                        page.locator('.details__title').first()
                    ).toBeVisible(CHARGE);
                    await expect(
                        page.locator(
                            '[data-testid="vod-trailer"], [data-testid="series-trailer"]'
                        )
                    ).toBeVisible(CHARGE);
                },
            ],
        ];
        await juger(page, [
            [
                'Accueil',
                () =>
                    ouvrir(
                        page,
                        '/workspace/dashboard',
                        'lib-dashboard-hero-phone'
                    ),
            ],
            [
                'Films, la feuille du tri',
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page.getByTestId('catalog-sort-pill').click();
                    await expect(
                        page.getByTestId('catalog-choice-sheet')
                    ).toBeVisible();
                },
            ],
            [
                "Films, le menu d'une carte",
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click({ button: 'right' });
                    await expect(
                        page.getByTestId('catalog-card-hide')
                    ).toBeVisible();
                },
            ],
            ...catalogue('Films', 'vod'),
            ...catalogue('Séries', 'series'),
            // Seule l'app du téléphone a « Rafraîchir » à droite du titre
            // (Hugo, 28 déc. 2026, #3070).
            [
                'Films dans l’app',
                async () => {
                    await page.addInitScript(() => {
                        Object.assign(window, {
                            AuroraPhone: { tell: () => undefined },
                        });
                    });
                    await ouvrir(
                        page,
                        `${base}/vod`,
                        '[data-test-id="catalog-refresh"]'
                    );
                },
            ],
        ]);
    });

    test('le Direct, la Recherche et ce qui est à lui', async ({
        page,
        request,
    }) => {
        test.setTimeout(180_000);
        const base = await preparer(page, request);
        await juger(page, [
            [
                'Direct',
                () => ouvrir(page, `${base}/live`, 'mat-card.grid-card--tile'),
            ],
            [
                'Direct, ses catégories',
                async () => {
                    await page.getByTestId('context-drawer-toggle').tap();
                    const colonne = page.locator(
                        'app-workspace-shell-context-sidebar'
                    );
                    await expect(colonne).not.toHaveAttribute('inert');
                    await expect
                        .poll(async () => (await colonne.boundingBox())?.x)
                        .toBe(0);
                    await pictureForCase(page, 'tel-categories-direct');
                },
            ],
            ['Recherche, avant', () => ouvrir(page, `${base}/search`, 'input')],
            [
                'Recherche, ses résultats',
                async () => {
                    await page.locator('input:visible').first().fill('the');
                    await expect(
                        page
                            .locator('app-grid-list mat-card, app-content-card')
                            .first()
                    ).toBeVisible(CHARGE);
                },
            ],
            [
                'Favoris',
                () => ouvrir(page, '/workspace/global-favorites', '.fav-pills'),
            ],
            [
                'Historique',
                () => ouvrir(page, '/workspace/global-recent', 'li.hist-row'),
            ],
            [
                'Comptes',
                () =>
                    ouvrir(
                        page,
                        '/workspace/sources',
                        'app-account-poster, .poster'
                    ),
            ],
            [
                'Comptes, Modifier',
                async () => {
                    await page.getByTestId('account-edit').click();
                    await expect(
                        page.locator('app-playlist-info')
                    ).toBeVisible();
                },
            ],
            [
                'Direct, une chaîne à deux versions',
                async () => {
                    // En dernier : ce second compte ajouterait ses onglets à
                    // l'Historique et aux Favoris.
                    await addXtreamPortal(page, VERSIONS);
                    const lui = page.url().replace(/\/vod.*$/, '');
                    await ouvrir(page, `${lui}/live`, '.channel-version');
                },
            ],
            [
                'Direct, le menu des versions',
                async () => {
                    await page.locator('.channel-version').first().tap();
                    await expect(
                        page.getByTestId('live-version-option')
                    ).toHaveText([/^\s*FHD\b/, /^\s*HD\b/]);
                },
            ],
        ]);
    });

    test('les Réglages', async ({ page, request }) => {
        test.setTimeout(180_000);
        await preparer(page, request);
        // Treize titres masqués : douze « Réafficher », puis « Voir les 1
        // autres » (4.56).
        await page.evaluate(() =>
            localStorage.setItem(
                'aurora-hidden-titles',
                JSON.stringify(
                    Array.from({ length: 13 }, (_, n) => ({
                        type: n % 2 ? 'series' : 'vod',
                        name: `Un titre masqué, le numéro ${n + 1}`,
                    }))
                )
            )
        );
        const sections = [
            'general',
            'appearance',
            'playback',
            'tmdb',
            'server',
        ].map((section): Ecran => [
            `Réglages, ${section}`,
            () =>
                ouvrir(
                    page,
                    `/workspace/settings/${section}`,
                    '[data-test-id="settings-phone-head"]'
                ),
        ]);
        await juger(page, [
            [
                'Réglages, le sommaire',
                () =>
                    ouvrir(
                        page,
                        '/workspace/settings/overview',
                        '[data-test-id="settings-section-general"]'
                    ),
            ],
            ...sections,
        ]);
    });

    test('l’app sans compte', async ({ page }) => {
        await page.evaluate(
            (langue) => localStorage.setItem(langue, 'fr'),
            LANGUE
        );
        await juger(page, [
            [
                'Ajoute ton abonnement',
                () => ouvrir(page, '/', '[data-test-id="welcome-account"]'),
            ],
            [
                'Ajoute ton abonnement, M3U',
                // Caché d'office (#3309) : allumé d'abord, son petit message
                // parti avant la mesure.
                async () => {
                    await showM3uPlaylists(page);
                    await expect(
                        page.locator('mat-snack-bar-container')
                    ).toHaveCount(0, CHARGE);
                    await page.locator('.welcome-kind').last().click();
                },
            ],
        ]);
    });

    test('le lecteur, puis en petit', async ({ page, request }) => {
        test.setTimeout(150_000);
        const base = await preparer(page, request);
        const retour = page.locator('[data-testid="inline-player-phone-back"]');
        const mini = page.locator('[data-testid="mini-player"]');
        await juger(page, [
            [
                'Le lecteur',
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click();
                    await page
                        .locator('[data-testid="vod-primary-action"]')
                        .click(CHARGE);
                    await expect(retour).toBeVisible(CHARGE);
                },
                enPause(page),
            ],
            [
                'Le mini-lecteur',
                async () => {
                    await expect(async () => {
                        if (!(await retour.isVisible()))
                            await page.touchscreen.tap(195, 120);
                        await retour.click({ timeout: 1_500 });
                        await expect(mini).toBeVisible({ timeout: 1_500 });
                    }).toPass(CHARGE);
                    await mini.click();
                    await expect(
                        page.locator('[data-testid="mini-close"]')
                    ).toBeVisible();
                },
            ],
            [
                'Le lecteur du Direct',
                async () => {
                    await chainesQuiJouent(page);
                    await ouvrir(
                        page,
                        `${base}/live`,
                        'mat-card.grid-card--tile'
                    );
                    await page
                        .locator('mat-card.grid-card--tile')
                        .first()
                        .click();
                    await expect(
                        page.locator('.live-player-phone__title')
                    ).toBeVisible(CHARGE);
                },
                enPause(page),
            ],
        ]);
    });
});
