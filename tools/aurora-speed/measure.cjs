// Aurora's speed probe (window 1, 24 Nov 2026; moved here on 27 Nov 2026 with the speed locks): inside THE EXE (its debug port),
// on the hidden desktop. Waits for the intro to end (`.aurora-intro`: a DOM click would pass under it), then clicks the top bar
// like a hand: Movies, the 1st movie's sheet, Series, Live, Home (1st, cold, pass), then Movies, Series, Live, Home (2nd, warm).
// Every time is taken IN THE PAGE from the click itself, frame by frame (requestAnimationFrame):
//   - "contenu": the screen's 1st element in place and visible (a card, a tile, the sheet's title, a Home poster);
//   - "complet": 5 posters loaded and visible (Home, Movies, Series: > 60 px), 5 Live tiles with their logo or initials,
//     1 image loaded on the sheet.
//   - "apresImage" (window 1, 27 Nov 2026, the 1-m lock; the click tours only): the frame that first showed "contenu" finished —
//     a MessageChannel message posted from that frame's callback arrives only after every other callback of the frame (Angular's
//     tick, when it wins its setTimeout/requestAnimationFrame race), its layout and its paint. Without animations, Live's
//     "contenu" has two modes (~33 or ~50 ms) set by that race alone; "apresImage" is the frame the eye waits for.
//     "contenu" and "complet" are read exactly as before: the ceilings measured on them stay comparable.
//   - "pending" (window 4, 22 Dec 2026, 5-SONDE-FICHE-TETE-OU-ENTIERE-F4; the "fiche" tours only): which sheet "contenu" saw — true, the
//     head alone, its detail still asked (the grey chip of content-hero.component.html); false, the whole sheet at once, its detail
//     kept by the app from an earlier opening. The whole one draws more: its ms are not the head's (check-speed-locks.mjs, « fiche »).
// "demarrage.avantLaPage" (window 1, 24 Dec 2026, 5-LANCEMENT-AVANT-LA-PAGE-SANS-CHIFFRE-F1): what the main process held before opening its
// page, that no time of the page can see (before-page.cjs); null when it cannot be read.
// "demarrage.duProgramme" (window 4, 25 Dec 2026, 5-LANCEMENT-AVANT-ELECTRON-SANS-CHIFFRE-F4): from the program's start to its page, the
// program's own code read and run included, that "avantLaPage" cannot see; null when it cannot be read.
// "Visible" means no ancestor hidden or under 5 % opacity, so a fade that starts from 0 counts until it shows.
// Over 15 s: null.
// Then three sheets opened as Hugo opens them (window 4, 27 Nov 2026, H26 4-2 and 4-9): the pointer 1 s on a card never opened
// — the Home's « Nouveautés », Movies, then Series —, then a real click (its press counts). From the press: "contenu", the
// sheet's title seen; "complet", the sheet finished — the last frame where something visible changes, 3 s watched (the rule of
// window 1's probe, notes/fenetre-1-25nov/s1-12/sonde-c145-2.cjs), null if still grey at the end. Every tour before them is
// unchanged: the ceilings measured on them stay comparable.
// Last, Movies a 4th time and its 1st card's sheet again (window 1, 27 Nov 2026: a sheet reopened, 0bbc56f70), then « Récemment
// ajoutés » from the « ⋯ » menu (Nouveautés, 86a512b60): the menu opened, 700 ms, then the click the time counts from.
// Then closes the exe through CDP (Browser.close).
// "vue" (window 4, 15 Dec 2026): the window measured, read once after the launch — the page's CSS px, its density, the hidden
// desktop's screen and the window's place —, so that check-speed-locks.mjs can tell a slower app from a bigger window.
// MESURE_SERIES_D_ABORD=1 (window 1, 27 Nov 2026, #11 A): a short pass instead — Series first (its 1st visit, before Movies has
// read anything), Live, then Series again (the witness: a warm visit that A does not touch). The other tours never see it.
// MESURE_DIRECT_D_ABORD=1 (window 4, 24 Dec 2026, 5-DIRECT-1RE-VISITE-LUE-D-AVANCE-F4): the same with Live first — nothing else opened
// before it, so its categories and channels are read at the click unless the home page read them —, Movies, then Live again (the witness).
// MESURE_HORS_ACCUEIL=1 (window 4, 24 Dec 2026, 5-PAGES-LUES-D-AVANCE-HORS-DE-L-ACCUEIL-F4): the tours of « Series first », but after the
// catalog changed while another page than Home was open: Favorites opened, the catalog's number raised in the pass's copy (no provider
// asked), 4 s, then Series — read again at the click unless the app read it ahead there. "prepare": that number, before and after, and
// ("apresLecture", window 8, 25 Dec 2026) after three titles read by number, which must leave it as it is.
// MESURE_DEMARRAGE_SEUL=1 (window 1, 24 Dec 2026): the launch and nothing else, "etapes" left empty — about 10 s a pass.
// MESURE_SERVEUR_TELEPHONE=1 (window 4, 25 Dec 2026, 5-LANCEMENT-SERVEUR-TELEPHONE-SANS-ATTENDRE-F4): this launch has the phone's server on
// (phone-server-on.cjs). Every time read, the exe is held until it answers, 30 s at most; mute, the pass is not written: it measured nothing.
// MESURE_CODE=1 (window 4, 27 Nov 2026, 4-R5): the "fiche" tours also list the scripts asked from the click to the address
// ("codeAvantAdresse") and to the content ("codeAvantContenu"), read from CDP's Network domain (code-du-clic.cjs), and every
// script asked in the 1.5 s after the click ("codeApresClic": what the listening heard, so that an empty list before the address
// is a fact, not a deaf probe). It holds such a tour until 1.5 s after its click; the other tours and passes never see it.
// Usage: node measure.cjs <port> <out.json> [--sans-animations]   (--sans-animations: prefers-reduced-motion, every fade off)
const fs = require('fs');
const { chromium } = require('@playwright/test');
const {
    beforePage,
    fromProgram,
    portFile,
    programStart,
} = require('./before-page.cjs');
const { codeEntre } = require('./code-du-clic.cjs');
const { ECRANS } = require('./measure-pages.cjs');
const CODE_APRES_CLIC_MS = 1500;
const [port, sortie, option] = process.argv.slice(2);
if (!port || !sortie) {
    console.error(
        'usage : node measure.cjs <port> <sortie.json> [--sans-animations]'
    );
    process.exit(2);
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function connecter() {
    for (let i = 0; i < 240; i++) {
        try {
            return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        } catch {
            await pause(250);
        }
    }
    throw new Error(`CDP ${port} jamais prêt (60 s)`);
}

// Le code qui tourne dans la page : une étape = un clic, puis l'attente, image par image, du « contenu » et du « complet ».
function etapeDansLaPage({ ecran, cible }) {
    // Visible à l'œil : dans la fenêtre, et ni lui ni un de ses parents transparent ou caché (essai de 20:33 : les affiches de
    // Films comptées à 449 ms alors que leur carte, encore à l'opacité 0, ne paraissait qu'à 569 ms).
    // 5-SONDE-FILMS-AFFICHES-SOUS-LE-BORD-F5 (la 5, 23 déc. 2026) : la vitrine (450 px) et la rangée des plateformes poussent les
    // cartes de Films sous le bord d'une fenêtre de 681 px ; la sonde les attendait 15 s, puis ne trouvait aucune carte à cliquer. Une
    // carte de Films ou de Séries compte donc dessinée, dans la fenêtre ou dessous (`dessinee`) ; rien d'autre ne change, et la page
    // ne défile pas : les plafonds mesurés quand les cartes tenaient dans la fenêtre restent comparables.
    const voir = (e, sousLeBord) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (
            r.width <= 0 ||
            r.height <= 0 ||
            r.bottom <= 0 ||
            (!sousLeBord && r.top >= innerHeight) ||
            r.right <= 0 ||
            r.left >= innerWidth
        )
            return false;
        for (let n = e; n && n !== document.body; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const vis = (e) => voir(e, false);
    const dessinee = (e) => voir(e, true);
    // Compte au plus `assez` images (le reste n'est pas regardé : la sonde ne doit pas ralentir la page qu'elle mesure).
    const images = (sel, min, assez = 5, compte = vis) => {
        let n = 0;
        for (const i of document.querySelectorAll(sel)) {
            if (
                i.complete &&
                i.naturalWidth > 0 &&
                i.getBoundingClientRect().width >= min &&
                compte(i) &&
                ++n >= assez
            )
                break;
        }
        return n;
    };
    const regles = {
        accueil: () => ({
            ici: /\/workspace\/dashboard/.test(location.href),
            contenu: images('.rails-page img', 60) >= 1,
            complet: images('.rails-page img', 60) >= 5,
        }),
        films: () => ({
            ici:
                /\/vod(?:[/?#]|$)/.test(location.href) &&
                !document.querySelector('app-portal-detail-shell'),
            contenu: [
                ...document.querySelectorAll('app-grid-list mat-card'),
            ].some(dessinee),
            complet: images('app-grid-list img', 60, 5, dessinee) >= 5,
        }),
        series: () => ({
            ici:
                /\/series(?:[/?#]|$)/.test(location.href) &&
                !document.querySelector('app-portal-detail-shell'),
            contenu: [
                ...document.querySelectorAll('app-grid-list mat-card'),
            ].some(dessinee),
            complet: images('app-grid-list img', 60, 5, dessinee) >= 5,
        }),
        direct: () => ({
            ici: /\/live(?:[/?#]|$)/.test(location.href),
            contenu: [...document.querySelectorAll('.channel-tile-name')].some(
                vis
            ),
            complet:
                images('.channel-tile-logo img', 1) +
                    [
                        ...document.querySelectorAll(
                            '[data-test-id="channel-tile-initials"]'
                        ),
                    ].filter(vis).length >=
                5,
        }),
        fiche: () => {
            const shell = document.querySelector('app-portal-detail-shell');
            const titre =
                shell &&
                [...shell.querySelectorAll('h1, h2')].find(
                    (h) => vis(h) && h.textContent.trim()
                );
            return {
                ici: !!shell,
                contenu: !!titre,
                // La 1re image vue : une image de la fiche — l'affiche que la carte lui a remise, à sa place dès sa 1re image
                // (C150 c, H26 4-11 : plus de copie qui vole). Avant, la règle lisait aussi `[data-test-id="poster-flight"] img`,
                // la copie qui volait par-dessus la page : elle comptait l'affiche comme vue pendant que celle de la fiche restait
                // cachée jusqu'à l'atterrissage (≈ 400 ms, le vol de 380 ms), si bien que le vol ne se voyait pas dans la mesure.
                complet: images('app-portal-detail-shell img', 60) >= 1,
            };
        },
    };
    const regle = regles[ecran];
    let element = null;
    if (cible === 'carte') {
        element = [...document.querySelectorAll('app-grid-list mat-card')].find(
            dessinee
        );
    } else {
        element = [...document.querySelectorAll('nav a')].find(
            (a) =>
                vis(a) && new RegExp(cible).test(a.getAttribute('href') || '')
        );
    }
    if (!element)
        return Promise.resolve({
            ecran,
            erreur: `rien à cliquer pour « ${cible} »`,
        });
    const nomCarte =
        cible === 'carte'
            ? element.getAttribute('title') ||
              element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)
            : undefined;
    return new Promise((fin) => {
        const t0 = performance.now();
        // H26 4-7 (la 4, 27 nov. 2026) : « adresse », le clic → l'adresse de la fiche, à l'heure exacte du pushState du routeur (comme
        // la sonde de la 1, sonde-c145-2.cjs). Rien d'autre ne change : « contenu » et « complet » se lisent comme avant.
        let adresse = null;
        // Le code que la fiche attend ne se lit pas ici : dans l'exe (file://), un morceau .js ne laisse aucune entrée Resource
        // Timing (0 dans les 24 passages du 27 nov., 06:00-06:12, quand la trace montre celui de la fiche demandé à 2,7 ms et reçu
        // à 6,8-8,0 ms : notes/fenetre-4-travail/h26/4-6/js-apres-clic.cjs). 4-R5 (la 4, 27 nov. 2026) : avec MESURE_CODE=1, il se
        // lit hors de la page, dans le domaine Network de CDP (code-du-clic.cjs) ; la page ne donne que l'heure du clic.
        const pousser = history.pushState;
        if (ecran === 'fiche')
            history.pushState = function (...a) {
                const rendu = pousser.apply(this, a);
                if (
                    adresse === null &&
                    /\/(vod|series)\/[^/]+\/[^/]+\/?$/.test(location.pathname)
                )
                    adresse = Math.round(performance.now() - t0);
                return rendu;
            };
        element.click();
        const r = { ecran, carte: nomCarte, contenu: null, complet: null };
        if (ecran === 'fiche') r.clicEpoch = performance.timeOrigin + t0;
        const tour = () => {
            const t = performance.now() - t0;
            const e = regle();
            if (e.ici && e.contenu && r.contenu === null) {
                r.contenu = Math.round(t);
                const canal = new MessageChannel();
                canal.port1.onmessage = () => {
                    r.apresImage = Math.round(performance.now() - t0);
                };
                canal.port2.postMessage(0);
                // La fiche de cette image : la tête seule (sa pastille grise), ou entière. Une image plus tard, elle a pu changer.
                if (ecran === 'fiche')
                    r.pending = !!document.querySelector(
                        '[data-test-id="hero-pending-chip"]'
                    );
            }
            if (e.ici && e.complet && r.contenu !== null && r.complet === null)
                r.complet = Math.round(t);
            if (
                (r.contenu !== null &&
                    r.complet !== null &&
                    r.apresImage !== undefined) ||
                t > 15000
            ) {
                r.url = location.href.replace(/^.*?#/, '#');
                if (ecran === 'fiche') {
                    history.pushState = pousser;
                    r.adresse = adresse;
                }
                fin(r);
            } else requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}

// Le démarrage : depuis l'origine de la page, la fin de l'intro et l'Accueil (contenu, complet). Si tout est déjà là au
// premier regard, le temps est celui du premier regard (« au plus »). L'intro ne finit qu'une fois vue (la 1, 24 déc. 2026,
// 5-LANCEMENT-INTRO-PART-TARD-F1) : la sonde se branche parfois avant qu'elle paraisse, et lisait sa fin à 270 ou 324 ms. Pas vue 5 s
// après le premier regard : `introFinie` reste vide, et son verrou tombe (« rien mesuré »). Son départ (`introPartie`) : la première
// image où elle bouge, sa scène chauffée (startup-intro.ts, `is-ready` sans `is-warming`).
function demarrageDansLaPage() {
    const vis = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        return (
            r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight
        );
    };
    const images = (min) =>
        [...document.querySelectorAll('.rails-page img')].filter(
            (i) =>
                vis(i) &&
                i.complete &&
                i.naturalWidth > 0 &&
                i.getBoundingClientRect().width >= min
        ).length;
    return new Promise((fin) => {
        const premierRegard = Math.round(performance.now());
        const r = {
            premierRegard,
            introPartie: null,
            introFinie: null,
            accueilContenu: null,
            accueilComplet: null,
        };
        let introVue = false;
        const tour = () => {
            const t = Math.round(performance.now());
            const intro = document.querySelector('.aurora-intro');
            if (intro) {
                introVue = true;
                if (
                    r.introPartie === null &&
                    intro.classList.contains('is-ready') &&
                    !intro.classList.contains('is-warming')
                )
                    r.introPartie = t;
            } else if (introVue && r.introFinie === null) r.introFinie = t;
            const introDite =
                r.introFinie !== null ||
                (!introVue && t - premierRegard > 5000);
            if (r.accueilContenu === null && images(60) >= 1)
                r.accueilContenu = t;
            if (r.accueilComplet === null && images(60) >= 5)
                r.accueilComplet = t;
            if (
                (introDite &&
                    r.accueilContenu !== null &&
                    r.accueilComplet !== null) ||
                t - premierRegard > 30000
            ) {
                r.url = location.href.replace(/^.*?#/, '#');
                fin(r);
            } else requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}

// La fenêtre mesurée (la 4, 15 déc. 2026, 3R-VERROUS-TOMBES-12DEC-F5) : la page en px CSS, sa densité, l'écran du bureau caché et
// la place de la fenêtre. Le temps d'une image dépend des pixels à peindre : sur l'écran éteint, le bureau caché fait 1024×768
// (C541), et rien ne prouvait qu'un passage mesurait la même fenêtre que le suivant. check-speed-locks.mjs la dit, et ne juge
// rien si elle change d'un passage à l'autre. Tout passe par `window.` : son essai la lance sur une fausse fenêtre.
function vueDansLaPage() {
    return {
        largeur: window.innerWidth,
        hauteur: window.innerHeight,
        dpr: window.devicePixelRatio,
        ecran: { largeur: window.screen.width, hauteur: window.screen.height },
        place: { x: window.screenX, y: window.screenY },
    };
}

// Les fiches ouvertes comme Hugo (la 4, 27 nov. 2026, H26 4-2 et 4-9 ; measure.cjs cédé par la 1 à 04:09) : la souris 1 s sur
// une carte jamais ouverte, puis un vrai clic. Le guet se pose AVANT le clic, et compte depuis son appui (pointerdown).
const SURVOL_MS = 1000;
const SURVOLS = {
    // Le cas de 4-2 : un film de « Nouveautés » sur l'Accueil (comme l'e2e aurora-sheet-hover et la sonde de la 1).
    'fiche-survol-accueil': {
        cartes: '[data-test-id="dashboard-xtream-recently-added-rail"] .rail__card-link',
        rang: 1,
    },
    // La case de TESTS.md « Films, puis Séries › garde la souris 1 s sur un titre jamais ouvert, puis clique-le » (4-9) : les rangs de
    // la sonde de la 1 (film 7, série 6) ; le tour « fiche » n'ouvre que la 1re carte.
    'fiche-survol': { cartes: 'app-grid-list mat-card', rang: 7 },
    'fiche-survol-serie': { cartes: 'app-grid-list mat-card', rang: 6 },
};

function poserGuetDansLaPage() {
    const q = (s) => document.querySelector(s);
    const texte = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
    const vu = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (
            r.width <= 0 ||
            r.height <= 0 ||
            r.bottom <= 0 ||
            r.top >= innerHeight
        )
            return false;
        for (let n = e; n && n !== document.body; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const g = {
        pose: performance.now(),
        t0: null,
        contenu: null,
        derniere: null,
        cle: null,
        gris: null,
        changements: [],
        quoi: [],
        titres: [],
        parts: null,
        fini: false,
        // H26 4-7 : l'appui → l'adresse de la fiche, à l'heure exacte du pushState du routeur (comme le tour « fiche »).
        adresse: null,
        pousser: history.pushState,
    };
    window.__guetSurvol = g;
    history.pushState = function (...a) {
        const rendu = g.pousser.apply(this, a);
        if (
            g.t0 !== null &&
            g.adresse === null &&
            /\/(vod|series)\/[^/]+\/[^/]+\/?$/.test(location.pathname)
        )
            g.adresse = Math.round(performance.now() - g.t0);
        return rendu;
    };
    addEventListener(
        'pointerdown',
        (e) => {
            if (g.t0 === null) g.t0 = e.timeStamp;
        },
        { capture: true, once: true }
    );
    const tour = () => {
        if (g.t0 === null) {
            if (performance.now() - g.pose > 15000) {
                g.fini = true;
                return;
            }
            requestAnimationFrame(tour);
            return;
        }
        const ms = Math.round(performance.now() - g.t0);
        const titre = q('app-content-hero .details__title');
        const ici =
            /\/(vod|series)\/[^/]+\/[^/]+\/?$/.test(location.pathname) &&
            vu(titre);
        if (ici) {
            if (g.contenu === null) g.contenu = ms;
            const affiche =
                q('app-content-hero .poster img') || q('app-content-hero img');
            const gris =
                !!q('[data-test-id="hero-pending-description"]') ||
                !!q('[data-test-id="hero-pending-chip"]') ||
                !!q('[data-test-id="hero-skeleton"]');
            const parts = [
                Math.round(titre.getBoundingClientRect().top),
                texte(titre).slice(0, 50),
                affiche ? (affiche.getAttribute('src') || '').slice(-50) : '',
                [...document.querySelectorAll('app-content-hero app-meta-chip')]
                    .map(texte)
                    .join(' · ')
                    .slice(0, 140),
                texte(q('app-content-hero .details__description')).length > 0,
                gris,
                [...document.querySelectorAll('app-episode-item')]
                    .slice(0, 3)
                    .map((e) => texte(e.querySelector('.episode-item__title')))
                    .join(' / '),
            ];
            const cle = JSON.stringify(parts);
            if (cle !== g.cle) {
                if (g.cle !== null && g.changements.length < 20) {
                    g.changements.push(ms);
                    // H26 4-9 : ce qui a changé à cette image (« 195:puces,gris »), pour savoir ce qui arrive après le clic.
                    const noms = [
                        'haut',
                        'titre',
                        'affiche',
                        'puces',
                        'description',
                        'gris',
                        'episodes',
                    ];
                    g.quoi.push(
                        `${ms}:${noms.filter((_, i) => JSON.stringify(parts[i]) !== JSON.stringify(g.parts[i])).join(',')}`
                    );
                }
                // H26 4-9 : chaque titre montré, dans l'ordre — un titre qui change à l'arrivée du détail se lit ici.
                if (
                    g.titres[g.titres.length - 1] !== parts[1] &&
                    g.titres.length < 5
                )
                    g.titres.push(parts[1]);
                g.cle = cle;
                g.parts = parts;
                g.derniere = ms;
            }
            g.gris = gris;
        }
        if (ms > 3000) {
            g.fini = true;
            return;
        }
        requestAnimationFrame(tour);
    };
    requestAnimationFrame(tour);
}

function lireGuetDansLaPage() {
    return new Promise((fin) => {
        const attendre = () => {
            const g = window.__guetSurvol;
            if (!g.fini) return void setTimeout(attendre, 50);
            history.pushState = g.pousser;
            fin({
                adresse: g.adresse,
                contenu: g.contenu,
                // Finie : la dernière image qui a changé, si plus rien n'est gris à la fin des 3 s.
                complet:
                    g.contenu !== null && g.gris === false ? g.derniere : null,
                changements: g.changements,
                quoi: g.quoi,
                titres: g.titres,
                appui: g.t0 !== null,
            });
        };
        attendre();
    });
}

async function ficheSurvol(page, ecran) {
    const { cartes, rang } = SURVOLS[ecran];
    const carte = page.locator(cartes).nth(rang);
    try {
        await carte.waitFor({ state: 'visible', timeout: 15000 });
    } catch {
        return { ecran, erreur: `pas de carte ${rang} (${cartes})` };
    }
    await page.mouse.move(1, 1);
    await pause(500);
    const nomCarte = (
        (await carte.getAttribute('title')) || (await carte.innerText())
    )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
    await carte.hover();
    await pause(SURVOL_MS);
    await page.evaluate(poserGuetDansLaPage);
    await carte.click();
    const r = await page.evaluate(lireGuetDansLaPage);
    // La souris hors des cartes : le clic de menu qui suit ne survole rien.
    await page.mouse.move(1, 1);
    return {
        ecran,
        carte: nomCarte,
        survol: SURVOL_MS,
        ...r,
        ...(r.appui ? {} : { erreur: 'aucun appui vu' }),
        url: page.url().replace(/^.*?#/, '#'),
    };
}

// Le catalogue change pendant que Favoris est ouvert, comme une mise à jour de l'heure : une écriture de la base qui monte son numéro,
// puis l'annonce que l'app se fait à elle-même. La clé ne sert à rien d'autre, et ne vit que dans la copie du profil de ce passage.
const AVANCE_MS = 4000;
async function changerLeCatalogueHorsAccueil(page) {
    // L'Accueil finit d'abord de lire d'avance : c'est cette lecture-là que le changement périme.
    await pause(AVANCE_MS);
    await page
        .locator('[data-test-id="bar-tab-favorites"]')
        .evaluate((onglet) => onglet.click());
    await page
        .locator(ECRANS.favoris.contenu)
        .first()
        .waitFor({ state: 'visible', timeout: 15000 });
    await pause(2000);
    const prepare = await page.evaluate(async () => {
        const avant = await window.electron.dbGetCatalogRevision();
        await window.electron.dbSetAppState(
            'aurora-mesure-hors-accueil',
            String(Date.now())
        );
        const apres = await window.electron.dbGetCatalogRevision();
        window.dispatchEvent(new CustomEvent('aurora-xtream-catalog-changed'));
        return { avant, apres, page: location.href.replace(/^.*?#/, '#') };
    });
    if (!(prepare.apres > prepare.avant))
        throw new Error(
            `le numéro du catalogue n'a pas monté : ${JSON.stringify(prepare)}`
        );
    await pause(AVANCE_MS);
    // La lecture par numéros que l'app fait après une mise à jour (« X nouveaux films ») et à chaque visite de Nouveautés : comptée comme un
    // changement, elle jetait ce qui venait d'être lu d'avance (la 8, 25 déc. 2026, 5-NUMERO-DU-CATALOGUE-LECTURE-COMPTEE-F4). Les titres
    // d'aucun compte : rien n'est trouvé, rien n'est écrit, rien n'est demandé au fournisseur.
    prepare.apresLecture = await page.evaluate(async () => {
        await window.electron.dbGetContentByXtreamIds(
            [1, 2, 3],
            'aurora-mesure',
            'movie'
        );
        return window.electron.dbGetCatalogRevision();
    });
    await pause(1000);
    return prepare;
}

(async () => {
    const nav = await connecter();
    let page = null;
    for (let i = 0; i < 240 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(250);
    }
    if (!page) throw new Error('aucune page file:// de l’app');
    await page.waitForLoadState('domcontentloaded');
    if (option === '--sans-animations')
        await page.emulateMedia({ reducedMotion: 'reduce' });
    const resultat = {
        port,
        debut: new Date().toISOString(),
        demarrage: await page.evaluate(demarrageDansLaPage),
        // Après le démarrage : la fenêtre a pris sa taille gardée, et rien ne la change ensuite.
        vue: await page.evaluate(vueDansLaPage),
        etapes: [],
    };
    const origine = await page.evaluate(() => performance.timeOrigin);
    resultat.demarrage.avantLaPage = beforePage(origine, portFile());
    console.log('vue', JSON.stringify(resultat.vue));
    const demarrageSeul = process.env.MESURE_DEMARRAGE_SEUL === '1';
    if (!demarrageSeul) await pause(2000);
    const tousLesTours = [
        ['films', '/vod$', 1],
        ['fiche', 'carte', 1],
        ['series', '/series$', 1],
        ['direct', '/live$', 1],
        ['accueil', '/workspace/dashboard$', 1],
        ['films', '/vod$', 2],
        ['series', '/series$', 2],
        ['direct', '/live$', 2],
        ['accueil', '/workspace/dashboard$', 2],
        // Les fiches ouvertes comme Hugo, après tous les tours d'avant (la 4, 27 nov. 2026) : l'Accueil d'abord, où le 2e tour
        // finit ; Films et Séries une 3e fois, pour leurs cartes.
        ['fiche-survol-accueil', 'survol', 1],
        ['films', '/vod$', 3],
        ['fiche-survol', 'survol', 1],
        ['series', '/series$', 3],
        ['fiche-survol-serie', 'survol', 1],
        // La fiche rouverte (la 1, 27 nov. 2026, #11 « a », 0bbc56f70 : sa 1re image 41 ms plus tôt) : Films une 4e fois, puis la 1re
        // carte, déjà ouverte au tour « fiche » 1 (la même : son nom est relevé dans « carte »). En dernier, rien d'avant ne bouge.
        ['films', '/vod$', 4],
        ['fiche', 'carte', 2],
        // Nouveautés (#11 « e ») n'a plus de tour : sa page a quitté l'app (R3b, C215 a) ; son plafond est sous « retires »
        // de ceilings-f1.json.
    ];
    const seriesDAbord = [
        ['series', '/series$', 1],
        ['direct', '/live$', 1],
        ['series', '/series$', 2],
    ];
    const directDAbord = [
        ['direct', '/live$', 1],
        ['films', '/vod$', 1],
        ['direct', '/live$', 2],
    ];
    const horsAccueil = process.env.MESURE_HORS_ACCUEIL === '1';
    if (horsAccueil)
        resultat.prepare = await changerLeCatalogueHorsAccueil(page);
    const tours = demarrageSeul
        ? []
        : process.env.MESURE_SERIES_D_ABORD === '1' || horsAccueil
          ? seriesDAbord
          : process.env.MESURE_DIRECT_D_ABORD === '1'
            ? directDAbord
            : tousLesTours;
    // 4-R5 (la 4, 27 nov. 2026) : MESURE_CODE=1 relève les scripts demandés pendant un tour « fiche », lus dans le domaine
    // Network de CDP, allumé pendant ce tour seulement. Sans lui, rien ne change : les plafonds restent mesurés comme avant.
    const reseau =
        process.env.MESURE_CODE === '1'
            ? await page.context().newCDPSession(page)
            : null;
    const requetes = [];
    reseau?.on('Network.requestWillBeSent', (e) =>
        requetes.push({
            url: e.request?.url,
            type: e.type,
            epochMs: e.wallTime * 1000,
        })
    );
    for (const [k, [ecran, cible, tour]] of tours.entries()) {
        // La durée du tour, prise hors de la page (la 4, 27 nov. 2026) : le temps que chaque tour ajoute à un passage, sans
        // toucher aux mesures qu'il fait dans la page.
        const debut = Date.now();
        const ecoute = reseau && ecran === 'fiche' && cible !== 'survol';
        if (ecoute) {
            requetes.length = 0;
            await reseau.send('Network.enable');
        }
        const r =
            cible === 'survol'
                ? await ficheSurvol(page, ecran)
                : await page.evaluate(etapeDansLaPage, { ecran, cible });
        if (ecoute) {
            // L'écoute tient jusqu'à 1,5 s après le clic (le 27 nov. à 10:47, dans l'exe de f4 : la fiche est à l'écran en 30 ms,
            // ses morceaux suivants arrivent vers 500 ms) : un tour qui ne nomme rien avant l'adresse dit vrai, pas « rien entendu ».
            const reste =
                (r.clicEpoch ?? Date.now()) + CODE_APRES_CLIC_MS - Date.now();
            if (reste > 0) await pause(reste);
            await reseau.send('Network.disable').catch(() => undefined);
            // Les morceaux demandés du clic à l'adresse (ce que l'adresse a pu attendre), jusqu'au contenu, puis sur 1,5 s.
            r.codeAvantAdresse = codeEntre(requetes, r.clicEpoch, r.adresse);
            r.codeAvantContenu = codeEntre(requetes, r.clicEpoch, r.contenu);
            r.codeApresClic = codeEntre(
                requetes,
                r.clicEpoch,
                CODE_APRES_CLIC_MS
            );
        }
        delete r.clicEpoch;
        r.duree = Date.now() - debut;
        r.tour = tour;
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
        // Le calme avant le tour suivant ; après le dernier, aucun tour ne le prend (Hugo, 27 nov. 2026 à 20:32, le temps d'attente
        // des mesures : 2 s de moins par passage, la 5 l'a relevé).
        if (k < tours.length - 1) await pause(2000);
    }
    resultat.fin = new Date().toISOString();
    // Demandé en dernier, l'exe encore ouvert : la réponse prend une demi-seconde, qu'aucun tour ne doit porter.
    resultat.demarrage.duProgramme = fromProgram(origine, programStart());
    if (process.env.MESURE_SERVEUR_TELEPHONE === '1') {
        const { ADDRESS, answers } = require('./phone-server-on.cjs');
        if (!(await answers(ADDRESS, 30_000)))
            throw new Error(
                'le serveur du téléphone ne répond pas : ce lancement a été mesuré sans lui'
            );
    }
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    console.log('démarrage', JSON.stringify(resultat.demarrage));
    const cdp = await nav.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    process.exit(0);
})().catch(async (e) => {
    console.error('ERREUR', e.message);
    try {
        const nav = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const cdp = await nav.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => undefined);
    } catch {
        // L'exe n'a plus de CDP : il est déjà fermé, rien à fermer.
    }
    process.exit(1);
});
