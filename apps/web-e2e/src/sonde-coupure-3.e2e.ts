import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { makeSoundClip } from './phone-relay.fixture';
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

/**
 * Le téléphone joint au PC, en français ; le serveur du PC répond à sa
 * question « qui lit quoi » : le PC lit `pc`, personne n'a rien lâché. Rend
 * la page et le nombre de questions reçues.
 */
async function telephone(
    browser: Browser,
    pc: string[]
): Promise<{ page: Page; questions: () => number }> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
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
    await lire.tap();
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

// SONDE, jamais commitée (3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1).
type Vu = { t: number; quoi: string };

test('SONDE 3 : la connexion fermée d’un coup, ce que la page entend', async ({
    browser,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    await poserLeCompte(request);
    const { fiche } = await premierFilm(request);
    const { page } = await telephone(browser, []);
    await page.addInitScript(() => {
        const { connection } = navigator as unknown as {
            connection: EventTarget & { type?: string };
        };
        Object.defineProperty(Object.getPrototypeOf(connection), 'type', {
            get: () => 'wifi',
        });
        const vu: { t: number; quoi: string }[] = [];
        (window as unknown as { vu: typeof vu }).vu = vu;
        const etat = () => {
            const video = document.querySelector(
                'app-portal-inline-player video'
            ) as HTMLVideoElement | null;
            if (!video) return 'pas de lecteur';
            const {
                buffered,
                currentTime,
                duration,
                readyState,
                paused,
                error,
            } = video;
            const bouts = Array.from(
                { length: buffered.length },
                (_, n) =>
                    buffered.start(n).toFixed(1) +
                    '-' +
                    buffered.end(n).toFixed(1)
            ).join(' ');
            return (
                'à ' +
                currentTime.toFixed(1) +
                ' s sur ' +
                duration +
                ', gardé [' +
                bouts +
                '], prêt ' +
                readyState +
                (paused ? ', en pause' : '') +
                (error ? ', erreur ' + error.code : '')
            );
        };
        const dire = (quoi: string) =>
            vu.push({ t: Date.now(), quoi: 'page ' + quoi + ', ' + etat() });
        connection.addEventListener('change', () =>
            dire('RÉSEAU change (' + connection.type + ')')
        );
        for (const nom of 'loadstart playing pause waiting stalled suspend error ended seeking seeked abort emptied'.split(
            ' '
        ))
            document.addEventListener(
                nom,
                (e) => {
                    if (e.target instanceof HTMLVideoElement) dire(nom);
                },
                true
            );
        new PerformanceObserver((liste) => {
            for (const entree of liste.getEntries()) {
                const { initiatorType, name, responseEnd } =
                    entree as PerformanceResourceTiming;
                if (initiatorType !== 'video' && !name.includes('/movie/'))
                    continue;
                dire(
                    'REQUÊTE FINIE (dite ' +
                        Math.round(performance.now() - responseEnd) +
                        ' ms après) ' +
                        new URL(name).pathname +
                        ' « ' +
                        initiatorType +
                        ' »'
                );
            }
        }).observe({ type: 'resource' });
        const montre: Record<string, boolean> = {};
        new MutationObserver(() => {
            for (const id of [
                'player-reconnecting',
                'playback-diagnostic-banner',
            ]) {
                const la = !!document.querySelector(
                    '[data-test-id="' + id + '"]'
                );
                if (la === !!montre[id]) continue;
                montre[id] = la;
                dire((la ? 'ÉCRAN montre ' : 'ÉCRAN ôte ') + id);
            }
        }).observe(document, {
            childList: true,
            subtree: true,
            attributes: true,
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
    const ici: Vu[] = [];
    const dire = (quoi: string) => ici.push({ t: Date.now(), quoi });
    page.on('request', (r) => {
        if (new URL(r.url()).pathname.endsWith('/xtream'))
            dire(
                'PAGE demande ' +
                    r
                        .url()
                        .split('?')[1]
                        ?.replace(/(username|password)=[^&]*&?/g, '')
            );
    });
    const video = page.locator('app-portal-inline-player video').first();
    try {
        await joindreLePc(page);
        await toucherLire(page, fiche);
        await expect
            .poll(
                () =>
                    video.evaluate(
                        (media: HTMLVideoElement) => media.currentTime
                    ),
                { timeout: 45_000 }
            )
            .toBeGreaterThan(11);
        compte.prises = 1;
        const avant = fournisseur.demandes();
        dire('SERVEUR coupe ; le film demandé ' + avant + ' fois avant');
        fournisseur.couper();
        for (let n = 0; n < 15; n++) {
            await page.waitForTimeout(1_000);
            if (
                fournisseur.demandes() !==
                avant +
                    ici.filter(({ quoi }) =>
                        quoi.startsWith('SERVEUR redemandé')
                    ).length
            )
                dire('SERVEUR redemandé (' + fournisseur.demandes() + ')');
        }
        compte.prises = 0;
        dire('la place rendue');
        await page.waitForTimeout(12_000);
        dire('SERVEUR : ' + fournisseur.demandes() + ' demandes en tout');
        const vu = await page.evaluate(
            () => (window as unknown as { vu: Vu[] }).vu
        );
        const suite = [...ici, ...vu].sort((a, b) => a.t - b.t);
        const zero =
            suite.find(({ quoi }) => quoi.startsWith('SERVEUR coupe'))?.t ?? 0;
        const texte = suite
            .map(({ t, quoi }) => String(t - zero).padStart(7) + ' ms  ' + quoi)
            .join('\n');
        const image = await page.context().newPage();
        await image.setViewportSize({ width: 1500, height: 900 });
        await image.setContent('<pre style="font:12px monospace"></pre>');
        await image.evaluate((t) => {
            (document.querySelector('pre') as HTMLElement).textContent = t;
        }, texte);
        await image.screenshot({
            path: testInfo.outputPath('sonde3.png'),
            fullPage: true,
        });
    } finally {
        await page.context().close();
        fournisseur.fermer();
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
        );
    }
});
