import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type {
    APIRequestContext,
    Browser,
    BrowserContextOptions,
    Page,
} from '@playwright/test';
import { expect, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { pictureForCase } from './case-picture.helpers';
import { fulfillBytes, makeSoundClip } from './phone-relay.fixture';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B ; Hugo,
 * 16 déc. 2026 à 16:38 : « 5 oui ») : au téléphone servi par le PC (`#c=`
 * comme son QR), quand la place prise sur le compte est celle que son PC dit
 * lire, la feuille « Compte plein » dit « ton PC », plus « un autre
 * appareil ». Un inconnu sur le compte garde « un autre appareil ».
 *
 * Le serveur des e2e n'a pas de PC derrière lui : ce que le PC lit, il le
 * reçoit de son processus principal (`parent-pc-stops.ts`, prouvé de bout en
 * bout par l'e2e Electron `aurora-place-gardee-telephone.e2e.ts`). L'essai
 * joue donc la réponse du serveur à la question du téléphone
 * (`GET /v1/aurora/playing`, champ `pc`), comme le PC la donnerait.
 *
 * Le faux serveur : `plein:plein`, une place sur une, prise
 * (apps/xtream-mock-server/src/app/aurora-scenarios.ts).
 *
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B ; Hugo, 22 déc. 2026 à 21:35 : « B. »),
 * le 2e essai : un film coupé en pleine lecture. La place est libre, il repart
 * seul à la même seconde ; quelqu'un l'a prise, « Compte plein » et rien n'est
 * relancé. jest tient les règles (`web-player-view.component.cut-restart.spec.ts`) ;
 * ici, le vrai lecteur de Chromium, sa vraie erreur, et l'image à l'écran.
 *
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1, le 3e : la connexion fermée pour de
 * vrai, sans refus. Chromium redemande alors la suite de lui-même et coupe ses
 * parents ; la page lâche le film avant lui (`html-video-cut-watch.ts`).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-compte-plein`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'plein', password: 'plein' };
/** Un compte par processus d'essai : la base du serveur est commune. */
const PORTAIL = {
    id: `phone-account-full-${process.pid}`,
    title: 'Phone account full',
};
const CODE = 'phone-account-full-code';
const TELEPHONE = {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
};

const feuille = (page: Page) =>
    page.locator('[data-test-id="account-full-sheet"]');

async function poserLeCompte(request: APIRequestContext): Promise<void> {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await request.delete(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
    );
    const cree = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`,
        {
            data: {
                _id: PORTAIL.id,
                title: PORTAIL.title,
                serverUrl: MOCK_SERVER,
                ...COMPTE,
            },
        }
    );
    expect(cree.ok()).toBe(true);
}

/** Le 1er film du compte : l'adresse de sa fiche, et celle de son flux. */
async function premierFilm(
    request: APIRequestContext
): Promise<{ fiche: string; flux: string }> {
    const credentials = new URLSearchParams(COMPTE);
    const [categorie] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_categories`
        )
    ).json()) as Array<{ category_id: string }>;
    const [film] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_streams&category_id=${categorie.category_id}`
        )
    ).json()) as Array<{
        stream_id: number | string;
        container_extension?: string;
    }>;
    return {
        fiche: `/workspace/xtreams/${PORTAIL.id}/vod/${categorie.category_id}/${film.stream_id}`,
        flux: `${MOCK_SERVER}/movie/${COMPTE.username}/${COMPTE.password}/${film.stream_id}.${film.container_extension ?? 'mkv'}`,
    };
}

/** La 1re série du compte : l'adresse de sa fiche. */
async function premiereSerie(request: APIRequestContext): Promise<string> {
    const credentials = new URLSearchParams(COMPTE);
    const [serie] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series`
        )
    ).json()) as Array<{ category_id: string; series_id: number | string }>;
    return `/workspace/xtreams/${PORTAIL.id}/series/${serie.category_id}/${serie.series_id}`;
}

/**
 * Le téléphone joint au PC, en français ; le serveur du PC répond à sa
 * question « qui lit quoi » : le PC lit `pc`, personne n'a rien lâché. Rend
 * la page et le nombre de questions reçues.
 */
async function telephone(
    browser: Browser,
    pc: string[],
    ecran: BrowserContextOptions = TELEPHONE
): Promise<{ page: Page; questions: () => number }> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        ...ecran,
    });
    await context.addInitScript((cle) => {
        localStorage.setItem(cle, 'fr');
    }, LANGUE);
    const page = await context.newPage();
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)} };\n`,
        })
    );
    // Rien vers Internet : ni TMDB ni affiches.
    await page.route('https://**', (route) => route.abort());
    let questions = 0;
    await page.route(
        (url) =>
            url.origin === AURORA_STORAGE_BACKEND_URL &&
            url.pathname === '/v1/aurora/playing',
        (route) => {
            if (route.request().method() !== 'GET') return route.fallback();
            questions++;
            return route.fulfill({ json: { stopped: [], pc } });
        }
    );
    return { page, questions: () => questions };
}

/** Le téléphone joint au PC, comme par son QR. */
async function joindreLePc(page: Page): Promise<void> {
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
}

/** La fiche du film ouverte (l'app relancée), « Lire » touché. */
async function toucherLire(page: Page, fiche: string): Promise<void> {
    await page.goto(fiche);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const lire = page.locator('[data-testid="vod-primary-action"]');
    await expect(lire).toBeVisible({ timeout: 20_000 });
    await lire.click();
}

/** {@link toucherLire} : la feuille. */
async function lireLaFiche(page: Page, fiche: string): Promise<void> {
    await toucherLire(page, fiche);
    await expect(feuille(page)).toBeVisible({ timeout: 15_000 });
    await expect(feuille(page)).toContainText('Compte plein');
}

/**
 * Les places prises que le fournisseur dit, à chaque question de l'app ;
 * `tenir` retient sa réponse jusqu'à `rendre`. Le film est donné en .mp4 : le
 * lecteur de la page le lit lui-même.
 */
async function compterLesPlaces(page: Page) {
    const compte = {
        prises: 0,
        tenir: () => undefined as void,
        rendre: () => undefined as void,
    };
    let reponse = Promise.resolve();
    compte.tenir = () => {
        reponse = new Promise((resolve) => (compte.rendre = resolve));
    };
    await page.route(
        (url) =>
            url.origin === AURORA_STORAGE_BACKEND_URL &&
            url.pathname.endsWith('/xtream'),
        async (route) => {
            const response = await route.fetch();
            const json = await response.json();
            const corps = json?.payload ?? json;
            if (corps?.movie_data) corps.movie_data.container_extension = 'mp4';
            if (corps?.user_info) {
                await reponse;
                corps.user_info.active_cons = String(compte.prises);
            }
            // L'app n'attend le compte que 2 s : elle a pu renoncer.
            await route.fulfill({ response, json }).catch(() => undefined);
        }
    );
    return compte;
}

/**
 * Le film du fournisseur, qu'on coupe en pleine lecture : sa première moitié
 * part, la suite attend `couper`, qui la refuse. Chromium dit alors
 * « PIPELINE_ERROR_READ », l'erreur que Hugo a copiée le 22 déc. 2026 à 21:24.
 * Rouvert, il se coupe encore. L'index du film doit être à son début
 * (`indexFirst`) : à la fin, le saut de la reprise l'attendrait derrière la
 * demande retenue, Chromium n'en ouvrant pas une autre si près d'elle
 * (`multi_buffer.cc`), et le film ne repartirait jamais.
 */
async function filmQuOnCoupe(page: Page, film: Buffer) {
    const moitie = Math.floor(film.length / 2);
    let refuser = () => undefined as void;
    let coupure = Promise.resolve();
    const armer = () => {
        coupure = new Promise((resolve) => (refuser = resolve));
    };
    armer();
    let demandes = 0;
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/movie/'),
        async (route) => {
            demandes++;
            const debut = Number(
                /^bytes=(\d+)-/.exec(
                    route.request().headers()['range'] ?? ''
                )?.[1] ?? 0
            );
            if (debut === moitie) {
                await coupure;
                return route.fulfill({ status: 403 }).catch(() => undefined);
            }
            const fin = (debut < moitie ? moitie : film.length) - 1;
            return route.fulfill({
                status: 206,
                headers: {
                    'accept-ranges': 'bytes',
                    'content-type': 'video/webm',
                    'content-range': `bytes ${debut}-${fin}/${film.length}`,
                },
                body: film.subarray(debut, fin + 1),
            });
        }
    );
    return {
        couper: () => {
            refuser();
            armer();
        },
        demandes: () => demandes,
    };
}

/**
 * Un vrai fournisseur : il envoie le film à une autre adresse, comme le sien
 * (302), le donne un peu plus vite qu'il ne se lit (encore en route quand on
 * le coupe, même sur une machine lente), et ferme la connexion d'un coup.
 */
async function vraiFournisseur(page: Page, film: Buffer) {
    const prises = new Set<Socket>();
    let demandes = 0;
    let adresse = '';
    const serveur = createServer((demande, reponse) => {
        if (demande.url !== '/parti') {
            reponse.writeHead(302, { location: `${adresse}/parti` });
            reponse.end();
            return;
        }
        demandes++;
        const debut = Number(
            /^bytes=(\d+)-/.exec(demande.headers.range ?? '')?.[1] ?? 0
        );
        reponse.writeHead(206, {
            'accept-ranges': 'bytes',
            'content-type': 'video/webm',
            'content-length': film.length - debut,
            'content-range': `bytes ${debut}-${film.length - 1}/${film.length}`,
        });
        // Le clip dure 30 s : 100 ms en donnent 130.
        const pas = Math.ceil(film.length / 230);
        let lu = debut;
        const envoi = setInterval(() => {
            reponse.write(film.subarray(lu, lu + pas));
            lu += pas;
            if (lu < film.length) return;
            clearInterval(envoi);
            reponse.end();
        }, 100);
        reponse.on('close', () => clearInterval(envoi));
    });
    serveur.on('connection', (prise) => {
        prises.add(prise);
        prise.on('close', () => prises.delete(prise));
    });
    await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
    adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/movie/'),
        (route) => route.continue({ url: `${adresse}/film` })
    );
    return {
        couper: () => prises.forEach((prise) => prise.resetAndDestroy()),
        demandes: () => demandes,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

test.describe('@telephone @self-hosted @compte-plein au téléphone, « Compte plein » nomme le PC qui tient la place', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test.beforeEach(async ({ request }) => {
        await poserLeCompte(request);
    });

    test.afterEach(async ({ request }) => {
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
        );
    });

    test('le PC lit un film du compte : la feuille dit « ton PC » ; un autre compte : elle garde « un autre appareil »', async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(90_000);
        const { fiche, flux } = await premierFilm(request);
        /** Ce que le PC lit, relu à chaque question du téléphone. */
        const pc = [flux];
        const { page, questions } = await telephone(browser, pc);
        try {
            await joindreLePc(page);
            await lireLaFiche(page, fiche);
            // La capture d'abord : sur l'ancien code aussi (la fausse), pour
            // poser l'avant à côté de l'après.
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur'
            );
            await page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath('compte-plein-ton-pc.png'),
            });
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur ton PC.'
            );
            await expect(feuille(page)).not.toContainText('un autre appareil');
            // 3R-TEL-COMPTE-PLEIN-ANNULER-DEPASSE-F5 : les deux boutons
            // tiennent dans la feuille, l'un sous l'autre (« Annuler » sortait
            // de la feuille et de l'écran).
            const boites = await feuille(page).evaluate((cadre) => {
                const boite = (element: Element) => {
                    const { left, right, top, bottom } =
                        element.getBoundingClientRect();
                    return { left, right, top, bottom };
                };
                const bouton = (id: string) =>
                    boite(
                        cadre.querySelector(
                            `[data-test-id="account-full-${id}"]`
                        ) as Element
                    );
                return {
                    cadre: boite(cadre),
                    lancer: bouton('start'),
                    annuler: bouton('cancel'),
                };
            });
            for (const bouton of [boites.lancer, boites.annuler]) {
                expect(bouton.left).toBeGreaterThan(boites.cadre.left);
                expect(bouton.right).toBeLessThan(boites.cadre.right);
            }
            expect(boites.annuler.top).toBeGreaterThan(boites.lancer.bottom);
            // Demandé au serveur du PC juste avant la feuille, une fois.
            expect(questions()).toBe(1);

            // Annuler : rien ne démarre, le PC garde sa place.
            await feuille(page)
                .locator('[data-test-id="account-full-cancel"]')
                .tap();
            await expect(feuille(page)).toHaveCount(0);
            await expect(page.locator('app-portal-inline-player')).toHaveCount(
                0
            );

            // Le PC lit un autre compte : la feuille garde « un autre appareil ».
            pc.splice(0, pc.length, `${MOCK_SERVER}/movie/autre/autre/1.mkv`);
            await lireLaFiche(page, fiche);
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur un autre appareil.'
            );
            await expect(feuille(page)).not.toContainText('ton PC');
            // Une question de plus : une par feuille.
            expect(questions()).toBe(2);
        } finally {
            await page.context().close();
        }
    });

    test('un film coupé en pleine lecture : la place est libre, il repart seul à la même seconde ; elle est prise, « Compte plein » et rien ne repart (C647 B)', async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(120_000);
        const { fiche } = await premierFilm(request);
        const { page } = await telephone(browser, []);
        const compte = await compterLesPlaces(page);
        const film = await filmQuOnCoupe(
            page,
            makeSoundClip({ indexFirst: true })
        );
        // Pas de relais du son derrière ce serveur : le film se lit tel quel.
        await page.route(
            `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/audio-relay**`,
            (route) => route.fulfill({ status: 404 })
        );
        /** Ce que le téléphone a dit à son PC de chaque coupure. */
        const dites: { end: string; place: string; recue: boolean }[] = [];
        page.on('response', (response) => {
            const envoi = response.request();
            if (
                envoi.method() !== 'POST' ||
                new URL(response.url()).pathname !== '/v1/aurora/cuts'
            )
                return;
            const { end, place } = envoi.postDataJSON();
            dites.push({ end, place, recue: response.ok() });
        });
        const video = page.locator('app-portal-inline-player video').first();
        const seconde = () =>
            video.evaluate((media: HTMLVideoElement) => media.currentTime);
        const reconnexion = page.locator(
            '[data-test-id="player-reconnecting"]'
        );
        const panneau = page.locator(
            '[data-test-id="playback-diagnostic-banner"]'
        );
        try {
            await joindreLePc(page);
            await toucherLire(page, fiche);
            await expect.poll(seconde, { timeout: 30_000 }).toBeGreaterThan(4);
            await expect(feuille(page)).toHaveCount(0);

            await test.step('la place est libre : il repart seul', async () => {
                compte.tenir();
                film.couper();
                // La capture d'abord : l'ancien code montre là son panneau
                // d'erreur, l'image d'avant.
                await expect(reconnexion.or(panneau).first()).toBeVisible({
                    timeout: 15_000,
                });
                await page.screenshot({
                    animations: 'disabled',
                    path: testInfo.outputPath('film-coupe-reconnexion.png'),
                });
                await expect(reconnexion).toContainText('Reconnexion…');
                await expect(panneau).toHaveCount(0);
                compte.rendre();
                // Avant la limite de l'app (20 s) : c'est bien le film.
                await expect(reconnexion).toHaveCount(0, { timeout: 15_000 });
                // À la même seconde : du début, il en faudrait trois de plus.
                // read once: attendre laisserait un film reparti du début y arriver
                expect(await seconde()).toBeGreaterThan(3);
                await expect(panneau).toHaveCount(0);
            });

            await test.step('quelqu’un l’a prise : « Compte plein », rien ne repart', async () => {
                const reprise = await seconde();
                await expect
                    .poll(seconde, { timeout: 20_000 })
                    .toBeGreaterThan(reprise + 1);
                compte.prises = 1;
                const demandes = film.demandes();
                film.couper();
                await expect(panneau).toBeVisible({ timeout: 15_000 });
                await page.screenshot({
                    animations: 'disabled',
                    path: testInfo.outputPath('film-coupe-compte-plein.png'),
                });
                await expect(panneau).toContainText('Compte plein');
                await expect(panneau).toContainText(
                    'Plus de place libre sur ton compte pour l’instant'
                );
                await expect(panneau).toContainText('Réessayer');
                await expect(reconnexion).toHaveCount(0);
                // Rien n'a été redemandé au fournisseur : personne n'est coupé.
                expect(film.demandes()).toBe(demandes);
            });

            // Et le PC l'a su, pour son journal des coupures.
            await expect
                .poll(() => dites)
                .toEqual([
                    { end: 'restarted', place: 'free', recue: true },
                    { end: 'full', place: 'full', recue: true },
                ]);
        } finally {
            await page.context().close();
        }
    });

    test('un film coupé pendant qu’il joue en petit, au téléphone et sur le PC : le rond seul, sans son mot (IDEE-46)', async ({
        browser,
        request,
    }) => {
        test.setTimeout(150_000);
        const { fiche } = await premierFilm(request);
        const clip = makeSoundClip({ indexFirst: true });
        const minis = [
            {
                ecran: TELEPHONE,
                image: 'IDEE-46-mini-telephone',
                // ‹ ; un toucher sur l'image ramène la barre du haut cachée.
                reduire: (page: Page) =>
                    expect(async () => {
                        await page
                            .locator('[data-testid="inline-player-phone-back"]')
                            .click({ timeout: 1_500 })
                            .catch(() => page.touchscreen.tap(195, 130));
                        await expect(
                            page.locator('.portal-inline-player--mini')
                        ).toHaveCount(1, { timeout: 1_500 });
                    }).toPass({ timeout: 15_000 }),
            },
            {
                ecran: { viewport: { width: 1280, height: 800 } },
                image: 'IDEE-46-mini-pc',
                // Une autre page : le film continue en petit.
                reduire: async (page: Page) => {
                    await page
                        .locator(
                            'app-workspace-shell-rail a[href$="/workspace/dashboard"]'
                        )
                        .first()
                        .click();
                    await expect(
                        page.locator('.portal-inline-player--mini-desktop')
                    ).toHaveCount(1);
                },
            },
        ];
        for (const { ecran, image, reduire } of minis) {
            const { page } = await telephone(browser, [], ecran);
            const compte = await compterLesPlaces(page);
            const film = await filmQuOnCoupe(page, clip);
            await page.route(
                `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/audio-relay**`,
                (route) => route.fulfill({ status: 404 })
            );
            try {
                await joindreLePc(page);
                await toucherLire(page, fiche);
                await expect
                    .poll(
                        () =>
                            page
                                .locator('video')
                                .first()
                                .evaluate(
                                    (media: HTMLVideoElement) =>
                                        media.currentTime
                                ),
                        { timeout: 30_000 }
                    )
                    .toBeGreaterThan(1);
                await reduire(page);
                compte.tenir();
                film.couper();
                await expect(
                    page.locator('.web-player-reconnecting__round')
                ).toBeVisible({ timeout: 25_000 });
                await pictureForCase(page, image);
                // Son mot est là, pour « en grand », et ne se voit pas ; les
                // deux images d'abord, même quand le premier se voit.
                const mot = page.locator('.web-player-reconnecting__text');
                await expect(mot).toHaveCount(1);
                await expect.soft(mot).toBeHidden({ timeout: 1_000 });
                compte.rendre();
            } finally {
                await page.context().close();
            }
        }
    });

    test('la connexion fermée d’un coup, la place prise : le lecteur ne redemande rien, « Compte plein » ; libre, il repart à la même seconde (3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1)', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const { fiche } = await premierFilm(request);
        const { page } = await telephone(browser, []);
        // Android seul dit quel réseau c'est, et la page n'écoute que là :
        // Chromium d'ordinateur ne dit que sa vitesse.
        await page.addInitScript(() => {
            const { connection } = navigator as unknown as {
                connection: object;
            };
            Object.defineProperty(Object.getPrototypeOf(connection), 'type', {
                get: () => 'wifi',
            });
        });
        const compte = await compterLesPlaces(page);
        const fournisseur = await vraiFournisseur(
            page,
            makeSoundClip({ indexFirst: true })
        );
        await page.route(
            `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/audio-relay**`,
            (route) => route.fulfill({ status: 404 })
        );
        const video = page.locator('app-portal-inline-player video').first();
        const seconde = () =>
            video.evaluate((media: HTMLVideoElement) => media.currentTime);
        const panneau = page.locator(
            '[data-test-id="playback-diagnostic-banner"]'
        );
        try {
            await joindreLePc(page);
            await toucherLire(page, fiche);
            // Dix secondes de film (`CUT_ARMED_MS`) avant de croire à une coupure.
            await expect.poll(seconde, { timeout: 45_000 }).toBeGreaterThan(11);

            compte.prises = 1;
            const demandes = fournisseur.demandes();
            fournisseur.couper();
            await expect(panneau).toContainText('Compte plein', {
                timeout: 15_000,
            });
            // Chromium l'aurait redemandé 0,3 s après : ses parents coupés.
            expect(fournisseur.demandes()).toBe(demandes);

            compte.prises = 0;
            await expect(panneau).toHaveCount(0, { timeout: 45_000 });
            await expect.poll(seconde, { timeout: 15_000 }).toBeGreaterThan(0);
            // read once: attendre laisserait un film reparti du début y arriver
            expect(await seconde()).toBeGreaterThan(9);
        } finally {
            await page.context().close();
            fournisseur.fermer();
        }
    });

    // Idées 143 et 137 : le téléphone fait télécharger au PC ; ce qui y est se
    // regarde de là, sans la place du compte (les routes du PC ont leurs
    // propres essais).
    test('« Télécharger sur le PC », puis « Sur ton PC » : sa rangée à l’Accueil, sa puce sur la fiche, et « Lire » le prend au PC, le compte plein ou non', async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(90_000);
        const { fiche, flux } = await premierFilm(request);
        const [categoryId, xtreamId] = fiche.split('/').slice(-2).map(Number);
        const clip = makeSoundClip();
        const { page } = await telephone(browser, [flux]);
        const duPc = '/v1/aurora/pc-films';
        const film = `${duPc}/stream/AbCdEfGhIjKlMnOpQrStUvWx/film.mp4`;
        const auFournisseur: string[] = [];
        page.on('request', (demande) => {
            if (demande.url().startsWith(`${MOCK_SERVER}/movie/`))
                auFournisseur.push(demande.url());
        });
        const leFilm = {
            id: 17,
            playlistId: PORTAIL.id,
            contentType: 'vod',
            xtreamId,
            categoryId,
            title: 'Film téléchargé',
        };
        /** Ce que le PC a, ce qui y descend, et ce que le téléphone demande. */
        const lePc = {
            films: [] as object[],
            enRoute: [] as object[],
            demandes: [] as object[],
        };
        await page.route(`${AURORA_STORAGE_BACKEND_URL}${duPc}`, (route) =>
            route.fulfill({ json: lePc.films })
        );
        await page.route(
            `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/pc-downloads`,
            (route) => {
                if (route.request().method() !== 'POST')
                    return route.fulfill({ json: lePc.enRoute });
                const demande = route.request().postDataJSON();
                lePc.demandes.push(demande);
                lePc.enRoute = [
                    {
                        id: 18,
                        playlistId: PORTAIL.id,
                        contentType: demande.order.contentType,
                        xtreamId: demande.order.xtreamId,
                        status: 'downloading',
                        percent: 43,
                    },
                ];
                return route.fulfill({ json: { success: true } });
            }
        );
        const surLePc = page.locator('[data-test-id="detail-on-pc"]');
        const image = (nom: string) =>
            page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath(nom),
            });
        await page.route(`${AURORA_STORAGE_BACKEND_URL}${duPc}/17`, (route) =>
            route.fulfill({ json: { path: film } })
        );
        await page.route(`${AURORA_STORAGE_BACKEND_URL}${film}`, (route) =>
            fulfillBytes(route, clip)
        );
        try {
            await joindreLePc(page);
            await test.step('le film : « Télécharger sur le PC », où il en est, puis « Sur ton PC »', async () => {
                await page.goto(fiche);
                const bouton = page.locator(
                    '[data-testid="vod-download-start"]'
                );
                await expect(bouton).toContainText('Télécharger sur le PC', {
                    timeout: 30_000,
                });
                await image('telecharger-sur-le-pc.png');
                await bouton.tap();
                await expect(
                    page.locator('[data-test-id="detail-to-pc"]')
                ).toHaveText(/^\s*Vers ton PC\s: 43\s%\s*$/);
                expect(lePc.demandes).toEqual([
                    {
                        action: 'start',
                        order: expect.objectContaining({
                            playlistId: PORTAIL.id,
                            xtreamId,
                            contentType: 'vod',
                            url: flux,
                        }),
                    },
                ]);
                await image('vers-ton-pc-fiche.png');
                lePc.films = [leFilm];
                lePc.enRoute = [];
                await expect(surLePc).toHaveText('Sur ton PC', {
                    timeout: 10_000,
                });
                await expect(bouton).toHaveCount(0);
                await expect(
                    page.locator('[data-testid="vod-download-progress"]')
                ).toHaveCount(0);
            });

            await test.step('un épisode : par son « ⋯ », et où il en est sur sa ligne', async () => {
                await page.goto(await premiereSerie(request));
                await page
                    .locator('[data-testid="episode-more-button"]')
                    .first()
                    .tap({ timeout: 30_000 });
                await page
                    .getByRole('menuitem', { name: 'Télécharger sur le PC' })
                    .tap();
                await expect(
                    page.locator('[data-testid="episode-on-pc"]')
                ).toHaveText(/^\s*Vers ton PC\s: 43\s%\s*$/);
                await image('vers-ton-pc-episode.png');
                lePc.enRoute = [];
            });

            await page.goto('/');
            const rangee = page.locator(
                '[data-test-id="dashboard-pc-films-rail"]'
            );
            await expect(rangee).toContainText('Sur ton PC', {
                timeout: 30_000,
            });
            await rangee.scrollIntoViewIfNeeded();
            await image('sur-ton-pc-accueil.png');

            await rangee.getByRole('link', { name: 'Film téléchargé' }).tap();
            await expect(page).toHaveURL(new RegExp(`${fiche}$`));
            await expect(surLePc).toHaveText('Sur ton PC');
            await image('sur-ton-pc-fiche.png');

            await page.locator('[data-testid="vod-primary-action"]').tap();
            const video = page.locator('app-web-player-view video');
            await expect
                .poll(
                    () =>
                        video.evaluate((v: HTMLVideoElement) =>
                            v.currentTime > 1 ? v.currentSrc : ''
                        ),
                    { timeout: 20_000 }
                )
                .toBe(`${AURORA_STORAGE_BACKEND_URL}${film}`);
            await expect(feuille(page)).toHaveCount(0);
            expect(auFournisseur).toEqual([]);
        } finally {
            await page.context().close();
        }
    });

    test('la fiche, puis le lecteur, se montrent dès le toucher, sans un instant vide ; le compte pris : « Compte plein » d’abord', async ({
        browser,
    }, testInfo) => {
        test.setTimeout(150_000);
        const { page } = await telephone(browser, []);
        const compte = await compterLesPlaces(page);
        const clip = makeSoundClip({ indexFirst: true });
        let films = 0;
        await page.route(
            (url) =>
                url.origin === MOCK_SERVER &&
                url.pathname.startsWith('/movie/'),
            (route) => {
                films++;
                return fulfillBytes(route, clip);
            }
        );
        await page.route(
            `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/audio-relay**`,
            (route) => route.fulfill({ status: 404 })
        );
        const cdp = await page.context().newCDPSession(page);
        let ecrans: { quand: number; donnees: string }[] = [];
        cdp.on('Page.screencastFrame', (image) => {
            ecrans.push({
                quand: (image.metadata.timestamp ?? 0) * 1000,
                donnees: image.data,
            });
            void cdp
                .send('Page.screencastFrameAck', { sessionId: image.sessionId })
                .catch(() => undefined);
        });
        /** Ce qui se voit à chaque image de l'écran, et les vraies images, du toucher jusqu'à `fini`. */
        const toucher = async (
            nom: string,
            sel: string,
            fini: () => Promise<unknown>
        ) => {
            ecrans = [];
            await cdp.send('Page.startScreencast', {
                format: 'jpeg',
                quality: 80,
                maxWidth: 195,
                maxHeight: 422,
                everyNthFrame: 1,
            });
            await page.evaluate(() => {
                const vu = (selecteur: string) =>
                    [...document.querySelectorAll(selecteur)].some((e) => {
                        const r = e.getBoundingClientRect();
                        if (r.width < 40 || r.height < 12) return false;
                        if (r.bottom <= 0 || r.top >= innerHeight) return false;
                        let opacite = 1;
                        for (
                            let x: Element | null = e;
                            x;
                            x = x.parentElement
                        ) {
                            const style = getComputedStyle(x);
                            if (
                                style.display === 'none' ||
                                style.visibility === 'hidden'
                            )
                                return false;
                            opacite *= Number(style.opacity);
                        }
                        return opacite > 0.05;
                    });
                const suivi = {
                    clic: 0,
                    fini: false,
                    images: [] as { ms: number; vu: string }[],
                };
                Object.assign(window, { __suivi: suivi });
                document.addEventListener(
                    'click',
                    () => (suivi.clic ||= Date.now()),
                    { capture: true, once: true }
                );
                const image = () => {
                    if (suivi.clic) {
                        const la = [
                            vu('app-grid-list mat-card') && 'liste',
                            vu('app-content-hero .details__title') && 'fiche',
                            vu('app-portal-inline-player .player-shell') &&
                                'lecteur',
                        ].filter(Boolean);
                        suivi.images.push({
                            ms: Date.now() - suivi.clic,
                            vu: la.join('+') || 'VIDE',
                        });
                    }
                    if (!suivi.fini) requestAnimationFrame(image);
                };
                requestAnimationFrame(image);
            });
            await page.waitForTimeout(400);
            await page.locator(sel).first().tap();
            await fini();
            await page.waitForTimeout(700);
            const { clic, images } = await page.evaluate(() => {
                const suivi = (
                    window as unknown as {
                        __suivi: {
                            clic: number;
                            fini: boolean;
                            images: { ms: number; vu: string }[];
                        };
                    }
                ).__suivi;
                suivi.fini = true;
                return suivi;
            });
            await cdp.send('Page.stopScreencast');
            const changements = images.filter(
                (x, i) => x.vu !== images[i - 1]?.vu
            );
            const vides = images.filter((x) => x.vu === 'VIDE');
            const suite = changements
                .map((x) => `${x.ms} ms ${x.vu}`)
                .join(' → ');
            const dit = `${nom} : ${suite} ; ${images.length} images, ${vides.length} vides`;
            // Huit vraies images de l'écran : la dernière peinte à chaque instant.
            const planche = await browser.newPage({
                viewport: { width: 560, height: 610 },
            });
            const vignettes = [0, 30, 60, 100, 150, 220, 320, 600].map((t) => {
                const image = ecrans.filter((x) => x.quand - clic <= t).at(-1);
                const peinte = image ? Math.round(image.quand - clic) : '—';
                return `<figure><img src="data:image/jpeg;base64,${image?.donnees ?? ''}"><figcaption>${t} ms (peinte à ${peinte})</figcaption></figure>`;
            });
            await planche.setContent(
                `<style>body{margin:4px;background:#fff;font:10px sans-serif}p{margin:0 0 4px}div{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}figure{margin:0}img{width:130px;height:270px;object-fit:contain;background:#f0f}</style><p>${dit}</p><div>${vignettes.join('')}</div>`
            );
            await planche.screenshot({
                path: testInfo.outputPath(`fiche-lecteur-${nom}.png`),
            });
            await planche.close();
            return { dit, images, vides };
        };
        const fiche = page.locator('app-content-hero .details__title').first();
        const lire = '[data-testid="vod-primary-action"]';
        const video = page.locator('app-portal-inline-player video').first();
        try {
            compte.prises = 1;
            await joindreLePc(page);
            await page.goto(`/workspace/xtreams/${PORTAIL.id}/vod`);
            const carte = 'app-grid-list mat-card';
            await expect(page.locator(carte).first()).toBeVisible({
                timeout: 30_000,
            });
            await page.waitForTimeout(2_500);

            const versLaFiche = await toucher('la-fiche', carte, async () => {
                await expect(fiche).toBeVisible({ timeout: 20_000 });
                await expect(page.locator(lire).first()).toBeVisible({
                    timeout: 20_000,
                });
            });

            // Le compte est pris ailleurs : la feuille d'abord, aucun film demandé.
            await page.waitForTimeout(1_500);
            await page.locator(lire).first().tap();
            await expect(feuille(page)).toBeVisible({ timeout: 15_000 });
            await expect(feuille(page)).toContainText('Compte plein');
            await page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath('fiche-lecteur-compte-plein.png'),
            });
            expect(films).toBe(0);
            await feuille(page)
                .locator('[data-test-id="account-full-cancel"]')
                .tap();
            await expect(feuille(page)).toHaveCount(0);
            await expect(fiche).toBeVisible();

            // Rendue ; la place lue avant ne vaut plus au bout de 10 s.
            compte.prises = 0;
            await page.waitForTimeout(11_000);
            const versLeLecteur = await toucher('le-lecteur', lire, () =>
                expect
                    .poll(
                        () =>
                            video.evaluate(
                                (media: HTMLVideoElement) => media.currentTime
                            ),
                        { timeout: 30_000 }
                    )
                    .toBeGreaterThan(0.2)
            );
            await expect(feuille(page)).toHaveCount(0);

            expect(versLaFiche.images.at(-1)?.vu, versLaFiche.dit).toContain(
                'fiche'
            );
            expect(versLaFiche.vides, versLaFiche.dit).toEqual([]);
            expect(
                versLeLecteur.images.at(-1)?.vu,
                versLeLecteur.dit
            ).toContain('lecteur');
            expect(versLeLecteur.vides, versLeLecteur.dit).toEqual([]);
        } finally {
            await page.context().close();
        }
    });
});
