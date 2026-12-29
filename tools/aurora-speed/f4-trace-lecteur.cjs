// La 5, 22 déc. 2026 — 5-LECTEUR-GESTES-F5 : le temps des gestes courants du lecteur, dans L'EXE, sur le bureau caché, avec la copie du profil branchée
// sur un faux fournisseur de ce PC (lecteur-brancher.cjs, lecteur-serveur.cjs). Rien ne part chez le vrai, et sa place n'est pas prise.
// Les lignes de l'INVENTAIRE : 98 (pause, lecture), 99 (10 secondes, dans un film lu tel quel), 100 (un grand saut dans la barre), 101 (changer de son), 102 (les sous-titres), 103 (vitesse, qualité, format),
// 104 (les réglages), 105 (volume), 106 (plein écran, image dans l'image), 107 (les touches, montrer les commandes), 113 (le petit lecteur) ;
// en passant, 92 (du clic à l'image, la part de l'app seule) et 112 (fermer le lecteur).
// PAS ICI : 95, 97 et le son converti (gestes/relay-gestures) ; tenir le petit lecteur à la souris (images/) ; les commandes qui se cachent
// seules (2,5 s voulues, controls-visibility.ts:3) ; les 10 secondes du petit lecteur (le téléphone seul en a le bouton : à la 8).
//   node measure-lecteur.cjs <port de l'exe> <sortie.json> [--sans-animations]      le port du faux fournisseur : SPEED_PROVIDER_PORT
//   node measure-lecteur.cjs --liste
// Code 0 : tout est mesuré ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const {
    revelerDansLaPage,
    amenerDansLaPage,
    gesteDansLaPage,
    fichierDansLaPage,
} = require('./lecteur-dans-la-page.cjs');
const T = (id) => `[data-test-id="${id}"], [data-testid="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const icone = (nom) => `mat-icon[data-mat-icon-name="${nom}"]`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const LECTEUR = 'app-web-player-view video';
const LIRE = T('vod-primary-action');
const JOUER = '[data-test-id="player-controls-play"]';
const REGLAGES = '[data-test-id="player-controls-settings-button"]';
const PANNEAU = '[data-test-id="player-controls-settings-panel"]';
const VOLUME = '.player-controls__volume';
const CURSEUR = `${VOLUME} .player-controls__slider--inline`;
const BARRE = 'app-player-timeline .player-controls__slider--timeline';
const DECALAGE = '[data-test-id="player-controls-subtitle-delay"]';
const MINI = '[data-testid="mini-desktop"]';
const ACCUEIL = T('bar-brand');
const groupe = (nom) => `${PANNEAU} [data-group="${nom}"]`;
const bouton = (nom) => `.player-controls__bar button:has(${icone(nom)})`;
const AUTRE_SON = `${groupe('audio')} [role="radio"][aria-checked="false"]`;
const touche = (key, code) => ({ key, code });
const ESPACE = touche(' ', 'Space');

/**
 * Le témoin commun aux sondes de la série 5 (la 4, fenetre-4-travail/serie-5/gestes-temoin.cjs ; essai.cjs vérifie que c'est le même) : une page des
 * Réglages qu'on ouvre, hors du lecteur. Pris parmi les gestes du lecteur, une lenteur de tout le lecteur le toucherait aussi et se lirait « machine chargée ».
 */
const TEMOIN = {
    geste: 'reglages-page',
    ligne: 141,
    nom: 'Réglages, ouvrir la page Général',
    sur: '[data-test-id="settings-section-general"]',
    vu: '[data-test-id="settings-open-overview"]',
    libre: true,
};

/** { va, jusqua } : y aller, pas mesuré. Sinon un geste ; `nom` : ce que Hugo lira si son plafond tombe (jamais de « : »). `libre` : les commandes ne sont pas montrées avant. */
const SUITE = [
    {
        va: '[data-test-id="bar-settings"]',
        jusqua: '[data-test-id="settings-overview-summary"]',
    },
    TEMOIN,
    { film: 'mp4', carte: 0 },
    {
        geste: 'film-ouvrir',
        ligne: 92,
        nom: 'du clic à l’image (la part de l’app)',
        sur: LIRE,
        media: 'joue',
        vu: LECTEUR,
        libre: true,
        delai: 25000,
    },
    { lit: 2 },
    { cache: true },
    {
        geste: 'commandes-montrer',
        ligne: 107,
        nom: 'montrer les commandes',
        par: 'souris',
        vu: '.player-controls__bar--visible',
        libre: true,
    },
    {
        geste: 'pause',
        ligne: 98,
        nom: 'pause au bouton',
        sur: JOUER,
        media: 'arrete',
        vu: `${JOUER} ${icone('play_arrow')}`,
    },
    {
        geste: 'lecture',
        ligne: 98,
        nom: 'lecture au bouton',
        sur: JOUER,
        media: 'joue',
        vu: `${JOUER} ${icone('pause')}`,
    },
    {
        geste: 'pause-image',
        ligne: 98,
        nom: 'pause d’un clic sur l’image',
        par: 'image',
        media: 'arrete',
    },
    {
        geste: 'lecture-image',
        ligne: 98,
        nom: 'lecture d’un clic sur l’image',
        par: 'image',
        media: 'joue',
    },
    {
        geste: 'touche-pause',
        ligne: 107,
        nom: 'pause à la barre d’espace',
        touche: ESPACE,
        media: 'arrete',
    },
    {
        geste: 'touche-lecture',
        ligne: 107,
        nom: 'lecture à la barre d’espace',
        touche: ESPACE,
        media: 'joue',
    },
    {
        geste: 'avancer-10',
        ligne: 99,
        nom: 'avancer de 10 secondes',
        sur: bouton('forward_10'),
        media: 'place',
    },
    {
        geste: 'reculer-10',
        ligne: 99,
        nom: 'reculer de 10 secondes',
        sur: bouton('replay_10'),
        media: 'place',
    },
    {
        geste: 'touche-avancer',
        ligne: 107,
        nom: 'avancer à la flèche',
        touche: touche('ArrowRight', 'ArrowRight'),
        media: 'place',
    },
    {
        geste: 'touche-reculer',
        ligne: 107,
        nom: 'reculer à la flèche',
        touche: touche('ArrowLeft', 'ArrowLeft'),
        media: 'place',
    },
    // Le film fait 5 min et sa fin n'est pas encore chargée : le lecteur redemande le fichier à cet endroit, comme pour une heure plus loin.
    {
        geste: 'grand-saut',
        ligne: 100,
        nom: 'un grand saut dans la barre',
        sur: BARRE,
        par: 'curseur',
        valeur: 240,
        lacher: true,
        media: 'place',
    },
    {
        geste: 'grand-saut-retour',
        ligne: 100,
        nom: 'revenir en arrière dans la barre',
        sur: BARRE,
        par: 'curseur',
        valeur: 20,
        lacher: true,
        media: 'place',
    },
    {
        geste: 'muet',
        ligne: 105,
        nom: 'couper le son',
        sur: `${VOLUME} > button`,
        media: 'son',
        vu: `${VOLUME} ${icone('volume_off')}`,
    },
    {
        geste: 'muet-retour',
        ligne: 105,
        nom: 'remettre le son',
        sur: `${VOLUME} > button`,
        media: 'son',
        parti: `${VOLUME} ${icone('volume_off')}`,
    },
    {
        geste: 'volume',
        ligne: 105,
        nom: 'baisser le volume au curseur',
        sur: CURSEUR,
        par: 'curseur',
        valeur: 0.4,
        media: 'son',
        vu: `${VOLUME} ${icone('volume_down')}`,
    },
    {
        geste: 'volume-retour',
        ligne: 105,
        nom: 'remonter le volume au curseur',
        sur: CURSEUR,
        par: 'curseur',
        valeur: 1,
        media: 'son',
        vu: `${VOLUME} ${icone('volume_up')}`,
    },
    {
        geste: 'touche-volume',
        ligne: 107,
        nom: 'baisser le volume à la flèche',
        touche: touche('ArrowDown', 'ArrowDown'),
        media: 'son',
    },
    {
        geste: 'touche-volume-retour',
        ligne: 107,
        nom: 'remonter le volume à la flèche',
        touche: touche('ArrowUp', 'ArrowUp'),
        media: 'son',
    },
    {
        geste: 'touche-muet',
        ligne: 107,
        nom: 'couper le son à la touche M',
        touche: touche('m', 'KeyM'),
        media: 'son',
    },
    {
        geste: 'touche-muet-retour',
        ligne: 107,
        nom: 'remettre le son à la touche M',
        touche: touche('m', 'KeyM'),
        media: 'son',
    },
    {
        geste: 'reglages-ouvrir',
        ligne: 104,
        nom: 'ouvrir les réglages',
        sur: REGLAGES,
        vu: PANNEAU,
    },
    {
        geste: 'vitesse',
        ligne: 103,
        nom: 'changer la vitesse',
        sur: `${groupe('speed')} [role="radio"][aria-checked="false"]:nth-last-child(2)`,
        media: 'vitesse',
        coche: true,
    },
    {
        geste: 'vitesse-retour',
        ligne: 103,
        nom: 'revenir à la vitesse normale',
        sur: `${groupe('speed')} .player-settings__seg-item--default`,
        media: 'vitesse',
        coche: true,
    },
    {
        geste: 'format',
        ligne: 103,
        nom: 'changer le format de l’image',
        sur: `${groupe('aspect')} [role="radio"][aria-checked="false"]:last-child`,
        media: 'forme',
        coche: true,
    },
    {
        geste: 'format-retour',
        ligne: 103,
        nom: 'revenir au format d’origine',
        sur: `${groupe('aspect')} .player-settings__seg-item--default`,
        media: 'forme',
        coche: true,
    },
    {
        geste: 'son',
        ligne: 101,
        nom: 'changer de son',
        sur: AUTRE_SON,
        media: 'piste',
        coche: true,
    },
    {
        geste: 'son-retour',
        ligne: 101,
        nom: 'revenir au premier son',
        sur: AUTRE_SON,
        media: 'piste',
        coche: true,
    },
    {
        geste: 'sous-titres-charger',
        ligne: 102,
        nom: 'charger un fichier de sous-titres',
        sur: '[data-test-id="player-controls-load-subtitle"]',
        media: 'sousTitre',
        vu: DECALAGE,
    },
    {
        geste: 'sous-titres-decaler',
        ligne: 102,
        nom: 'décaler les sous-titres',
        sur: `${DECALAGE} button:has(${icone('add')})`,
        media: 'sousTitre',
    },
    {
        geste: 'sous-titres-couper',
        ligne: 102,
        nom: 'couper les sous-titres',
        sur: `${groupe('subtitles')} .player-settings__option--default`,
        media: 'sansSousTitre',
        coche: true,
    },
    {
        geste: 'sous-titres-choisir',
        ligne: 102,
        nom: 'choisir des sous-titres',
        sur: `${groupe('subtitles')} [role="radio"][aria-checked="false"]`,
        media: 'sousTitre',
        coche: true,
    },
    {
        geste: 'reglages-fermer',
        ligne: 104,
        nom: 'fermer les réglages',
        sur: REGLAGES,
        parti: PANNEAU,
    },
    {
        geste: 'format-bouton',
        ligne: 103,
        nom: 'changer le format au bouton',
        sur: '[data-test-id="player-controls-picture-format"]',
        media: 'forme',
    },
    {
        geste: 'touche-format',
        ligne: 107,
        nom: 'changer le format à la touche Z',
        touche: touche('z', 'KeyZ'),
        media: 'forme',
    },
    {
        geste: 'plein-ecran',
        ligne: 106,
        nom: 'passer en plein écran',
        sur: bouton('fullscreen'),
        media: 'plein',
        vu: bouton('fullscreen_exit'),
    },
    {
        geste: 'plein-ecran-sortir',
        ligne: 106,
        nom: 'sortir du plein écran',
        sur: bouton('fullscreen_exit'),
        media: 'plein',
        vu: bouton('fullscreen'),
    },
    {
        geste: 'touche-plein',
        ligne: 107,
        nom: 'passer en plein écran à la touche F',
        touche: touche('f', 'KeyF'),
        media: 'plein',
    },
    {
        geste: 'touche-plein-sortir',
        ligne: 107,
        nom: 'sortir du plein écran à la touche F',
        touche: touche('f', 'KeyF'),
        media: 'plein',
    },
    {
        geste: 'image-dans-image',
        ligne: 106,
        nom: 'ouvrir l’image dans l’image',
        sur: bouton('picture_in_picture'),
        media: 'fenetre',
        facultatif: true,
    },
    {
        geste: 'image-dans-image-sortir',
        ligne: 106,
        nom: 'fermer l’image dans l’image',
        sur: bouton('picture_in_picture_alt'),
        media: 'fenetre',
        facultatif: true,
    },
    {
        geste: 'mini-ouvrir',
        ligne: 113,
        nom: 'ouvrir le petit lecteur',
        sur: ACCUEIL,
        vu: MINI,
        libre: true,
    },
    {
        geste: 'mini-pause',
        ligne: 113,
        nom: 'pause du petit lecteur',
        sur: '[data-testid="mini-toggle"]',
        media: 'arrete',
        libre: true,
    },
    {
        geste: 'mini-lecture',
        ligne: 113,
        nom: 'lecture du petit lecteur',
        sur: '[data-testid="mini-toggle"]',
        media: 'joue',
        libre: true,
    },
    {
        geste: 'mini-deplacer',
        ligne: 113,
        nom: 'déplacer le petit lecteur',
        sur: MINI,
        glisse: [-160, -90],
        libre: true,
        neuf: true,
    },
    {
        geste: 'mini-agrandir',
        ligne: 113,
        nom: 'agrandir le petit lecteur',
        sur: '[data-testid="mini-expand"]',
        parti: MINI,
        vu: LECTEUR,
        libre: true,
    },
    { va: ACCUEIL, jusqua: MINI },
    {
        geste: 'mini-fermer',
        ligne: 113,
        nom: 'fermer le petit lecteur',
        sur: '[data-testid="mini-close"]',
        parti: MINI,
        media: 'aucune',
        libre: true,
    },
    // Le même film en deux qualités : seul un flux HLS en propose.
    { film: 'm3u8', carte: 1 },
    { va: LIRE, jusqua: LECTEUR },
    { lit: 2 },
    { va: REGLAGES, jusqua: groupe('quality'), reveler: true },
    {
        geste: 'qualite',
        ligne: 103,
        nom: 'changer la qualité',
        sur: `${groupe('quality')} [role="radio"][aria-checked="false"]`,
        coche: true,
        autreNiveau: true,
        puisHauteur: true,
    },
    {
        geste: 'qualite-auto',
        ligne: 103,
        nom: 'revenir à la qualité automatique',
        sur: `${groupe('quality')} .player-settings__option--default`,
        coche: true,
    },
    { va: REGLAGES, jusqua: JOUER },
    // « Copier le lien » (ligne 115, la 1) : le message en bas de l’écran. « Envoyer à la télé », sur la même ligne, est en pause.
    {
        geste: 'copier-lien',
        ligne: 115,
        nom: 'copier le lien',
        sur: `.player-shell__actions button:has(${icone('content_copy')})`,
        vu: 'mat-snack-bar-container',
    },
    {
        geste: 'lecteur-fermer',
        ligne: 112,
        nom: 'le fermer',
        sur: `.player-shell__actions button:has(${icone('close')})`,
        media: 'aucune',
        vu: LIRE,
    },
];
const GESTES = SUITE.filter((e) => e.geste);
/** L'image de l'autre qualité se juge à part : elle dépend du morceau suivant du film, pas du bouton. */
const IMAGE_QUALITE = {
    geste: 'qualite-image',
    ligne: 103,
    nom: 'l’image de l’autre qualité',
};
const NOMS = new Map(
    [...GESTES, IMAGE_QUALITE].map((g) => [
        g.geste,
        g === TEMOIN ? g.nom : `Lecteur, ${g.nom}`,
    ])
);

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
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    await pause(1000);
}

/** Avant le temps mesuré : les commandes montrées, puis ce qu'on va toucher amené à l'écran. */
async function preparer(page, e) {
    if (!e.libre && !e.va) e.reveler = true;
    if (e.reveler) {
        if (!(await page.evaluate(revelerDansLaPage))) await pause(150);
        await pause(350);
    }
    if (e.sur && (await page.evaluate(amenerDansLaPage, e.sur)))
        await pause(400);
}


/** LA TRACE (la 4, 29 déc. 2026) : la répétition au repos, les clics, la vidéo posée, ses évènements, sa première image, les tâches longues. */
function tracerDansLaPage() {
    const lignes = [];
    const longues = [];
    window.__traceF4 = {
        debut: Math.round(performance.now()),
        lignes,
        longues,
        origine: performance.timeOrigin,
    };
    const dire = (quoi, t = performance.now()) => {
        if (lignes.length < 600) lignes.push([Math.round(t), quoi]);
    };
    const repetition = (e) =>
        `repetition ${e.querySelector('app-player-controls, video') ? 'lecteur' : (e.firstElementChild?.localName ?? 'vide')}`;
    new MutationObserver((tous) => {
        for (const { addedNodes, removedNodes } of tous) {
            for (const n of removedNodes)
                if (n.nodeType === 1 && n.matches('[data-rehearsal]'))
                    dire(`${repetition(n)} ôtée`);
            for (const n of addedNodes) {
                if (n.nodeType !== 1) continue;
                if (n.matches('[data-rehearsal]'))
                    dire(`${repetition(n)} posée`);
                else if (
                    !n.closest('[data-rehearsal]') &&
                    (n.matches('video') || n.querySelector('video'))
                )
                    dire('vidéo posée');
            }
        }
    }).observe(document, { childList: true, subtree: true });
    addEventListener(
        'click',
        (e) => {
            const x = e.target.closest?.('[data-test-id], [data-testid]');
            dire(
                `clic ${x?.dataset.testId ?? x?.dataset.testid ?? e.target.localName}`,
                e.timeStamp
            );
        },
        true
    );
    for (const quoi of [
        'loadstart',
        'loadedmetadata',
        'loadeddata',
        'canplay',
        'play',
        'playing',
    ])
        document.addEventListener(
            quoi,
            (e) => {
                if (e.target.localName !== 'video') return;
                dire(quoi, e.timeStamp);
                if (quoi === 'loadstart')
                    e.target.requestVideoFrameCallback((t, m) => {
                        dire('image dite', t);
                        dire('image présentée', m.presentationTime);
                    });
            },
            true
        );
    new PerformanceObserver((l) => {
        for (const e of l.getEntries())
            if (longues.length < 400)
                longues.push([Math.round(e.startTime), Math.round(e.duration)]);
    }).observe({ type: 'longtask', buffered: true });
}

function gesteTemoin({
    geste,
    sur,
    par,
    touche,
    valeur,
    lacher,
    media,
    vu,
    parti,
    coche,
    glisse,
    autreNiveau,
    puisHauteur,
    delai,
}) {
    const place = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        return (
            r.width > 0 &&
            r.height > 0 &&
            r.bottom > 0 &&
            r.top < innerHeight &&
            r.right > 0 &&
            r.left < innerWidth
        );
    };
    const vis = (e) => {
        if (!place(e)) return false;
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
    const voir = (sel) => [...document.querySelectorAll(sel)].some(vis);
    // La même balise passe du grand lecteur au petit : elle se relit à chaque image.
    const lire = () => document.querySelector('app-web-player-view video');
    const pisteDe = (v) =>
        [...(v.audioTracks ?? [])].findIndex((p) => p.enabled);
    // Les sous-titres montrés : leur nom et la seconde de leur première ligne (un décalage la bouge). Rien : ''.
    const sousTitreDe = (v) =>
        [...(v?.textTracks ?? [])]
            .filter((p) => p.mode === 'showing')
            .map((p) => `${p.label}@${p.cues?.[0]?.startTime ?? '-'}`)
            .join(' ');
    const ligneMontree = (v) =>
        [...(v?.textTracks ?? [])].some(
            (p) => p.mode === 'showing' && p.activeCues?.length > 0
        );
    const etat = (v) => ({
        sousTitre: sousTitreDe(v),
        pause: v?.paused,
        vitesse: v?.playbackRate,
        volume: v?.volume,
        muet: v?.muted,
        piste: v ? pisteDe(v) : null,
        place: v?.currentTime,
        forme: v?.dataset.pictureFormat ?? '',
        hauteur: v?.videoHeight,
        plein: !!document.fullscreenElement,
        fenetre: !!document.pictureInPictureElement,
    });
    const v0 = lire();
    const avant = etat(v0);
    // Les images que la vidéo présente APRÈS le geste : combien, et la seconde du film de la dernière.
    let images = 0;
    let seconde = null;
    let suivie = null;
    let fini = false;
    const temoin = { branchee: [], images: [], tot: [], tours: [] };
    const auDepart = (ev) => {
        if (ev.target !== lire()) return;
        temoin.loadstart ??= performance.now();
        ev.target.requestVideoFrameCallback((_, m) =>
            temoin.tot.push([
                performance.now(),
                m.presentationTime,
                m.presentedFrames,
                m.mediaTime,
            ])
        );
    };
    document.addEventListener('loadstart', auDepart, true);
    const suivre = (v) => {
        if (!v || v === suivie) return;
        suivie = v;
        temoin.branchee.push(performance.now());
        const une = (_, m) => {
            images++;
            if (temoin.images.length < 4)
                temoin.images.push([
                    performance.now(),
                    m.presentationTime,
                    m.presentedFrames,
                    m.mediaTime,
                ]);
            seconde = m.mediaTime;
            if (!fini && v === suivie) v.requestVideoFrameCallback(une);
        };
        v.requestVideoFrameCallback(une);
    };
    const MEDIA = {
        arrete: (v) => !!v && v.paused,
        joue: (v) => !!v && !v.paused && images > 0,
        vitesse: (v) => !!v && v.playbackRate !== avant.vitesse,
        son: (v) =>
            !!v && (v.volume !== avant.volume || v.muted !== avant.muet),
        piste: (v) => !!v && pisteDe(v) >= 0 && pisteDe(v) !== avant.piste,
        // Une image de l'autre endroit est à l'écran : 4 s au moins d'écart, plus rien ne cherche.
        place: (v) =>
            !!v &&
            !v.seeking &&
            seconde !== null &&
            Math.abs(seconde - avant.place) >= 4,
        // D'autres sous-titres, ou les mêmes décalés, une ligne à l'écran ; coupés : plus aucun.
        sousTitre: (v) =>
            !!v && sousTitreDe(v) !== avant.sousTitre && ligneMontree(v),
        sansSousTitre: (v) =>
            !!v && avant.sousTitre !== '' && sousTitreDe(v) === '',
        forme: (v) => !!v && (v.dataset.pictureFormat ?? '') !== avant.forme,
        plein: () => !!document.fullscreenElement !== avant.plein,
        fenetre: () => !!document.pictureInPictureElement !== avant.fenetre,
        aucune: (v) => !v,
    };
    if (media && !MEDIA[media])
        return Promise.resolve({
            ecran: geste,
            erreur: `effet inconnu : ${media}`,
        });
    let element = null;
    if (sur) {
        let tous = [...document.querySelectorAll(sur)].filter(place);
        // Une autre qualité que celle qui joue : l'app choisit seule celle du départ.
        if (autreNiveau)
            tous = tous.filter(
                (e) => !e.textContent.includes(String(avant.hauteur))
            );
        element = tous[0] ?? null;
        if (!element)
            return Promise.resolve({
                ecran: geste,
                absent: true,
                erreur: `rien à toucher : ${sur}`,
            });
        if (element.disabled)
            return Promise.resolve({ ecran: geste, erreur: `inerte : ${sur}` });
    }
    if (coche && element.getAttribute('aria-checked') !== 'false')
        return Promise.resolve({
            ecran: geste,
            erreur: 'déjà cochée avant le geste',
        });
    const gauche = element?.getBoundingClientRect().left;
    const fait = () =>
        (!glisse ||
            (element.isConnected &&
                Math.abs(element.getBoundingClientRect().left - gauche) >=
                    Math.abs(glisse[0]) / 2)) &&
        (!media || MEDIA[media](lire())) &&
        (!vu || voir(vu)) &&
        (!parti || !voir(parti)) &&
        // Une option recréée garde son texte : l'élément touché peut avoir quitté la page.
        (!coche ||
            element.getAttribute('aria-checked') === 'true' ||
            (!element.isConnected &&
                [
                    ...document.querySelectorAll(
                        '[role="radio"][aria-checked="true"]'
                    ),
                ].some(
                    (e) => e.textContent.trim() === element.textContent.trim()
                )));
    if (fait())
        return Promise.resolve({
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        });
    suivre(v0);

    const LECTEUR =
        'app-web-player-view, app-player-controls, [data-testid="mini-desktop"], app-portal-inline-player';
    // La barre du temps glisse tant que le film avance : ce n'est pas l'effet du geste.
    const TOUJOURS = 'app-player-timeline, .mini-desk__progress';
    const anime = () =>
        document.getAnimations().some((a) => {
            const e = a.effect?.target;
            return (
                a.playState === 'running' &&
                e &&
                a.effect.getComputedTiming().endTime !== Infinity &&
                e.closest(LECTEUR) &&
                !e.closest(TOUJOURS)
            );
        });
    return new Promise((fin) => {
        const r = {
            ecran: geste,
            contenu: null,
            apresImage: null,
            complet: null,
            longues: [],
        };
        let t0 = 0;
        let bouge = null;
        const ms = () => performance.now() - t0;
        const blocages = new PerformanceObserver((l) => {
            for (const e of l.getEntries())
                if (e.startTime + e.duration > t0)
                    r.longues.push(Math.round(e.duration));
        });
        blocages.observe({ entryTypes: ['longtask'] });
        let lacher2 = null;
        const finir = (erreur) => {
            fini = true;
            lacher2?.();
            blocages.disconnect();
            document.removeEventListener('loadstart', auDepart, true);
            const depuis = (x) => Math.round(x - t0);
            const image = ([quand, presentee, numero, film]) =>
                `${depuis(quand)}(${depuis(presentee)}, n° ${numero}, ${Math.round(film * 1000)})`;
            r.temoin = [
                `branchée ${temoin.branchee.map(depuis).join('+')}`,
                `loadstart ${depuis(temoin.loadstart ?? NaN)}`,
                `corrigé ${temoin.corrige}`,
                `contenu ${r.contenu}`,
                `images ${temoin.images.map(image).join(' ')}`,
                `tôt ${temoin.tot.map(image).join(' ')}`,
                `tours ${temoin.tours.join(' ')}`,
            ].join(' ; ');
            if (erreur) r.erreur = erreur;
            fin(r);
        };
        const tour = () => {
            const t = ms();
            suivre(lire());
            if (r.contenu === null) {
                const v = lire();
                const vue = !vu || voir(vu);
                if (v && temoin.tours.length < 10)
                    temoin.tours.push(
                        `${Math.round(t)}${v.paused ? 'p' : ''}${vue ? '' : 'c'}:${images}/${temoin.tot.length}`
                    );
                if (v && !v.paused && vue && temoin.tot.length)
                    temoin.corrige ??= Math.round(t);
                if (fait()) {
                    bouge = r.contenu = Math.round(t);
                    const canal = new MessageChannel();
                    canal.port1.onmessage = () =>
                        (r.apresImage = Math.round(ms()));
                    canal.port2.postMessage(0);
                } else if (t > (delai ?? 8000))
                    return finir(
                        `l’effet attendu n’est jamais venu (${(delai ?? 8000) / 1000} s)`
                    );
            } else {
                if (
                    puisHauteur &&
                    r.hauteur === undefined &&
                    lire()?.videoHeight !== avant.hauteur
                )
                    r.hauteur = Math.round(t);
                if (anime()) bouge = Math.round(t);
                const calme = t - bouge > 400;
                if (calme && r.complet === null) r.complet = bouge;
                if (puisHauteur && r.hauteur === undefined) {
                    if (t > 15000)
                        return finir(
                            'l’image n’a pas changé de qualité (15 s)'
                        );
                } else if (
                    (calme && r.apresImage !== null) ||
                    t > r.contenu + 4000
                )
                    return finir();
            }
            requestAnimationFrame(tour);
        };
        const souris = (nom, x, y, plus = {}) =>
            new PointerEvent(nom, {
                bubbles: true,
                composed: true,
                cancelable: true,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                clientX: x,
                clientY: y,
                ...plus,
            });
        const b = v0?.getBoundingClientRect();
        const [x, y] = b
            ? [b.left + b.width / 2, b.top + b.height / 3]
            : [0, 0];
        const dessous =
            par === 'image' || par === 'souris'
                ? document.elementFromPoint(x, y)
                : null;
        if (
            (par === 'image' || par === 'souris') &&
            !v0?.closest('app-web-player-view')?.contains(dessous)
        )
            return finir('quelque chose couvre l’image');
        t0 = performance.now();
        if (glisse) {
            const e = element.getBoundingClientRect();
            const [gx, gy] = [e.left + e.width / 2, e.top + e.height / 4];
            const tenir = (nom, d, plus) =>
                element.dispatchEvent(
                    souris(nom, gx + d * glisse[0], gy + d * glisse[1], plus)
                );
            tenir('pointerdown', 0, { button: 0, buttons: 1 });
            tenir('pointermove', 1, { button: -1, buttons: 1 });
            lacher2 = () => tenir('pointerup', 1, { button: 0 });
        } else if (touche)
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    ...touche,
                    bubbles: true,
                    composed: true,
                    cancelable: true,
                })
            );
        else if (par === 'souris')
            dessous.dispatchEvent(souris('pointermove', x, y, { button: -1 }));
        else if (par === 'image') {
            dessous.dispatchEvent(
                souris('pointerdown', x, y, { button: 0, buttons: 1 })
            );
            dessous.dispatchEvent(souris('pointerup', x, y, { button: 0 }));
            dessous.dispatchEvent(
                souris('click', x, y, { button: 0, detail: 1 })
            );
        } else if (par === 'curseur') {
            element.value = String(valeur);
            element.dispatchEvent(new Event('input', { bubbles: true }));
            // La barre du temps ne saute qu'au lâcher.
            if (lacher)
                element.dispatchEvent(new Event('change', { bubbles: true }));
        } else element.click();
        if (touche)
            document.body.dispatchEvent(
                new KeyboardEvent('keyup', {
                    ...touche,
                    bubbles: true,
                    composed: true,
                    cancelable: true,
                })
            );
        requestAnimationFrame(tour);
    });
}

/** Le témoin, le premier film ouvert, deux secondes de lecture, puis le lecteur fermé. */
const SUITE_TRACE = [
    ...SUITE.slice(0, 5),
    SUITE.find((e) => e.geste === 'lecteur-fermer'),
];

async function mesurer(port, sortie, sansAnimations) {
    const base = `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}`;
    const serveur = async (extension = '') =>
        (await fetch(`${base}/mesure?barres=1&extension=${extension}`)).json();
    await serveur();
    const nav = await connecter(port);
    const resultat = { port, debut: new Date().toISOString(), etapes: [] };
    let code = 1;
    try {
        let page = null;
        for (let i = 0; i < 240 && !page; i++) {
            page = nav
                .contexts()[0]
                ?.pages()
                .find((p) => p.url().startsWith('file://'));
            if (!page) await pause(250);
        }
        if (!page) throw new Error('aucune page file:// de l’app');
        await page.evaluate(tracerDansLaPage);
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
        const films = new Map();
        resultat.films = [];
        cdp.on('Network.requestWillBeSent', (e) => {
            if (!/\/movie\//.test(e.request.url)) return;
            const film = { demande: e.wallTime * 1000 };
            films.set(e.requestId, { ecart: e.wallTime - e.timestamp, film });
            resultat.films.push(film);
        });
        const heure = (quoi) => (e) => {
            const x = films.get(e.requestId);
            if (x && x.film[quoi] === undefined)
                x.film[quoi] = (e.timestamp + x.ecart) * 1000;
        };
        cdp.on('Network.responseReceived', heure('reponse'));
        cdp.on('Network.dataReceived', heure('donnee'));
        await cdp.send('Network.enable');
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
        // Le presse-papiers du PC reste celui de Hugo : l’app croit copier, rien ne s’écrit (le message vient du clic, pas de la copie).
        await page.evaluate(() => {
            document.execCommand = () => false;
        });
        await page.evaluate(fichierDansLaPage);
        if (!resultat.vue.souris)
            throw new Error(
                'aucune souris annoncée : l’app montrerait le lecteur du téléphone'
            );

        const noter = (r) => {
            resultat.etapes.push(r);
            console.log(JSON.stringify(r));
        };
        for (const tour of [1, 2])
            for (const e of SUITE_TRACE) {
                if (dehors)
                    throw new Error(
                        'REFUS : un film est demandé hors de ce PC ; la mesure s’arrête'
                    );
                if (e.film) {
                    await serveur(e.film);
                    await aller(page, ACCUEIL, '.rails-page');
                    await aller(page, onglet('movies'), CARTE);
                    await aller(page, CARTE, LIRE, e.carte);
                    await pause(1500);
                    continue;
                }
                if (e.lit) {
                    const depart = await page.evaluate(
                        (s) => document.querySelector(s)?.currentTime ?? 0,
                        LECTEUR
                    );
                    await page
                        .waitForFunction(
                            ({ s, jusque }) =>
                                document.querySelector(s)?.currentTime > jusque,
                            { s: LECTEUR, jusque: depart + e.lit },
                            { timeout: 25000 }
                        )
                        .catch(() => {
                            throw new Error('le film de ce PC n’avance pas');
                        });
                    continue;
                }
                if (e.cache) {
                    await page
                        .waitForFunction(
                            () =>
                                document.querySelector(
                                    '.player-controls__bar'
                                ) &&
                                !document.querySelector(
                                    '.player-controls__bar--visible'
                                ),
                            null,
                            { timeout: 10000 }
                        )
                        .catch(() => {
                            throw new Error('les commandes ne se cachent pas');
                        });
                    await pause(500);
                    continue;
                }
                await preparer(page, e);
                if (e.va) {
                    await aller(page, e.va, e.jusqua);
                    continue;
                }
                const r = await page
                    .evaluate(e.geste === 'film-ouvrir' ? gesteTemoin : gesteDansLaPage, e)
                    .catch((x) => ({
                        ecran: e.geste,
                        erreur: String(x.message).split('\n')[0].slice(0, 200),
                    }));
                if (r.absent && e.facultatif) {
                    delete r.erreur;
                    r.passe = 'absent ici';
                }
                if (r.erreur && e.neuf) {
                    r.passe = `geste neuf, pas joué : ${r.erreur}`;
                    delete r.erreur;
                }
                noter({ ...r, tour, ligne: e.ligne });
                if (e.puisHauteur)
                    noter({
                        ecran: IMAGE_QUALITE.geste,
                        tour,
                        ligne: IMAGE_QUALITE.ligne,
                        contenu: r.hauteur ?? null,
                        apresImage: r.hauteur ?? null,
                        complet: null,
                        ...(r.hauteur
                            ? {}
                            : { erreur: r.erreur ?? 'pas de temps' }),
                    });
                if (
                    tour === 1 &&
                    (r.erreur ||
                        [
                            'commandes-montrer',
                            'reglages-ouvrir',
                            'plein-ecran',
                            'mini-ouvrir',
                            'qualite',
                        ].includes(e.geste))
                )
                    await page
                        .screenshot({
                            path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                        })
                        .catch(() => undefined);
                await pause(500);
            }
        resultat.serveur = await serveur();
        if (dehors)
            throw new Error('REFUS : un film est demandé hors de ce PC');
        code = resultat.etapes.some((e) => e.erreur) ? 1 : 0;
    } catch (x) {
        // Une étape perdue rend fausses toutes celles d'après : le passage s'arrête là, et se dit raté.
        const erreur = String(x.message).split('\n')[0].slice(0, 240);
        resultat.etapes.push({ ecran: 'arrêt', tour: 0, erreur });
        console.error('ERREUR', erreur);
        const page = nav.contexts()[0]?.pages()[0];
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    resultat.trace = await nav
        .contexts()[0]
        ?.pages()[0]
        ?.evaluate(() => window.__traceF4)
        .catch(() => null);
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

module.exports = {
    SUITE,
    GESTES,
    NOMS,
    TEMOIN,
    T,
    aller,
    connecter,
    icone,
    onglet,
    pause,
    preparer,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste')
        for (const g of GESTES)
            console.log(
                `${String(g.ligne).padStart(3)}  ${g.geste.padEnd(24)} ${NOMS.get(g.geste)}`
            );
    else if (
        !port ||
        !sortie ||
        !/^\d+$/.test(process.env.SPEED_PROVIDER_PORT ?? '')
    ) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port du faux fournisseur> node measure-lecteur.cjs <port> <sortie.json> [--sans-animations]'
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
