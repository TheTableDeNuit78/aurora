// La 4, 22 déc. 2026 — les gestes que personne ne mesurait, dans L'EXE, sur le bureau caché, avec la copie du profil branchée sur un faux fournisseur de
// ce PC (le banc de la 5 : gestes-lecteur/brancher.cjs ; le serveur est à côté). Rien ne part chez le vrai, et sa place n'est pas prise.
// Les lignes de l'INVENTAIRE : 2 (du lancement à la page peinte), 4 (l'écran de chargement : Continuer, Arrêter), 23 (lancer depuis l'Accueil),
// 55 (« Reprendre », un épisode), 108 (l'épisode d'avant, d'après, la carte « Épisode suivant »), 109 (les épisodes en plein écran).
// PAS ICI : 3 (tools/aurora-speed/measure.cjs, la fin de l'intro) ; « Lire » un film jamais commencé (92, la 5 ; clic-image, avec le vrai fournisseur) ;
// 109, « une saison pas venue » : n'existe que chez Stalker (ligne 83, la 5) ; 23, une carte de « Hors ligne » : il faudrait un film téléchargé.
//   node sonde.cjs <port de l'exe> <sortie.json> [--sans-animations]      le port du faux fournisseur : SPEED_PROVIDER_PORT
//   node sonde.cjs --liste
// Code 0 : tout est mesuré ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const { revelerDansLaPage } = require('../../lecteur-dans-la-page.cjs');
const { gesteDansLaPage } = require('./dans-la-page.cjs');
const { TEMOIN, VERS_LE_TEMOIN } = require('../gestes-temoin.cjs');
const T = (id) => `[data-test-id="${id}"], [data-testid="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const icone = (nom) => `mat-icon[data-mat-icon-name="${nom}"]`;
const bouton = (nom) => `.player-controls__bar button:has(${icone(nom)})`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const LECTEUR = 'app-web-player-view video';
const FERMER = `.player-shell__actions button:has(${icone('close')})`;
const ACCUEIL = T('bar-brand');
const LIRE = T('vod-primary-action');
const EPISODE = T('episode-play-target');
const REPRENDRE = T('series-quick-start');
const BOUTON_VITRINE = '[data-test-id="dashboard-hero-primary-action"]';
const VITRINE = `${BOUTON_VITRINE}:has(${icone('play_arrow')})`;
const PASTILLE = '[data-test-id="dashboard-hero-dot"]';
const POINTS = T('dashboard-continue-watching-rail-card-actions');
const POINTS_REPRENDRE = `.mat-mdc-menu-panel [mat-menu-item]:has(${icone('play_arrow')})`;
const APRES = T('player-controls-next-episode');
const AVANT = T('player-controls-previous-episode');
const SUIVANT = '[data-test-id="player-controls-up-next"]';
const PANNEAU = '.fullscreen-channel-panel--open';
const LIGNE = '[data-test-id="fullscreen-episode-panel-episode"]';
const TOUCHE_C = { key: 'c', code: 'KeyC' };
const CHARGEMENT = '[data-test-id="aurora-loading-screen"]';
/** Où le film est laissé, et la seconde au-delà de laquelle une image est bien celle de la reprise. */
const LAISSE = 120;
const REPRISE = 30;
/** À 25 s de la fin : la carte « Épisode suivant » vient quand il en reste 30 ou moins (controls-up-next.ts:13). */
const PRES_DE_LA_FIN = 275;
const image = (des, plus) => ({
    image: des,
    vu: LECTEUR,
    delai: 25000,
    ...plus,
});

/**
 * Jouée deux fois, un film et une série différents à chaque tour. { va, jusqua } : y aller, pas mesuré ; `carte` : celle du tour ; `horsVitrine` : la
 * première dont la vitrine de l'Accueil ne montre pas le film. { place } : amener la
 * vidéo là et laisser jouer 2 s. { menu } : ouvrir celui d'une série. { vitrine } : y montrer un film jamais commencé. { ferme } : fermer le lecteur ; l'app écrit la reprise elle-même. { passe } : un geste joué, pas compté.
 * `reveler` : la souris sur l'image d'abord, comme sous une vraie main. `nom` : ce que Hugo lira si son plafond tombe (jamais de « : »).
 */
const SUITE = [
    VERS_LE_TEMOIN,
    TEMOIN,
    { va: ACCUEIL, jusqua: '.rails-page' },
    { va: onglet('movies'), jusqua: CARTE },
    { va: CARTE, horsVitrine: true, jusqua: LIRE },
    { va: LIRE, jusqua: LECTEUR },
    { place: LAISSE },
    { ferme: true },
    {
        geste: 'film-reprendre',
        ligne: 55,
        nom: 'Fiche, reprendre un film',
        sur: LIRE,
        ...image(REPRISE),
    },
    { ferme: true },
    { va: ACCUEIL, jusqua: '.rails-page' },
    { va: onglet('series'), jusqua: CARTE },
    { va: CARTE, carte: true, jusqua: EPISODE },
    {
        geste: 'episode-lire',
        ligne: 55,
        nom: 'Fiche, lire un épisode',
        sur: EPISODE,
        ...image(0),
    },
    { place: LAISSE },
    { ferme: true },
    {
        geste: 'serie-reprendre',
        ligne: 55,
        nom: 'Fiche, reprendre une série',
        sur: REPRENDRE,
        ...image(REPRISE),
    },
    { ferme: true },
    // La vitrine montre les nouveautés ; une reprise n'y vient que si elles laissent une place (dashboard-hero-slides.utils.ts:133) : chez Hugo, jamais.
    // « Reprendre » y était attendu à la 30e seconde d'un film qui partait de 0:00 (la 6, 26 déc. 2026, 02:43 : un raté, puis 5 257 ms, faux).
    { va: ACCUEIL, jusqua: PASTILLE },
    { vitrine: true },
    {
        geste: 'accueil-vitrine',
        ligne: 23,
        nom: 'Accueil, lire un film depuis la vitrine',
        sur: VITRINE,
        ...image(0),
    },
    { ferme: true },
    { va: ACCUEIL, jusqua: POINTS },
    { menu: POINTS, jusqua: POINTS_REPRENDRE },
    {
        geste: 'accueil-reprendre',
        ligne: 23,
        nom: 'Accueil, reprendre un épisode au menu d’une carte',
        sur: POINTS_REPRENDRE,
        ...image(REPRISE),
    },
    { attendre: APRES, reveler: true },
    {
        geste: 'episode-suivant',
        ligne: 108,
        nom: 'Lecteur, l’épisode d’après',
        sur: APRES,
        reveler: true,
        ...image(0),
    },
    { attendre: AVANT, reveler: true },
    {
        geste: 'episode-precedent',
        ligne: 108,
        nom: 'Lecteur, l’épisode d’avant',
        sur: AVANT,
        reveler: true,
        ...image(0),
    },
    { place: PRES_DE_LA_FIN },
    { attendre: SUIVANT },
    {
        geste: 'carte-suivant-fermer',
        ligne: 108,
        nom: 'Lecteur, fermer la carte de l’épisode suivant',
        sur: '[data-test-id="player-controls-up-next-close"]',
        parti: SUIVANT,
    },
    // Fermée, la carte ne revient pas pour le même épisode : le suivant a la sienne.
    { passe: 'épisode d’après', sur: APRES, reveler: true, ...image(0) },
    { place: PRES_DE_LA_FIN },
    { attendre: SUIVANT },
    {
        geste: 'carte-suivant',
        ligne: 108,
        nom: 'Lecteur, la carte de l’épisode suivant',
        sur: SUIVANT,
        ...image(0),
    },
    {
        va: bouton('fullscreen'),
        jusqua: bouton('fullscreen_exit'),
        reveler: true,
    },
    {
        geste: 'panneau-ouvrir',
        ligne: 109,
        nom: 'Plein écran, ouvrir les épisodes à la touche C',
        touche: TOUCHE_C,
        vu: `${PANNEAU} ${LIGNE}`,
    },
    {
        geste: 'panneau-fermer',
        ligne: 109,
        nom: 'Plein écran, fermer les épisodes à la touche C',
        touche: TOUCHE_C,
        parti: PANNEAU,
    },
    // Le bord attend que la souris ait bougé sur l'image (`reveler`), puis 160 ms voulues (fullscreen-channel-panel-state.ts:8).
    {
        geste: 'panneau-souris',
        ligne: 109,
        nom: 'Plein écran, ouvrir les épisodes la souris au bord',
        sur: '[data-test-id="fullscreen-channel-panel-hot-zone"]',
        par: 'bord',
        reveler: true,
        vu: `${PANNEAU} ${LIGNE}`,
    },
    {
        geste: 'panneau-saison',
        ligne: 109,
        nom: 'Plein écran, changer de saison',
        sur: `${PANNEAU} [role="tab"][aria-selected="false"]`,
        change: `${PANNEAU} [data-test-id="fullscreen-episode-panel-list"]`,
    },
    {
        geste: 'panneau-episode',
        ligne: 109,
        nom: 'Plein écran, choisir un épisode',
        sur: `${PANNEAU} ${LIGNE}:not([aria-current])`,
        ...image(0),
    },
    {
        va: bouton('fullscreen_exit'),
        jusqua: bouton('fullscreen'),
        reveler: true,
    },
    { ferme: true },
];
/** Après les deux tours (un compte neuf devient le compte ouvert) : deux comptes neufs par geste, un par tour. */
const CONTINUER = {
    geste: 'chargement-continuer',
    ligne: 4,
    nom: 'Chargement d’un compte, continuer sans attendre',
    sur: '[data-test-id="aurora-loading-continue"]',
    parti: CHARGEMENT,
};
const ARRETER = {
    geste: 'chargement-annuler',
    ligne: 4,
    nom: 'Chargement d’un compte, l’arrêter',
    sur: '.aurora-loading__cancel',
    parti: CHARGEMENT,
};
const COMPTES = [
    { compte: 'mesure-1', tour: 1, ...CONTINUER },
    { compte: 'mesure-2', tour: 1, ...ARRETER },
    { compte: 'mesure-3', tour: 2, ...CONTINUER },
    { compte: 'mesure-4', tour: 2, ...ARRETER },
];
/** Une fois par passage : l'exe ne s'ouvre qu'une fois. */
const LANCEMENT = {
    geste: 'lancement-peint',
    ligne: 2,
    nom: 'Lancement, la page peinte',
};
/** Le chemin d'un compte neuf qui montre l'écran de chargement : la boîte d'IPTVnator, par « un fichier sur ce PC » ; la nôtre va droit à l'Accueil. */
const VERS_LA_BOITE = [
    { va: onglet('accounts'), jusqua: T('account-add') },
    { va: T('account-add'), jusqua: T('welcome-kind-m3u') },
    { va: T('welcome-kind-m3u'), jusqua: T('welcome-m3u-file') },
    { va: T('welcome-m3u-file'), jusqua: '.apd-method' },
];
const BOITE = 'app-add-playlist';
const GESTES = [LANCEMENT, CONTINUER, ARRETER, ...SUITE.filter((e) => e.geste)];
const NOMS = new Map(GESTES.map((g) => [g.geste, g.nom]));

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function connecter(port) {
    const { chromium } = require('@playwright/test');
    for (let i = 0; i < 240; i++) {
        const nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => null);
        if (nav) return nav;
        await pause(250);
    }
    throw new Error(`CDP ${port} jamais prêt (60 s)`);
}

/** Toucher le n-ième élément visible, hors du temps mesuré, puis attendre le repère. */
async function aller(page, va, jusqua, n = 0) {
    const pret = await page
        .waitForFunction(
            ({ va, n }) =>
                [...document.querySelectorAll(va)].filter(
                    (e) => e.getBoundingClientRect().width > 0
                )[n],
            { va, n },
            { timeout: 25000 }
        )
        .then(
            () => true,
            () => false
        );
    if (
        !pret &&
        (await page
            .locator(T('rail-more'))
            .first()
            .isVisible()
            .catch(() => false))
    ) {
        await page.locator(T('rail-more')).first().click();
        await pause(700);
    }
    await page.evaluate(
        ({ va, n }) => {
            const e = [...document.querySelectorAll(va)].filter(
                (x) => x.getBoundingClientRect().width > 0
            )[n];
            if (!e) throw new Error(`rien à toucher : ${va}`);
            e.click();
        },
        { va, n }
    );
    await voir(page, jusqua);
    await pause(1000);
}

const voir = (page, repere) =>
    page
        .locator(repere)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 })
        .catch(() => {
            throw new Error(`jamais venu : ${repere}`);
        });

async function reveler(page) {
    if (!(await page.evaluate(revelerDansLaPage))) await pause(150);
    await pause(350);
}

/** Amener la vidéo à cette seconde, puis la laisser jouer 2 s : c'est de là que l'app reprendra. Redit si la reprise de l'app la ramène avant. */
async function placer(page, seconde) {
    const arrivee = ({ s, a }) => {
        const v = document.querySelector(s);
        if (!v || v.readyState < 2 || v.seeking) return false;
        if (v.currentTime < a) v.currentTime = a;
        return v.currentTime > a + 2;
    };
    await page
        .waitForFunction(
            arrivee,
            { s: LECTEUR, a: seconde },
            { timeout: 25000, polling: 250 }
        )
        .catch(() => {
            throw new Error(`la vidéo n’avance pas après ${seconde} s`);
        });
}

/** Ce qu'on va toucher, amené au milieu de l'écran s'il n'y est pas : une fiche défile. Hors du temps mesuré. */
async function amener(page, sur) {
    const bouge = await page.evaluate((s) => {
        const e = [...document.querySelectorAll(s)].find(
            (x) => x.getBoundingClientRect().width > 0
        );
        const r = e?.getBoundingClientRect();
        if (!r || (r.top >= 0 && r.bottom <= innerHeight)) return false;
        e.scrollIntoView({ block: 'center', behavior: 'instant' });
        return true;
    }, sur);
    if (bouge) await pause(500);
}

async function fermer(page) {
    await reveler(page);
    await page.evaluate((s) => {
        const e = [...document.querySelectorAll(s)].find(
            (x) => x.getBoundingClientRect().width > 0
        );
        if (!e) throw new Error('pas de bouton pour fermer le lecteur');
        e.click();
    }, FERMER);
    await page
        .waitForFunction((s) => !document.querySelector(s), LECTEUR, {
            timeout: 15000,
        })
        .catch(() => {
            throw new Error('le lecteur ne se ferme pas');
        });
    await pause(1000);
}

/** Le menu ⋮ de la 1re carte qui a « Reprendre l'épisode » : une série seulement, et la vitrine a pu remettre le film devant elle. */
async function ouvrirMenu(page, points, repere) {
    const cartes = page.locator(points);
    for (let n = 0; n < (await cartes.count()); n++) {
        await cartes.nth(n).evaluate((e) => e.click());
        await pause(700);
        if (await page.locator(repere).first().isVisible()) return;
        await page.keyboard.press('Escape');
        await pause(500);
    }
    throw new Error('aucune carte de « Reprendre » ne propose l’épisode');
}

/**
 * Le rang de la carte à ouvrir. Dans Films, jamais un film que la vitrine montre : elle en tire trois pour tout le lancement, parmi les plus récents, que
 * la liste met aussi en tête ; ouverts et joués ici, il n'en restait parfois aucun de neuf au 2e tour (5-SONDE-LECTURE-VITRINE-TOUS-COMMENCES-F3).
 * L'app retient ses titres sous « compte::movie::numéro » (dashboard-hero-draw.ts:99) ; la carte, elle, ne dit que le titre du film. Lu sans ouvrir la
 * fiche : ouverte, l'app la garderait, et la vitrine la montrerait ensuite plus vite qu'à Hugo.
 */
async function rangDeLaCarte(page, e, tour, joues) {
    if (!e.horsVitrine) return e.carte ? tour - 1 : 0;
    const { cartes, vitrine } = await page.evaluate(async (s) => {
        const vitrine = [];
        for (const cle of JSON.parse(
            localStorage.getItem('aurora.dashboard-hero.shown') ?? '[]'
        )) {
            const m = /^(.+)::movie::(\d+)$/.exec(cle);
            const film =
                m &&
                (await window.electron.dbGetContentByXtreamId(
                    Number(m[2]),
                    m[1],
                    'movie'
                ));
            if (film?.title) vitrine.push(film.title);
        }
        const cartes = [...document.querySelectorAll(s)]
            .filter((x) => x.getBoundingClientRect().width > 0)
            .map((x) =>
                (
                    x.querySelector('img[alt]:not([alt=""])')?.alt ??
                    x.querySelector('.grid-row-name, .title')?.textContent ??
                    ''
                ).trim()
            );
        return { cartes, vitrine };
    }, e.va);
    // Sans son affiche, la carte n'écrit que le nom court : contenu dans un titre de la vitrine, il est écarté aussi.
    const n = cartes.findIndex(
        (nom) => nom && !joues.has(nom) && !vitrine.some((t) => t.includes(nom))
    );
    if (n < 0)
        throw new Error(
            `Films ne montre aucun film hors de la vitrine (${cartes.length} cartes, ${vitrine.length} films dans la vitrine, ${joues.size} déjà joués)`
        );
    joues.add(cartes[n]);
    return n;
}

/** Le compte et le film d'un lien de l'app (workspace-portal-navigation.ts:424) ; null : une série, ou un autre lien. */
function filmDuLien(lien) {
    const m = /\/xtreams\/([^/?#]+)\/vod\/[^/?#]+\/(\d+)(?:[?#]|$)/.exec(
        lien ?? ''
    );
    return m ? { compte: decodeURIComponent(m[1]), film: Number(m[2]) } : null;
}

/**
 * Montrer dans la vitrine un film que rien n'a commencé : ni Hugo dans sa copie, ni la suite (la liste des Films a pu ouvrir le même), ni le tour d'avant.
 * On part de la pastille d'après celle qui est montrée : chaque titre touché repart alors pour ses 6 s, il ne tourne pas sous le geste.
 */
async function montrerUnFilmNeuf(page, lus) {
    // Les images viennent une à une ; une place encore vide après 10 s le reste, on fait avec les titres montrés.
    await page
        .waitForFunction(
            (s) => !document.querySelector(s),
            '.hero__dot--waiting',
            { timeout: 10000 }
        )
        .catch(() => undefined);
    const pastilles = page.locator(PASTILLE);
    const combien = await pastilles.count();
    const montree = await page.evaluate(
        (s) =>
            [...document.querySelectorAll(s)].findIndex(
                (e) => e.getAttribute('aria-current') === 'true'
            ),
        PASTILLE
    );
    const ecartes = [];
    for (let i = 1; i <= combien; i++) {
        const n = (montree + i) % combien;
        await pastilles.nth(n).evaluate((e) => e.click());
        const venue = await page
            .waitForFunction(
                ({ s, n }) =>
                    document
                        .querySelectorAll(s)
                        [n]?.getAttribute('aria-current') === 'true',
                { s: PASTILLE, n },
                { timeout: 5000 }
            )
            .then(
                () => true,
                () => false
            );
        const titre = venue
            ? filmDuLien(
                  await page.evaluate(
                      (s) =>
                          document.querySelector(s)?.getAttribute('href') ??
                          null,
                      BOUTON_VITRINE
                  )
              )
            : null;
        if (!titre) {
            ecartes.push(venue ? 'une série' : 'une pastille jamais venue');
            continue;
        }
        if (lus.has(`${titre.compte}/${titre.film}`)) {
            ecartes.push(`${titre.film} lu au tour d’avant`);
            continue;
        }
        const commence = await page.evaluate(
            ({ compte, film }) =>
                window.electron.dbGetPlaybackPosition(compte, film, 'vod'),
            titre
        );
        if (commence) {
            ecartes.push(`${titre.film} déjà commencé`);
            continue;
        }
        lus.add(`${titre.compte}/${titre.film}`);
        return;
    }
    throw new Error(
        `la vitrine ne montre aucun film jamais commencé (${ecartes.join(', ') || 'aucune pastille'})`
    );
}

/** Un compte neuf, sur ce PC ; rend son numéro dans l'app, son écran de chargement tenu par le serveur. */
async function ajouterUnCompte(page, serveur, compte) {
    for (const e of VERS_LA_BOITE) await aller(page, e.va, e.jusqua);
    await page.locator('.apd-method', { hasText: 'Xtream' }).first().click();
    for (const [champ, valeur] of [
        ['title', compte],
        ['serverUrl', `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}`],
        ['username', compte],
        ['password', 'mesure'],
    ])
        await page.locator(`${BOITE} #${champ}`).fill(valeur);
    await page.locator(`${BOITE} button[mat-flat-button]`).first().click();
    await voir(page, CHARGEMENT);
    for (let i = 0; !(await serveur()).retenus.includes(compte); i++) {
        if (i === 60)
            throw new Error(
                `${compte} : ses séries n’ont jamais été demandées`
            );
        await pause(250);
    }
    await voir(page, ARRETER.sur);
    await pause(1000);
    const id = /\/xtreams\/([^/?#]+)/.exec(page.url())?.[1];
    if (!id) throw new Error(`${compte} : l’app ne l’a pas ouvert`);
    return decodeURIComponent(id);
}

/** La 1re image de la page, comptée depuis le départ de l'exe. Lu à la fin : PowerShell ne dérange aucun geste. pass.sh refuse deux Aurora. */
async function lancement(page) {
    const lu = await page.evaluate(() => ({
        peint:
            performance.timeOrigin +
            (performance.getEntriesByName('first-contentful-paint')[0]
                ?.startTime ?? NaN),
        sorte: performance.getEntriesByType('navigation')[0]?.type,
    }));
    const r = require('node:child_process').spawnSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '([DateTimeOffset](Get-Process Aurora | Sort-Object StartTime | Select-Object -First 1).StartTime).ToUnixTimeMilliseconds()',
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 20000 }
    );
    return jugerLancement(lu, Number.parseInt(r.stdout ?? '', 10));
}

function jugerLancement({ peint, sorte }, depart) {
    const ms = Math.round(peint - depart);
    const erreur = !Number.isFinite(peint)
        ? 'la page ne dit pas sa 1re image'
        : sorte !== 'navigate'
          ? `la page a été rechargée (${sorte})`
          : !Number.isFinite(depart)
            ? 'Windows ne dit pas le départ de l’exe'
            : ms <= 0 || ms > 60000
              ? `temps impossible : ${ms} ms`
              : '';
    return {
        ecran: LANCEMENT.geste,
        tour: 1,
        ligne: LANCEMENT.ligne,
        contenu: erreur ? null : ms,
        complet: null,
        longues: [],
        ...(erreur ? { erreur } : {}),
    };
}

async function mesurer(port, sortie, sansAnimations) {
    const base = `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}`;
    const serveur = async (lacher = '') =>
        (await fetch(`${base}/mesure?lacher=${lacher}`)).json();
    await fetch(`${base}/mesure?neuf=1`);
    const nav = await connecter(port);
    const resultat = { port, debut: new Date().toISOString(), etapes: [] };
    const noter = (r) => {
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
    };
    let code = 1;
    let page = null;
    try {
        for (let i = 0; i < 240 && !page; i++) {
            page = nav
                .contexts()[0]
                ?.pages()
                .find((p) => p.url().startsWith('file://'));
            if (!page) await pause(250);
        }
        if (!page) throw new Error('aucune page file:// de l’app');
        if (sansAnimations)
            await page.emulateMedia({ reducedMotion: 'reduce' });
        // Deuxième sûreté : un film demandé ailleurs que sur ce PC arrête tout. Son adresse ne s'écrit pas.
        let dehors = 0;
        const cdp = await page.context().newCDPSession(page);
        cdp.on('Network.requestWillBeSent', (e) => {
            if (
                /\/(movie|live|series)\/[^/]+\/[^/]+\/\d+\./.test(
                    e.request.url
                ) &&
                !e.request.url.startsWith(`${base}/`)
            )
                dehors++;
        });
        await cdp.send('Network.enable');
        const garder = () => {
            if (dehors)
                throw new Error(
                    'REFUS : un film est demandé hors de ce PC ; la mesure s’arrête'
                );
        };
        await page.waitForFunction(
            (s) =>
                document.querySelector(s) &&
                !document.querySelector('.aurora-intro'),
            '[data-test-id="bar-brand"]',
            { timeout: 60000 }
        );
        await pause(4000);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
            souris: matchMedia('(hover: hover) and (pointer: fine)').matches,
        }));
        console.log(JSON.stringify(resultat.vue));
        if (!resultat.vue.souris)
            throw new Error(
                'aucune souris annoncée : l’app montrerait le lecteur du téléphone'
            );

        const jouer = async (e, tour) => {
            if (e.sur) await amener(page, e.sur);
            const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (e.geste) noter({ ...r, tour, ligne: e.ligne });
            else if (r.erreur) throw new Error(`${e.passe} : ${r.erreur}`);
            if (e.geste && (tour === 1 || r.erreur))
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            await pause(700);
        };
        const lus = new Set();
        const joues = new Set();
        for (const tour of [1, 2])
            for (const e of SUITE) {
                garder();
                if (e.reveler) await reveler(page);
                if (e.va)
                    await aller(
                        page,
                        e.va,
                        e.jusqua,
                        await rangDeLaCarte(page, e, tour, joues)
                    );
                else if (e.menu) await ouvrirMenu(page, e.menu, e.jusqua);
                else if (e.vitrine) {
                    await montrerUnFilmNeuf(page, lus);
                    await pause(1000);
                } else if (e.attendre) await voir(page, e.attendre);
                else if (e.place) await placer(page, e.place);
                else if (e.ferme) await fermer(page);
                else await jouer(e, tour);
            }
        for (const { compte, tour, ...e } of COMPTES) {
            garder();
            const id = await ajouterUnCompte(page, serveur, compte);
            await jouer(e, tour);
            await serveur(compte);
            // « Continuer » laisse l'import finir derrière : le compte d'après n'attend pas dans sa file.
            for (let i = 0; e.geste === CONTINUER.geste; i++) {
                if (
                    (await page.evaluate(
                        (cle) => window.electron.dbGetAppState(cle),
                        `xtream-import-status:${id}:series`
                    )) === 'completed'
                )
                    break;
                if (i === 120)
                    throw new Error(`${compte} : son import ne finit pas`);
                await pause(250);
            }
            await pause(1500);
        }
        resultat.serveur = await serveur();
        garder();
        code = 0;
    } catch (x) {
        // Une étape perdue rend fausses toutes celles d'après : le passage s'arrête là, et se dit raté.
        const erreur = String(x.message).split('\n')[0].slice(0, 240);
        resultat.etapes.push({ ecran: 'arrêt', tour: 0, erreur });
        console.error('ERREUR', erreur);
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    if (page)
        noter(
            await lancement(page).catch((x) => ({
                ecran: LANCEMENT.geste,
                tour: 1,
                ligne: LANCEMENT.ligne,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }))
        );
    if (resultat.etapes.some((e) => e.erreur)) code = 1;
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = code;
    await (
        await nav.newBrowserCDPSession()
    )
        .send('Browser.close')
        .catch(() => undefined);
    process.exit();
}

// La 2e ligne sert à ../gestes-telechargement/sonde.cjs, sur le même banc.
module.exports = {
    rangDeLaCarte,
    montrerUnFilmNeuf,
    PASTILLE,
    BOUTON_VITRINE,
    SUITE,
    COMPTES,
    VERS_LA_BOITE,
    BOITE,
    GESTES,
    NOMS,
    jugerLancement,
    connecter,
    aller,
    voir,
    pause,
    T,
    onglet,
    icone,
    CARTE,
    ACCUEIL,
    EPISODE,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste')
        for (const g of GESTES)
            console.log(
                `${String(g.ligne).padStart(3)}  ${g.geste.padEnd(24)} ${g.nom}`
            );
    else if (
        !port ||
        !sortie ||
        !/^\d+$/.test(process.env.SPEED_PROVIDER_PORT ?? '')
    ) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port du faux fournisseur> node sonde.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else
        mesurer(port, sortie, option === '--sans-animations').catch(
            async (e) => {
                console.error('ERREUR', e.message);
                process.exitCode = 1;
                // L'exe resté ouvert ferait attendre pass.sh 60 s, puis refuser le passage d'après.
                const nav = await require('@playwright/test')
                    .chromium.connectOverCDP(`http://127.0.0.1:${port}`)
                    .catch(() => null);
                if (nav)
                    await (
                        await nav.newBrowserCDPSession()
                    )
                        .send('Browser.close')
                        .catch(() => undefined);
                process.exit(1);
            }
        );
}
