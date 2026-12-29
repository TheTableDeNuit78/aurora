// La 4, 22 déc. 2026 — 5-FICHES-F4 : le temps d'avant des gestes d'une fiche que personne ne mesure encore (INVENTAIRE.md, 50, 52, 53, 54
// et 60), dans L'EXE, sur le bureau caché, avec la copie du profil (remise à chaque passage). Faite comme measure-gestes.cjs de la 1 :
// dans la page, image par image, depuis le geste.
//   - « contenu » : la 1re image où l'effet attendu est là ; « apresImage » : cette image est peinte ;
//   - « complet » : le dernier changement visible, une fois 800 ms sans rien de neuf ; null si ça bouge encore 6 s après.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps.
// Les deux films et la série : choisir-fiches.cjs, dans la copie (l'un a une saga, l'autre d'autres versions ; saisons, créatrice ou créateur).
// Une fiche que le fournisseur ne rend pas : « Réessayer » deux fois, puis la suivante de la liste ; combien de fois est écrit dans la sortie.
// Un clic se fait comme à la souris : posée 0,3 s sur l'élément, le bouton enfoncé 80 ms, puis le clic, d'où part le temps. Sans ça, ce que
// l'app demande au survol ou à l'appui (un acteur, une saison) ne partirait pas, et la mesure ne verrait aucun gain. Le même geste sur
// chaque exe comparé : une mesure faite avant le 22 déc. 2026 à 18:37 ne se compare pas.
// La sonde ne lance ni lecture, ni téléchargement, ni « Vérifier » une version, ni télé ; la bande-annonce part seule, comme pour Hugo.
// Une copie branchée à la sauvegarde en ligne : refusée, code 4.
// PAS DANS CETTE SÉRIE, et pourquoi :
//   51  une fiche pas venue, « Réessayer » : le temps du fournisseur, pas de l'app (la phrase et le bouton : C487 C, ses e2e)
//   53  faire défiler une rangée, 54 défiler la page : le défilement de Chromium, aucun code à nous sur le trajet du doigt ou de la molette
//   54  déplier le résumé : au PC il est toujours entier, sans bouton (content-hero.component.scss:464-467) ; le bouton n'est qu'au téléphone
//   60  vérifier et lancer une version : le fournisseur ; épingler ferme le menu et écrit une ligne : mesuré par la fermeture
//   82  la fiche d'un film M3U : sa seule liste M3U a 4 chaînes et aucun film (compté dans la copie de sa base, 22 déc., 17:54)
//   node measure-fiches.cjs <port> <sortie.json> [--sans-animations]      node measure-fiches.cjs --liste
//   FICHES_SUITE=vu devant : l'autre suite (suite-vu.cjs : « Vu », « Retirer », « Copier le lien »), à part ; sans elle, les 33 gestes, inchangés.
//   FICHES_SUITE=cases devant : parmi les 33, les seuls que mes cinq cases de la série 5 demandent (coches.cjs), et leurs retours.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { TEMOIN, VERS_LE_TEMOIN } = require('../gestes-temoin.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const TITRE = 'app-content-hero .details__title';
const MENU = '.more-menu[role="menu"]';
const VERSIONS = '.sources-menu__list';
const BULLE = '.mat-mdc-tooltip';
const SAGA = `${T('tmdb-saga')} .similar-card`;
const CREATEUR = `${T('tmdb-creator')} .similar-card`;
const SIMILAIRE = `${T('tmdb-similar')} .similar-card`;
const EPISODE = 'app-episode-item';
const ACTEUR = 'app-actor-view h1';
const REESSAYER = '.details__fallback-retry';
const ACCUEIL = { va: T('bar-brand'), jusqua: '.rails-page img' };

// { fiche } ou { va, jusqua } : y aller, pas mesuré. Sinon un geste : sa ligne d'INVENTAIRE.md, sur quoi, par quoi, et l'effet attendu —
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ;
//   change : le texte de tous ces éléments change.
// facultatif : absent de cette fiche, il se dit sans compter pour une erreur.
// memeHorsEcran : l'effet (vu, change) compte même sorti de l'écran, et la sortie dit alors « auMilieu ». Un exe d'avant 5-FICHE-DEPUIS-UNE-FICHE-AU-MILIEU-F4
//   ouvre une fiche au milieu de sa page quand sa réponse est déjà là : le temps y est juste, l'endroit non (24 déc. 2026, 03:03 : « jamais venu »).
//   Et la page d'un acteur revient à sa place : sous une longue biographie, son nom est au-dessus de l'écran (25 déc. 2026, 16:32).
// dejaEcrit : ce texte est écrit dans « sur » avant le geste, hors du temps mesuré. Vider après « e » ne changeait rien à une saison dont chaque
//   épisode a un « e » (« Insecure », 25 déc. 2026, 16:32) ; après « S01E02 », il n'en reste qu'un.
// survole : la souris posée sur tant de cartes de « va », sans cliquer, au 1er tour seulement (la 3, 25 déc. 2026, 5-FICHE-SERIE-DU-CREATEUR-ATTEND-F3).
//   L'app juge un compte sur ses dernières séries demandées au survol, dès trois (xtream-sheets-ahead-habits.ts) ; ici, chaque fiche s'ouvre par son
//   adresse : sans ces survols, « createur-ouvrir » attendrait 150 ms que l'app n'attend plus chez Hugo.
// apres : le retour de ce geste-là ; absent, pas de retour ; raté, pas de retour non plus, et la fiche se rouvre pour les gestes suivants.
const SUITE_FICHES = [
    VERS_LE_TEMOIN,
    TEMOIN,
    { fiche: 'film', jusqua: TITRE, puis: SAGA },
    {
        geste: 'age-ouvrir',
        ligne: 54,
        sur: `${T('age-rating-chip')} button`,
        vu: BULLE,
        facultatif: true,
    },
    {
        geste: 'age-fermer',
        ligne: 54,
        sur: `${T('age-rating-chip')} button`,
        parti: BULLE,
        facultatif: true,
    },
    {
        geste: 'annonce-son',
        ligne: 54,
        sur: T('trailer-backdrop-mute'),
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'annonce-muette',
        ligne: 54,
        sur: T('trailer-backdrop-mute'),
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'saga-ouvrir',
        ligne: 53,
        sur: SAGA,
        defiler: true,
        change: TITRE,
        memeHorsEcran: true,
    },
    {
        geste: 'saga-retour',
        ligne: 54,
        sur: TITRE,
        defiler: true,
        par: 'Escape',
        change: TITRE,
        memeHorsEcran: true,
        apres: 'saga-ouvrir',
    },
    {
        geste: 'similaire-ouvrir',
        ligne: 53,
        sur: SIMILAIRE,
        defiler: true,
        change: TITRE,
        memeHorsEcran: true,
    },
    {
        geste: 'similaire-retour',
        ligne: 54,
        sur: TITRE,
        defiler: true,
        par: 'Escape',
        change: TITRE,
        memeHorsEcran: true,
        apres: 'similaire-ouvrir',
    },
    {
        geste: 'acteur-ouvrir',
        ligne: 50,
        sur: '.person--clickable',
        defiler: true,
        vu: ACTEUR,
    },
    {
        geste: 'acteur-biographie',
        ligne: 50,
        sur: '.actor-view__bio-toggle',
        bascule: 'aria-expanded',
        facultatif: true,
    },
    {
        geste: 'acteur-biographie-replier',
        ligne: 50,
        sur: '.actor-view__bio-toggle',
        defiler: true,
        bascule: 'aria-expanded',
        facultatif: true,
    },
    {
        geste: 'acteur-genre',
        ligne: 50,
        sur: '.actor-view__kind[aria-pressed="false"]',
        defiler: true,
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'acteur-portee',
        ligne: 50,
        sur: '.actor-view__scope[aria-pressed="false"]',
        defiler: true,
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'acteur-titre',
        ligne: 50,
        sur: '.actor-card:not(.actor-card--off) .actor-card__open',
        defiler: true,
        vu: TITRE,
    },
    {
        geste: 'acteur-titre-retour',
        ligne: 54,
        sur: TITRE,
        par: 'Escape',
        vu: ACTEUR,
        memeHorsEcran: true,
        apres: 'acteur-titre',
    },
    // Échap ne ferme pas cette page, exprès (workspace-back-navigation.service.ts) : le bouton « Retour » du haut.
    {
        geste: 'acteur-retour',
        ligne: 54,
        sur: T('workspace-header-back'),
        vu: TITRE,
        apres: 'acteur-ouvrir',
    },

    ACCUEIL,
    { fiche: 'versions', jusqua: TITRE, facultative: true },
    {
        va: 'app-vod-more-menu button',
        jusqua: `${MENU} [data-menu-item="sources"]`,
    },
    {
        geste: 'versions-ouvrir',
        ligne: 60,
        sur: `${MENU} [data-menu-item="sources"]`,
        vu: VERSIONS,
    },
    {
        geste: 'versions-disponibles',
        ligne: 60,
        sur: '.sources-menu__chips .filter-chip[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'versions-toutes',
        ligne: 60,
        sur: '.sources-menu__chips .filter-chip[aria-pressed="true"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'versions-chercher',
        ligne: 60,
        sur: '.sources-menu__filter-input',
        par: 'ecrire',
        texte: 'zzzz',
        compte: 'app-vod-source-row',
        facultatif: true,
    },
    {
        geste: 'versions-chercher-vider',
        ligne: 60,
        sur: '.sources-menu__filter-input',
        par: 'ecrire',
        texte: '',
        compte: 'app-vod-source-row',
        facultatif: true,
    },
    {
        geste: 'versions-fermer',
        ligne: 60,
        sur: VERSIONS,
        par: 'Escape',
        parti: VERSIONS,
    },

    ACCUEIL,
    { fiche: 'serie', jusqua: TITRE, puis: EPISODE },
    {
        geste: 'saison-menu',
        ligne: 52,
        sur: '[data-testid="season-dropdown"]',
        defiler: true,
        vu: '[data-testid="season-menu-item"]',
        facultatif: true,
    },
    {
        geste: 'saison-changer',
        ligne: 52,
        sur: '[data-testid="season-menu-item"][aria-checked="false"], .season-tabs__pill[aria-selected="false"]',
        defiler: true,
        change: EPISODE,
    },
    {
        geste: 'episode-chercher',
        ligne: 52,
        sur: T('episode-search'),
        defiler: true,
        par: 'ecrire',
        texte: 'S01E02',
        change: EPISODE,
    },
    {
        geste: 'episode-chercher-large',
        ligne: 52,
        sur: T('episode-search'),
        par: 'ecrire',
        texte: 'e',
        change: EPISODE,
    },
    {
        geste: 'episode-chercher-vider',
        ligne: 52,
        sur: T('episode-search'),
        dejaEcrit: 'S01E02',
        par: 'ecrire',
        texte: '',
        change: EPISODE,
    },
    {
        geste: 'episodes-vue',
        ligne: 52,
        sur: '.view-toggle mat-button-toggle:not(.mat-button-toggle-checked) button',
        defiler: true,
        compte: '.episodes-list',
        facultatif: true,
    },
    {
        geste: 'episodes-vue-remettre',
        ligne: 52,
        sur: '.view-toggle mat-button-toggle:not(.mat-button-toggle-checked) button',
        compte: '.episodes-list',
        facultatif: true,
    },
    { survole: 6, va: SIMILAIRE, sauf: CREATEUR, defiler: true },
    {
        geste: 'createur-ouvrir',
        ligne: 53,
        sur: CREATEUR,
        defiler: true,
        change: TITRE,
        memeHorsEcran: true,
        facultatif: true,
    },
    {
        geste: 'createur-retour',
        ligne: 54,
        sur: TITRE,
        defiler: true,
        par: 'Escape',
        change: TITRE,
        memeHorsEcran: true,
        apres: 'createur-ouvrir',
    },
    {
        geste: 'serie-similaire-ouvrir',
        ligne: 53,
        sur: SIMILAIRE,
        defiler: true,
        change: TITRE,
        memeHorsEcran: true,
    },
    {
        geste: 'serie-similaire-retour',
        ligne: 54,
        sur: TITRE,
        defiler: true,
        par: 'Escape',
        change: TITRE,
        memeHorsEcran: true,
        apres: 'serie-similaire-ouvrir',
    },
    ACCUEIL,
];
// La suite courte (23 déc. 2026) : une fiche ouverte se quitte par son retour, une saison se choisit dans le menu qu'on ouvre d'abord.
const DES_CASES = [
    'versions-ouvrir',
    'versions-disponibles',
    'versions-toutes',
    'versions-chercher',
    'versions-chercher-vider',
    'versions-fermer',
    'saga-ouvrir',
    'saga-retour',
    'acteur-ouvrir',
    'acteur-retour',
    'saison-menu',
    'saison-changer',
    'createur-ouvrir',
    'createur-retour',
];
// Au bout, jamais au milieu : la fiche d'un titre ouverte depuis un acteur, puis son retour. « acteur-retour » a son plafond, mesuré sans elle.
const DEPUIS_UN_ACTEUR = [
    { fiche: 'film', jusqua: TITRE, puis: SAGA },
    { va: '.person--clickable', jusqua: ACTEUR, defiler: true },
    ...SUITE_FICHES.filter((e) =>
        ['acteur-titre', 'acteur-titre-retour'].includes(e.geste)
    ),
    ACCUEIL,
];
const SUITE_CASES = [
    ...SUITE_FICHES.filter(
        (e) => !e.geste || e === TEMOIN || DES_CASES.includes(e.geste)
    ),
    ...DEPUIS_UN_ACTEUR,
];
// FICHES_SUITE=vu : l'autre suite, à part (suite-vu.cjs). Un nom inconnu : refusé, jamais les 33 gestes à sa place.
const NOM_SUITE = process.env.FICHES_SUITE || 'fiches';
if (!['fiches', 'vu', 'cases'].includes(NOM_SUITE)) {
    console.error(
        `REFUS : FICHES_SUITE=${NOM_SUITE} n’existe pas (fiches, vu, cases)`
    );
    process.exit(2);
}
const SUITE =
    NOM_SUITE === 'vu'
        ? require('./suite-vu.cjs')
        : NOM_SUITE === 'cases'
          ? SUITE_CASES
          : SUITE_FICHES;
const GESTES = SUITE.filter((e) => e.geste);
const EFFETS = ['vu', 'parti', 'bascule', 'compte', 'change'];

/** Le geste et sa mesure, dans la page (rien d'extérieur : la fonction y est envoyée en texte). */
async function gesteDansLaPage({
    geste,
    sur,
    par,
    texte,
    vu,
    parti,
    bascule,
    compte,
    change,
    memeHorsEcran,
}) {
    const taille = (e) => {
        const r = e?.isConnected && e.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0 ? r : null;
    };
    const place = (e) => {
        const r = taille(e);
        return (
            !!r &&
            r.bottom > 0 &&
            r.top < innerHeight &&
            r.right > 0 &&
            r.left < innerWidth
        );
    };
    const vis = (e, ou = place) => {
        if (!ou(e)) return false;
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
    const tous = (sel) => [...document.querySelectorAll(sel)];
    const voir = (sel) => tous(sel).some((e) => vis(e));
    const venu = (sel) =>
        voir(sel) || (!!memeHorsEcran && tous(sel).some((e) => vis(e, taille)));
    const element = tous(sur).find(place);
    if (!element)
        return {
            ecran: geste,
            absent: true,
            erreur: `rien à toucher : ${sur}`,
        };
    if (element.disabled) return { ecran: geste, erreur: `inerte : ${sur}` };
    const souris = (type, bubbles, button) =>
        element.dispatchEvent(
            new PointerEvent(type, {
                bubbles,
                cancelable: bubbles,
                button,
                isPrimary: true,
                pointerType: 'mouse',
            })
        );
    const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
    if (!par) {
        souris('pointerover', true, -1);
        souris('pointerenter', false, -1);
        await attendre(300);
        souris('pointerdown', true, 0);
        await attendre(80);
        if (!place(element))
            return { ecran: geste, erreur: `parti pendant le survol : ${sur}` };
    }
    const nombre = () => tous(compte).length;
    // Un texte vide est un écran entre deux : pas encore l'effet.
    const lu = () =>
        tous(change)
            .map((e) => e.textContent.replace(/\s+/g, ' ').trim())
            .join('|');
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && nombre();
    const avantTexte = change && lu();
    const fait = () => {
        if (vu) return venu(vu);
        if (parti) return !voir(parti);
        if (bascule) return element.getAttribute(bascule) !== avantAttribut;
        if (change) {
            const la = lu();
            return la !== '' && la !== avantTexte && venu(change);
        }
        return nombre() !== avantNombre;
    };
    if (fait())
        return {
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        };
    return new Promise((fin) => {
        const r = {
            ecran: geste,
            contenu: null,
            apresImage: null,
            complet: null,
            changements: 0,
        };
        let dernier = 0;
        const bouges = [];
        let t0 = 0;
        const ms = () => performance.now() - t0;
        const noter = (n) => {
            const e = n.nodeType === 1 ? n : n.parentElement;
            // Sa place se demande à l'image d'après (« tour ») : ici, la page se remettait en place à chaque élément, au milieu de son travail.
            // Avant « contenu », rien à juger : « complet » prend le plus tardif des deux.
            if (e && r.contenu !== null) bouges.push([e, ms()]);
        };
        const guet = new MutationObserver((liste) => {
            for (const m of liste) {
                // Une boîte que personne ne voit (un dessin, une police, un lecteur préparés d'avance) quitte la page : rien ne bouge à l'œil.
                if (
                    m.target === document.body &&
                    !m.addedNodes.length &&
                    m.removedNodes.length &&
                    [...m.removedNodes].every(
                        (n) =>
                            n.hasAttribute?.('inert') ||
                            (n.getAttribute?.('aria-hidden') === 'true' &&
                                n.style.left === '-9999px')
                    )
                )
                    continue;
                if (m.type !== 'childList') noter(m.target);
                for (const n of m.addedNodes)
                    if (n.nodeType === 1 || (n.nodeType === 3 && n.data.trim()))
                        noter(n);
                if (m.removedNodes.length && !m.addedNodes.length)
                    noter(m.target);
            }
        });
        const image = (e) => e.target?.tagName === 'IMG' && noter(e.target);
        const tour = () => {
            const t = ms();
            for (const [e, quand] of bouges.splice(0))
                if (vis(e)) {
                    // Son arrivée, plus la mise en page qu'il demande, faite ici.
                    dernier = quand + ms() - t;
                    r.changements++;
                }
            if (r.contenu === null && fait()) {
                r.contenu = Math.round(t);
                suivre();
                if (memeHorsEcran && !voir(vu ?? change)) r.auMilieu = true;
                const canal = new MessageChannel();
                canal.port1.onmessage = () => (r.apresImage = Math.round(ms()));
                canal.port2.postMessage(0);
            }
            // Une fiche encore grise attend le fournisseur : 800 ms sans rien de neuf n'y veulent pas dire « tout affiché ».
            const calme =
                r.contenu !== null &&
                t - Math.max(dernier, r.contenu) > 800 &&
                !tous(
                    '[data-test-id="hero-skeleton"], [data-test-id^="hero-pending-"]'
                ).some((e) => vis(e, taille));
            if (
                (calme && r.apresImage !== null) ||
                t > (r.contenu === null ? 8000 : 6000 + r.contenu)
            ) {
                guet.disconnect();
                document.removeEventListener('load', image, true);
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu (8 s)';
                fin(r);
            } else requestAnimationFrame(tour);
        };
        // Branché à « contenu » : avant, rien n'est à juger, et le guet pèserait sur la page qui travaille.
        const suivre = () =>
            guet.observe(document.body, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true,
                attributeFilter: [
                    'aria-pressed',
                    'aria-checked',
                    'aria-expanded',
                    'aria-selected',
                ],
            });
        document.addEventListener('load', image, true);
        t0 = performance.now();
        if (par === 'Escape') {
            // Depuis l'élément même : une fiche n'écoute Échap que venu d'elle (portal-detail-shell.component.ts, onEscape), et le clic d'avant a pu
            // laisser le focus ailleurs.
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    code: 'Escape',
                    keyCode: 27,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'ecrire') {
            element.focus();
            element.value = texte;
            element.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
            souris('pointerup', true, 0);
            element.click();
            souris('pointerout', true, -1);
            souris('pointerleave', false, -1);
        }
        requestAnimationFrame(tour);
    });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dans la page : l'adresse d'un film porte le mot de passe de Hugo ; copiée, elle n'est que comptée, et son presse-papiers reste le sien. */
function sansPressePapiers() {
    window.__copies = 0;
    const compter = async (texte) => {
        if (texte) window.__copies++;
    };
    Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: compter,
    });
    // Le chemin de secours de l'app (clipboard-copy.util.ts), fermé aussi.
    document.execCommand = () => false;
    return navigator.clipboard.writeText === compter;
}

/** Dans la page : le clic droit sur une carte, la souris posée dessus 0,3 s d'abord, comme à la main. */
async function clicDroit(e) {
    const survol = (type, bubbles) =>
        e.dispatchEvent(
            new PointerEvent(type, {
                bubbles,
                cancelable: bubbles,
                button: -1,
                isPrimary: true,
                pointerType: 'mouse',
            })
        );
    survol('pointerover', true);
    survol('pointerenter', false);
    await new Promise((r) => setTimeout(r, 300));
    const b = e.getBoundingClientRect();
    e.dispatchEvent(
        new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: b.left + b.width / 2,
            clientY: b.top + Math.min(b.height / 2, 80),
        })
    );
}

/**
 * Dans la page : la souris posée 0,9 s sur `survole` cartes de `va`, l'une après l'autre, sans appuyer : le temps que le vrai fournisseur dise chaque série
 * (0,6 s, demandée 0,15 s après l'arrivée). Jamais la 1re ni celle que montre `sauf` : un geste les clique, leur fiche serait déjà là. Rend combien.
 */
async function survolerDansLaPage({ va, sauf, survole }) {
    const titre = (carte) =>
        carte.querySelector('.similar-card__title')?.textContent.trim();
    const cliquees = new Set([...document.querySelectorAll(sauf)].map(titre));
    const cartes = [...document.querySelectorAll(va)]
        .slice(1)
        .filter((carte) => !cliquees.has(titre(carte)))
        .slice(0, survole);
    if (cartes.length < 3)
        throw new Error(
            `${cartes.length} série(s) à survoler, il en faut trois : le geste d’après attendrait 150 ms pour rien`
        );
    for (const carte of cartes) {
        const souris = (type, bubbles) =>
            carte.dispatchEvent(
                new PointerEvent(type, {
                    bubbles,
                    cancelable: bubbles,
                    button: -1,
                    isPrimary: true,
                    pointerType: 'mouse',
                })
            );
        souris('pointerover', true);
        souris('pointerenter', false);
        await new Promise((r) => setTimeout(r, 900));
        souris('pointerout', true);
        souris('pointerleave', false);
    }
    return cartes.length;
}

/** Avant un geste, hors du temps mesuré : son élément amené à l'écran, son champ déjà rempli, l'écriture d'avant finie. */
async function preparer(page, { sur, defiler, dejaEcrit, pret }) {
    if (defiler) {
        await page.evaluate(
            (s) =>
                document.querySelector(s)?.scrollIntoView({
                    block: 'center',
                    inline: 'center',
                }),
            sur
        );
        await pause(600);
    }
    if (dejaEcrit !== undefined) {
        await page.evaluate(
            ([s, texte]) => {
                const champ = document.querySelector(s);
                if (!champ) return;
                champ.focus();
                champ.value = texte;
                champ.dispatchEvent(new Event('input', { bubbles: true }));
            },
            [sur, dejaEcrit]
        );
        await pause(600);
    }
    // Un bouton encore pris par l'écriture d'avant : attendu, hors du temps mesuré. Jamais prêt : le geste le dit lui-même (« inerte »).
    if (pret)
        await page
            .locator(pret)
            .first()
            .waitFor({ state: 'visible', timeout: 20000 })
            .catch(() => undefined);
}

/** Y aller, hors du temps mesuré : une fiche par son adresse, des survols, le reste par un clic. */
async function aller(page, e, fiches) {
    if (e.fiche) return ouvrirFiche(page, e, fiches);
    const { va, jusqua, defiler, par, repos = 1500 } = e;
    const cible = page.locator(va).first();
    await cible.waitFor({ state: 'visible', timeout: 8000 });
    if (defiler) {
        await cible.evaluate((e) =>
            e.scrollIntoView({ block: 'center', inline: 'center' })
        );
        await pause(600);
    }
    if (e.survole) {
        const survolees = await page.evaluate(survolerDansLaPage, e);
        await pause(repos);
        return { survolees };
    }
    await cible.evaluate(par === 'menu' ? clicDroit : (e) => e.click());
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    await pause(repos);
}

/** Dans la page : ce qu'on attend est là, ou l'app offre « Réessayer » (son bouton pas grisé), ou rien encore. */
const ficheVenue = ([voulu, reessayer]) => {
    if (document.querySelector(voulu)) return 'là';
    const b = document.querySelector(reessayer);
    return b && !b.disabled ? 'à redemander' : false;
};

/**
 * Une fiche par son adresse (le routeur suit l'historique). La saga et les épisodes arrivent après la tête : attendus, présents même plus bas que
 * l'écran. Le fournisseur qui ne la rend pas : « Réessayer » deux fois, puis la fiche de secours suivante. Rend laquelle, et en combien de demandes.
 */
async function ouvrirFiche(
    page,
    { fiche, jusqua, puis, repos = 1500 },
    fiches
) {
    const choix = [fiches[fiche], ...(fiches.secours?.[fiche] ?? [])].filter(
        Boolean
    );
    let dit = `aucune fiche « ${fiche} » dans la copie`;
    for (const [rang, { compte, categorie, id }] of choix.entries()) {
        if (rang) await aller(page, ACCUEIL);
        await page.evaluate(
            (a) => {
                const la = location.href.replace(/workspace\/.*$/, a);
                if (la === location.href)
                    throw new Error(
                        `adresse inattendue : ${location.pathname.split('/').pop()}`
                    );
                history.pushState(null, '', la);
                dispatchEvent(new PopStateEvent('popstate', { state: null }));
            },
            `workspace/xtreams/${compte}/${fiche === 'serie' ? 'series' : 'vod'}/${categorie}/${id}`
        );
        for (let demandes = 1; demandes <= 3; demandes++) {
            const venu = await page
                .waitForFunction(ficheVenue, [puis || jusqua, REESSAYER], {
                    timeout: 20000,
                })
                .then((h) => h.jsonValue())
                .catch(() => 'rien en 20 s');
            if (venu === 'là') {
                await page
                    .locator(jusqua)
                    .first()
                    .waitFor({ state: 'visible', timeout: 20000 });
                await pause(repos);
                return { fiche, id, rang, demandes };
            }
            dit = `fiche ${id} : ${venu === 'à redemander' ? 'le fournisseur ne la rend pas' : venu}, ${demandes} demande(s)`;
            if (venu !== 'à redemander' || demandes === 3) break;
            await pause(3000);
            await page
                .locator(REESSAYER)
                .first()
                .evaluate((b) => b.click());
            await pause(300);
        }
    }
    throw new Error(dit);
}

/**
 * Les étapes qu'on ne joue pas, avec leur raison : celles d'une fiche facultative absente, jusqu'au retour à l'Accueil ou à la fiche suivante.
 * « Autres versions » n'est au menu, avec un seul compte, que depuis l'idée 118 : un exe sans elle n'a pas ces gestes (sansVersions, dit par
 * gestes-fiche.sh depuis son commit). Un exe qui l'a et ne montre pas le menu : raté, jamais sauté. Une fiche obligatoire absente : une erreur.
 */
function sautees(suite, fiches, sansVersions) {
    const non = new Map();
    let raison = null;
    for (const e of suite) {
        if (e === ACCUEIL) raison = null;
        if (e.fiche) {
            raison = fiches[e.fiche]
                ? null
                : `aucune fiche « ${e.fiche} » dans la copie`;
            if (raison && !e.facultative)
                throw new Error(`${raison} (choisir-fiches.cjs)`);
            if (e.fiche === 'versions' && sansVersions)
                raison =
                    'l’exe n’a pas l’idée 118 : pas d’« Autres versions » avec un seul compte';
        }
        if (raison) non.set(e, raison);
    }
    return non;
}

async function mesurer(port, sortie, sansAnimations, profil) {
    const fiches = require('./choisir-fiches.cjs').choisir(
        path.join(profil, 'databases', 'iptvnator.db')
    );
    const non = sautees(
        SUITE,
        fiches,
        process.env.FICHES_SANS_VERSIONS === '1'
    );
    for (const raison of new Set(non.values()))
        console.log(
            `${[...non].filter(([e, r]) => e.geste && r === raison).length} geste(s) sautés : ${raison}`
        );
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 240 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(250));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    let page = null;
    for (let i = 0; i < 240 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(250);
    }
    const fermer = async (code) => {
        // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0 (la 2, 10:25).
        process.exitCode = code;
        const cdp = await nav.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => undefined);
        process.exit();
    };
    if (!page) {
        console.error('aucune page file:// de l’app');
        return fermer(1);
    }
    await page.waitForLoadState('domcontentloaded');
    if (sansAnimations) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
        (s) =>
            document.querySelector(s) &&
            !document.querySelector('.aurora-intro'),
        T('bar-brand'),
        { timeout: 60000 }
    );
    await pause(4000);
    if (SUITE.some((e) => e.copie) && !(await page.evaluate(sansPressePapiers)))
        throw new Error('la copie n’est pas remplacée : rien ne part');
    const resultat = {
        port,
        suite: NOM_SUITE,
        debut: new Date().toISOString(),
        fiches,
        vue: await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        })),
        ouvertures: [],
        etapes: [],
    };
    // UN_TOUR=1 : l'essai, un seul tour. Le 2e tour rouvre les mêmes fiches, déjà vues.
    for (const tour of process.env.UN_TOUR === '1' ? [1] : [1, 2]) {
        const passes = new Set();
        const rates = new Set();
        let fiche = null;
        for (const e of SUITE) {
            if (non.has(e)) {
                if (e.geste)
                    resultat.etapes.push({
                        ecran: e.geste,
                        tour,
                        ligne: e.ligne,
                        passe: non.get(e),
                    });
                continue;
            }
            if (e.survole && tour > 1) continue;
            if (!e.geste) {
                if (e.fiche) fiche = e;
                const venue = await aller(page, e, fiches).catch((x) =>
                    String(x.message).split('\n')[0].slice(0, 200)
                );
                const rate = typeof venue === 'string' && venue;
                if (venue?.survolees) resultat.survolees = venue.survolees;
                if (venue?.fiche) {
                    resultat.ouvertures.push({ ...venue, tour });
                    if (venue.rang || venue.demandes > 1)
                        console.log(
                            `tour ${tour}, fiche ${venue.fiche} : la n° ${venue.rang + 1} de la liste, en ${venue.demandes} demande(s)`
                        );
                }
                if (rate) {
                    console.log(
                        `tour ${tour}, y aller a raté : ${e.fiche || e.va} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `aller ${e.fiche || e.va.slice(0, 50)}`,
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            // Le retour d'une fiche facultative jamais ouverte quitterait celle d'où tout part.
            if (e.apres && passes.has(e.apres)) continue;
            if (e.apres && rates.has(e.apres)) {
                const r = {
                    ecran: e.geste,
                    tour,
                    ligne: e.ligne,
                    erreur: `pas joué : ${e.apres} a raté`,
                };
                resultat.etapes.push(r);
                console.log(JSON.stringify(r));
                for (const la of [ACCUEIL, fiche])
                    await aller(page, la, fiches).catch((x) =>
                        console.log(
                            `tour ${tour}, rouvrir la fiche a raté : ${String(x.message).split('\n')[0].slice(0, 200)}`
                        )
                    );
                continue;
            }
            await preparer(page, e);
            const copies =
                e.copie && (await page.evaluate(() => window.__copies));
            const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (
                e.copie &&
                !r.erreur &&
                (await page.evaluate(() => window.__copies)) !== copies + 1
            )
                r.erreur = 'le message est venu sans que le lien soit copié';
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent de cette fiche';
                passes.add(e.geste);
            }
            if (r.erreur) rates.add(e.geste);
            Object.assign(r, { tour, ligne: e.ligne });
            resultat.etapes.push(r);
            console.log(JSON.stringify(r));
            if (tour === 1)
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            await pause(300);
        }
    }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0);
}

module.exports = {
    SUITE,
    SUITE_CASES,
    GESTES,
    EFFETS,
    gesteDansLaPage,
    sansPressePapiers,
    clicDroit,
    survolerDansLaPage,
    preparer,
    aller,
    ouvrirFiche,
    ficheVenue,
    sautees,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-fiches.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else {
        const racine = require('../../main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../../../..')
        );
        const profil = path.join(
            racine,
            '.aurora',
            `profil-mesure-speed-${process.env.SPEED_WINDOW || 'f2'}`
        );
        if (
            !fs.existsSync(profil) ||
            fs.existsSync(path.join(profil, 'firebase-backup.json'))
        ) {
            console.error(
                `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne`
            );
            process.exit(4);
        }
        mesurer(port, sortie, option === '--sans-animations', profil).catch(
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
}
