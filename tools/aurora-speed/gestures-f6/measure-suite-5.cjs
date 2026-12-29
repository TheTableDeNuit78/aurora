// La 1, 22 déc. 2026 — 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : le temps d'avant de chaque geste, dans L'EXE, sur le bureau caché, avec la copie
// du profil (remise à chaque passage). Du geste à ce qu'il change à l'écran. À côté de measure-ecrans.cjs de la 2 (les écrans), la même
// façon de compter : dans la page, image par image, depuis le geste.
//   - « contenu » : la 1re image où l'effet attendu est là (l'étoile pleine, le menu ouvert, la fenêtre fermée) ;
//   - « apresImage » : cette image est peinte ;
//   - « complet » : le dernier changement visible, une fois 800 ms sans rien de neuf ; null si ça bouge encore 6 s après.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps (un geste qui ne change rien se lirait « 0 ms »).
// RIEN NE SORT DU PC : ni lecture, ni téléchargement, ni télé ; un favori et un « vu » ne vont que dans la copie. Une copie branchée à la
// sauvegarde en ligne (firebase-backup.json) : refusée, code 4, rien n'est touché.
//   node measure-gestes.cjs <port> <sortie.json> [--sans-animations]      node measure-gestes.cjs --liste
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const T = (id) => `[data-test-id="${id}"]`;

// { va, jusqua } : y aller, pas mesuré. Sinon un geste : ses lignes d'INVENTAIRE.md, sur quoi, par quoi, et l'effet attendu —
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ; change : son texte change ;
//   tire : la poignée d'une colonne tirée de tant de px, et le temps est la plus longue image. reseau : l'écran attend une réponse, « complet » ne se lit pas.
// facultatif : absent à cette taille de fenêtre, il se dit sans compter pour une erreur.
const SUITE_1 = [
    {
        va: '[data-test-id="bar-tab-live"], [data-test-id="rail-more-tab-live"]',
        jusqua: '[data-test-id="live-view-toggle"]',
    },
    {
        va: '[data-test-id="context-show-all"]',
        jusqua: '[data-test-id="context-show-all"].is-chosen',
    },
    {
        va: 'app-grid-list [data-test-id="channel-tile-title"]',
        jusqua: '.sidebar-header mat-icon[data-mat-icon-name="chevron_left"]',
    },
    {
        calme: true,
    },
    {
        geste: 'colonne-chercher',
        ligne: 74,
        sur: '.sidebar-list-search [data-test-id="catalog-list-search"]',
        par: 'ecrire',
        texte: 'sport',
        montre: '#live-channels .channel-name',
    },
    {
        geste: 'colonne-chercher-vider',
        ligne: 74,
        sur: '.sidebar-list-search [data-test-id="catalog-list-search"]',
        par: 'ecrire',
        texte: '',
        montre: '#live-channels .channel-name',
    },
    {
        pleinEcran: true,
    },
    {
        geste: 'plein-chaines-ouvrir',
        ligne: 110,
        sur: 'app-web-player-view',
        touche: {
            key: 'c',
            code: 'KeyC',
        },
        vu: '[data-test-id="fullscreen-channel-panel"] .channel-name',
    },
    {
        geste: 'plein-chaines-chercher',
        ligne: 110,
        sur: '[data-test-id="fullscreen-channel-panel-search"]',
        par: 'ecrire',
        texte: 'sport',
        montre: '[data-test-id="fullscreen-channel-panel"] .channel-name',
    },
    {
        geste: 'plein-chaines-chercher-vider',
        ligne: 110,
        sur: '[data-test-id="fullscreen-channel-panel-search"]',
        par: 'ecrire',
        texte: '',
        montre: '[data-test-id="fullscreen-channel-panel"] .channel-name',
    },
    {
        geste: 'plein-chaines-fermer',
        ligne: 110,
        sur: '[data-test-id="fullscreen-channel-panel"]',
        par: 'Escape',
        parti: '[data-test-id="fullscreen-channel-panel"]',
    },
    {
        geste: 'plein-chaines-rouvrir',
        ligne: 110,
        sur: 'app-web-player-view',
        touche: {
            key: 'c',
            code: 'KeyC',
        },
        vu: '[data-test-id="fullscreen-channel-panel"] .channel-name',
    },
    {
        pleinEcran: false,
    },
    {
        va: '[data-test-id="xtream-epg-guide"]',
        jusqua: 'app-epg-guide .epg-guide-row__block',
    },
    {
        geste: 'guide-bas',
        ligne: 85,
        sur: 'app-epg-guide',
        touche: {
            key: 'ArrowDown',
            code: 'ArrowDown',
        },
        foyer: 'app-epg-guide',
    },
    {
        geste: 'guide-haut',
        ligne: 85,
        sur: 'app-epg-guide',
        touche: {
            key: 'ArrowUp',
            code: 'ArrowUp',
        },
        foyer: 'app-epg-guide',
    },
    {
        geste: 'guide-droite',
        ligne: 85,
        sur: 'app-epg-guide',
        touche: {
            key: 'ArrowRight',
            code: 'ArrowRight',
        },
        foyer: 'app-epg-guide',
    },
    {
        touches: 1,
        touche: {
            key: 'ArrowRight',
            code: 'ArrowRight',
        },
        sur: 'app-epg-guide',
    },
    {
        geste: 'guide-gauche',
        ligne: 85,
        sur: 'app-epg-guide',
        touche: {
            key: 'ArrowLeft',
            code: 'ArrowLeft',
        },
        foyer: 'app-epg-guide',
    },
    {
        touches: 15,
        touche: {
            key: 'ArrowDown',
            code: 'ArrowDown',
        },
        sur: 'app-epg-guide',
    },
    {
        geste: 'guide-bas-defile',
        ligne: 85,
        sur: 'app-epg-guide',
        touche: {
            key: 'ArrowDown',
            code: 'ArrowDown',
        },
        foyer: 'app-epg-guide',
    },
    {
        fermer: 'app-epg-guide',
    },
    {
        revenir: '[data-test-id="live-view-toggle"]',
    },
];
// Le témoin, au début de chaque tour de chaque suite : une page des Réglages qu'on ouvre, que la série 5 ne change pas (vu dans git par la 4, 22 déc., 22:52).
// Il dit si la machine est chargée ; un geste de la série pris pour témoin ferait lire « machine chargée » à sa propre lenteur. Le même que le sien (essai.cjs les compare).
const VERS_LE_TEMOIN = {
    va: T('bar-settings'),
    jusqua: T('settings-overview-summary'),
};
const TEMOIN = {
    geste: 'reglages-page',
    ligne: 141,
    sur: T('settings-section-general'),
    vu: T('settings-open-overview'),
};
// La ligne « const SUITE » ne se change pas : les sondes de la 3, de la 6 et de la 8 la cherchent mot pour mot (la 6, 23 déc., 12:35). Ma 4e série passe donc par ici.
if (process.env.GESTES_SUITE === '4-f1')
    SUITE_1.splice(0, SUITE_1.length, ...require('./suite-4.cjs'));
// La 6, 25 déc. 2026 (5-COLONNE-DU-DIRECT-SANS-PLAFONDS-F6) — le rejeu de nuit (run-speed-locks.sh, « colonne ») ne joue que ce que son fichier juge : le plein
// écran ou le Guide TV sans aucun geste jugé saute en entier, son entrée et sa sortie avec. Un geste jamais essayé dans l'app y raterait pour rien : un faux rouge.
// La colonne et le retour aux tuiles restent toujours. Sans fichier, ou s'il ne juge aucun geste d'ici : la suite entière.
const SCENES = [
    [(e) => e.pleinEcran === true, (e) => e.pleinEcran === false],
    [
        (e) => e.va === T('xtream-epg-guide'),
        (e) => e.fermer === 'app-epg-guide',
    ],
];
/** Les gestes que juge le fichier du passage (SPEED_CEILINGS), un dossier plus haut ; aucun s'il n'y est pas. */
function gestesJuges() {
    const nom = process.env.SPEED_CEILINGS || 'aucun';
    const f = path.join(__dirname, '..', nom);
    if (!fs.existsSync(f)) return new Set();
    const { verrous } = JSON.parse(fs.readFileSync(f, 'utf8'));
    return new Set(verrous.map((v) => v.ecran));
}
function garderLesJugees(suite, juges) {
    const juge = (e) => juges.has(e.geste);
    if (!suite.some(juge)) return suite;
    return SCENES.reduce((gardee, [entre, sort]) => {
        const debut = gardee.findIndex(entre);
        const fin = gardee.findIndex(sort) + 1;
        return debut < 0 || gardee.slice(debut, fin).some(juge)
            ? gardee
            : gardee.toSpliced(debut, fin - debut);
    }, suite);
}
SUITE_1.splice(0, SUITE_1.length, ...garderLesJugees(SUITE_1, gestesJuges()));
const SUITE = [VERS_LE_TEMOIN, TEMOIN, ...SUITE_1];
const GESTES = SUITE.filter((e) => e.geste);

/** Le geste et sa mesure, dans la page (rien d'extérieur : la fonction y est envoyée en texte). */
function gesteDansLaPage({
    geste,
    sur,
    par,
    texte,
    vu,
    parti,
    bascule,
    compte,
    change,
    montre,
    image,
    rattrape,
    foyer,
    touche,
    tire,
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
    // L'étoile d'une carte ne se montre qu'au survol : à sa place suffit pour la toucher.
    const element = [...document.querySelectorAll(sur)].find(place);
    if (!element)
        return Promise.resolve({
            ecran: geste,
            absent: true,
            erreur: `rien à toucher : ${sur}`,
        });
    if (element.disabled)
        return Promise.resolve({ ecran: geste, erreur: `inerte : ${sur}` });
    // Élargir une colonne (la 1, 23 déc., 12:33) : la poignée tirée de « tire » px puis ramenée, un pas par image, comme la souris de Chromium.
    // « contenu » est alors la plus longue image du trajet, pas un délai ; rien à attendre après : ni « complet ».
    if (tire) {
        const largeur = () =>
            element.parentElement.getBoundingClientRect().width;
        const b = element.getBoundingClientRect();
        const depart = largeur();
        const sens = depart > 400 ? -1 : 1;
        const souris = (type, dx) =>
            new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                button: 0,
                clientX: b.left + b.width / 2 + dx,
                clientY: b.top + b.height / 2,
            });
        return new Promise((fin) => {
            const PAS = 60;
            const images = [];
            let ecart = 0;
            let pas = 0;
            let avant = 0;
            const suite = () => {
                const t = performance.now();
                if (pas > 0) images.push(t - avant);
                avant = t;
                ecart = Math.max(ecart, Math.abs(largeur() - depart));
                if (pas === PAS) {
                    document.dispatchEvent(souris('mouseup', 0));
                    const triees = [...images].sort((x, y) => x - y);
                    const r = {
                        ecran: geste,
                        contenu: Math.round(triees[PAS - 1]),
                        apresImage: Math.round(triees[PAS - 1]),
                        complet: null,
                        changements: PAS,
                        mediane: Math.round(triees[PAS >> 1]),
                    };
                    if (ecart < tire / 2)
                        Object.assign(r, {
                            contenu: null,
                            erreur: `la colonne n’a pas suivi : ${Math.round(ecart)} px sur ${tire}`,
                        });
                    return fin(r);
                }
                pas++;
                document.dispatchEvent(
                    souris(
                        'mousemove',
                        sens * tire * (1 - Math.abs((2 * pas) / PAS - 1))
                    )
                );
                requestAnimationFrame(suite);
            };
            element.dispatchEvent(souris('mousedown', 0));
            requestAnimationFrame(suite);
        });
    }
    const lu = () =>
        (
            [...document.querySelectorAll(change)].find(vis)?.textContent || ''
        ).trim();
    const avantTexte = change && lu();
    const nombre = () => document.querySelectorAll(compte).length;
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && nombre();
    const luListe = () =>
        [...document.querySelectorAll(montre)]
            .filter(vis)
            .slice(0, 6)
            .map((e) => e.textContent.trim())
            .join('|');
    const avantListe = montre && luListe();
    const lecture = image || rattrape;
    const avantVideo = lecture && document.querySelector(lecture);
    const avantSource = avantVideo && avantVideo.currentSrc;
    const avantTemps = avantVideo && avantVideo.currentTime;
    const avantFoyer = document.activeElement;
    const fait = () => {
        if (montre) {
            const l = luListe();
            return l.replaceAll('|', '') !== '' && l !== avantListe;
        }
        if (image) {
            const v = document.querySelector(image);
            return (
                !!v &&
                (v !== avantVideo || v.currentSrc !== avantSource) &&
                v.readyState >= 2 &&
                !v.paused &&
                v.currentTime > 0 &&
                v.videoWidth > 0
            );
        }
        if (rattrape)
            return (
                !!avantVideo &&
                avantVideo.isConnected &&
                !avantVideo.paused &&
                avantVideo.currentTime > avantTemps + 3
            );
        if (foyer) {
            const f = document.activeElement;
            return (
                f !== avantFoyer &&
                !!f.closest(foyer) &&
                f !== document.querySelector(foyer) &&
                vis(f)
            );
        }
        if (vu) return voir(vu);
        if (parti) return !voir(parti);
        if (change) return lu() !== avantTexte;
        if (bascule) return element.getAttribute(bascule) !== avantAttribut;
        return nombre() !== avantNombre;
    };
    if (fait())
        return Promise.resolve({
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        });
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
            // Dans un message déjà ouvert, 150 ms après : son texte déplacé pour les lecteurs d'écran (snack-bar.mjs:456-480), rien ne bouge à l'œil.
            if (
                e &&
                e.closest('mat-snack-bar-container') &&
                !e.matches('mat-snack-bar-container')
            )
                return;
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
                const canal = new MessageChannel();
                canal.port1.onmessage = () => (r.apresImage = Math.round(ms()));
                canal.port2.postMessage(0);
            }
            if (r.contenu === null && bascule && !element.isConnected) {
                guet.disconnect();
                r.erreur =
                    'l’élément touché a quitté la page : son état ne se lira plus';
                return fin(r);
            }
            const calme =
                r.contenu !== null && t - Math.max(dernier, r.contenu) > 800;
            if (
                (calme && r.apresImage !== null) ||
                t >
                    (r.contenu === null
                        ? image
                            ? 30000
                            : 8000
                        : (lecture ? 1200 : 6000) + r.contenu)
            ) {
                guet.disconnect();
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu';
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
        t0 = performance.now();
        if (touche)
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    ...touche,
                    bubbles: true,
                    cancelable: true,
                })
            );
        else if (par === 'appuyer')
            element.dispatchEvent(
                new PointerEvent('pointerdown', {
                    bubbles: true,
                    cancelable: true,
                    button: 0,
                    isPrimary: true,
                    pointerType: 'touch',
                })
            );
        else if (par === 'menu') {
            const b = element.getBoundingClientRect();
            element.dispatchEvent(
                new MouseEvent('contextmenu', {
                    bubbles: true,
                    cancelable: true,
                    button: 2,
                    clientX: b.left + b.width / 2,
                    clientY: b.top + Math.min(b.height / 2, 80),
                })
            );
        } else if (par === 'Escape') {
            const la =
                document.activeElement &&
                document.activeElement !== document.body
                    ? document.activeElement
                    : element;
            la.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    code: 'Escape',
                    keyCode: 27,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'Ctrl+F') {
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'f',
                    code: 'KeyF',
                    keyCode: 70,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'ecrire') {
            element.focus();
            element.value = texte;
            element.dispatchEvent(new Event('input', { bubbles: true }));
        } else element.click();
        requestAnimationFrame(tour);
    });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Les 100 films et les 100 séries FRANÇAIS les plus récents de la copie (« Français seul » cache les autres) : sa plus grosse journée de la semaine (nouveautes/compter.cjs). */
function listeNouveautes(profil) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(
        path.join(profil, 'databases', 'iptvnator.db'),
        { readOnly: true }
    );
    const lire = (type, compte) =>
        db
            .prepare(
                `SELECT content.xtream_id AS x, categories.playlist_id AS p FROM content JOIN categories ON content.category_id = categories.id
         WHERE content.type = ? AND categories.hidden = 0 AND content.title LIKE 'FR%' AND (? IS NULL OR categories.playlist_id = ?) ORDER BY CAST(content.added AS INTEGER) DESC LIMIT 100`
            )
            .all(type, compte, compte);
    const films = lire('movie', null);
    const playlistId = films[0]?.p;
    if (!playlistId) throw new Error('aucun film dans la copie');
    const liste = {
        at: Date.now(),
        accounts: [
            {
                playlistId,
                movies: films.filter((f) => f.p === playlistId).map((f) => f.x),
                series: lire('series', playlistId).map((s) => s.x),
            },
        ],
    };
    db.close();
    return liste;
}

/** Y aller, hors du temps mesuré ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function aller(page, { va, par, jusqua, mot }) {
    const cible = page.locator(va);
    let visible = false;
    for (let i = 0; i < 40 && !visible; i++) {
        for (const l of await cible.all())
            visible ||= await l.isVisible().catch(() => false);
        if (!visible) await pause(100);
    }
    if (
        !visible &&
        (await page
            .locator(T('rail-more'))
            .isVisible()
            .catch(() => false))
    ) {
        await page.locator(T('rail-more')).click();
        await pause(700);
    }
    // Un mot à chercher : tapé, puis Entrée ; vide, le champ se vide seulement.
    if (mot !== undefined) {
        const champ = page.locator(va).first();
        await champ.fill(mot);
        if (mot) await champ.press('Enter');
        await page
            .locator(jusqua)
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
        return pause(1200);
    }
    await page.evaluate(
        ({ va, par }) => {
            const e = [...document.querySelectorAll(va)].find((x) => {
                const r = x.getBoundingClientRect();
                return (
                    r.width > 0 &&
                    r.height > 0 &&
                    r.bottom > 0 &&
                    r.top < innerHeight
                );
            });
            if (!e) throw new Error(`rien à toucher : ${va}`);
            const b = e.getBoundingClientRect();
            if (par === 'menu')
                e.dispatchEvent(
                    new MouseEvent('contextmenu', {
                        bubbles: true,
                        cancelable: true,
                        button: 2,
                        clientX: b.left + b.width / 2,
                        clientY: b.top + 60,
                    })
                );
            else e.click();
        },
        { va, par }
    );
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    await pause(1200);
}

async function mesurer(port, sortie, sansAnimations, profil) {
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
    const {
        arreterLesFlux,
        attendreLeCalme,
        revenir,
    } = require('../direct-guide-flux.cjs');
    const flux = await arreterLesFlux(page);
    // Sans souris annoncée, « hover: none » retire l'étoile de l'Accueil (dashboard-rail-star.scss:77). Sa zone remise, rien d'autre ne change.
    const souris = await page.evaluate(
        () => matchMedia('(hover: hover)').matches
    );
    if (!souris)
        await page.addStyleTag({
            content: '.rail__fav-zone { display: block !important }',
        });
    console.log(`souris annoncée : ${souris}`);
    const resultat = {
        flux,
        port,
        debut: new Date().toISOString(),
        vue: await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        })),
        etapes: [],
    };
    for (const tour of [1, 2])
        for (const e of SUITE) {
            if (flux.partis)
                throw new Error(
                    'REFUS : un flux est parti chez le fournisseur ; la mesure s’arrête'
                );
            const horsTemps = [
                'calme',
                'revenir',
                'pleinEcran',
                'touches',
                'fermer',
            ].find((k) => k in e);
            if (horsTemps) {
                const rate = await (async () => {
                    if (e.calme) return attendreLeCalme(page, flux);
                    if (e.revenir) return revenir(page, e.revenir);
                    if (e.touches) {
                        for (let i = 0; i < e.touches; i++) {
                            await page.evaluate(
                                ({ sur, touche }) =>
                                    document.querySelector(sur).dispatchEvent(
                                        new KeyboardEvent('keydown', {
                                            ...touche,
                                            bubbles: true,
                                            cancelable: true,
                                        })
                                    ),
                                e
                            );
                            await pause(60);
                        }
                        return pause(1500);
                    }
                    if (e.fermer) {
                        await page.evaluate(
                            (s) =>
                                document.querySelector(s).dispatchEvent(
                                    new KeyboardEvent('keydown', {
                                        key: 'Escape',
                                        code: 'Escape',
                                        bubbles: true,
                                        cancelable: true,
                                    })
                                ),
                            e.fermer
                        );
                        await page
                            .locator(e.fermer)
                            .waitFor({ state: 'hidden', timeout: 10000 });
                        return pause(700);
                    }
                    await page.evaluate(
                        ({ s, entrer }) =>
                            entrer
                                ? document.querySelector(s).requestFullscreen()
                                : document.exitFullscreen(),
                        { s: 'app-web-player-view', entrer: e.pleinEcran }
                    );
                    await page.waitForFunction(
                        (entrer) => !!document.fullscreenElement === entrer,
                        e.pleinEcran,
                        { timeout: 5000 }
                    );
                    return pause(1500);
                })().then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(
                        `tour ${tour}, étape ratée : ${horsTemps} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `étape ${horsTemps}`,
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            if (e.va) {
                const rate = await aller(page, e).catch((x) =>
                    String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(
                        `tour ${tour}, y aller a raté : ${e.va} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `aller ${e.va.slice(0, 50)}`,
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            if (e.prepare && e.prepare !== 'nouveautes') {
                await require('./semer.cjs').preparer(page, profil, e.prepare);
                continue;
            }
            if (e.prepare) {
                await page.evaluate((liste) => {
                    localStorage.setItem(
                        'xtream-new-titles-list',
                        JSON.stringify(liste)
                    );
                    dispatchEvent(new Event('xtream-new-titles-list'));
                }, listeNouveautes(profil));
                await pause(700);
                continue;
            }
            if (e.defiler) {
                await page.evaluate(
                    (s) =>
                        document
                            .querySelector(s)
                            ?.scrollIntoView({ block: 'center' }),
                    e.sur
                );
                await pause(1200);
            }
            const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent à cette taille de fenêtre';
            }
            // Une fenêtre qui attend une réponse du réseau : ce qui s'affiche ensuite n'est pas à nous.
            if (e.reseau) r.complet = null;
            Object.assign(r, { tour, ligne: e.ligne });
            resultat.etapes.push(r);
            console.log(JSON.stringify(r));
            if (tour === 1)
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            await pause(700);
        }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0);
}

module.exports = {
    SUITE,
    SUITE_1,
    GESTES,
    TEMOIN,
    VERS_LE_TEMOIN,
    gesteDansLaPage,
    listeNouveautes,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-gestes.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else {
        const racine = require('../main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../../..')
        );
        const profil = path.join(
            racine,
            '.aurora',
            `profil-mesure-speed-${process.env.SPEED_WINDOW || /^nouvelle-aurora-(.+)$/.exec(path.basename(path.resolve(__dirname, '../../..')))?.[1] || 'main'}`
        );
        if (
            !fs.existsSync(profil) ||
            fs.existsSync(path.join(profil, 'firebase-backup.json'))
        ) {
            console.error(
                `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne : un favori de la mesure partirait dans la sienne`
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
