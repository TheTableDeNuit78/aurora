// La 8, 23 déc. 2026 — la partie « m3u » de run-speed-locks.sh (5-M3U-NUMERO-TOUT-DE-SUITE-F8) : le numéro d'une chaîne tapé au clavier (ligne 154 de
// l'inventaire de la série 5) et « Copier l'URL du flux » du lecteur d'un film (ligne 115), dans L'EXE, sur le bureau caché, avec la copie du profil.
// La façon de compter est celle de la 1 (measure-gestes.cjs, le 23 déc. à 07:08), dans la page, image par image, depuis le geste :
//   - « contenu » : la 1re image où l'effet attendu est là ; « apresImage » : cette image est peinte ;
//   - « complet » : le dernier changement visible, une fois 800 ms sans rien de neuf ; null si ça bouge encore 6 s après.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps.
// RIEN CHEZ LE FOURNISSEUR : la source M3U de la copie est une fausse liste (semer-m3u.cjs), chaque adresse est morte, sur ce PC. Le presse-papiers de
// Hugo reste le sien : la copie y est comptée, jamais faite (« papiers »). Une copie branchée à la sauvegarde en ligne : refusée, code 4.
//   node measure-m3u.cjs <port> <sortie.json> [--sans-animations]      node measure-m3u.cjs --liste
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const T = (id) => `[data-test-id="${id}"]`;
const LIGNE = 'app-channel-list-container [data-test-id="channel-item"]';
const MENU = '.mat-mdc-menu-panel';
const FENETRE = 'mat-dialog-container';

// { va, jusqua } : y aller, pas mesuré. Sinon un geste : ses lignes d'INVENTAIRE.md, sur quoi, par quoi, et l'effet attendu —
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ; change : son texte change.
//   dit, dans : ce texte précis se lit dans un de ces éléments ; papiers : le presse-papiers est fermé d'abord, et la copie comptée.
// { attendre, calme } et { touches, jusqua } : hors du temps, attendre un élément, taper des chiffres au clavier.
const MES_GESTES = [
    {
        va: '[data-test-id="bar-tab-m3u"], [data-test-id="rail-more-tab-m3u"]',
        jusqua: '.source-row',
    },
    {
        va: '.source-row',
        jusqua: 'app-grid-list [data-test-id="channel-tile-title"]',
    },
    // La barre du haut filtre les tuiles à chaque lettre (5-M3U-CHAQUE-LETTRE-F8) ; avant, 0,3 s après la dernière. Dix chaînes portent ce mot.
    {
        geste: 'm3u-chercher',
        ligne: 80,
        sur: '#workspace-shell-search-input',
        par: 'ecrire',
        texte: 'Chaîne 0500',
        compte: 'app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'm3u-chercher-vider',
        ligne: 80,
        sur: '#workspace-shell-search-input',
        par: 'ecrire',
        texte: '',
        compte: 'app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        va: 'app-grid-list [data-test-id="channel-tile-title"]',
        jusqua: 'app-epg-timeline .epg-timeline__heading > b, app-epg-list-view .g-collapse b',
    },
    {
        attendre:
            'app-epg-timeline .epg-timeline__heading > b, app-epg-list-view .g-collapse b',
        calme: 5000,
    },
    {
        touches: '999',
    },
    {
        geste: 'm3u-numero',
        ligne: 154,
        sur: 'body',
        par: 'touche',
        touche: '9',
        dit: '09999',
        dans: 'app-epg-timeline .epg-timeline__heading > b, app-epg-list-view .g-collapse b',
    },
    {
        attendre:
            'app-epg-timeline .epg-timeline__heading > b, app-epg-list-view .g-collapse b',
        calme: 3000,
    },
    {
        touches: '10001',
        jusqua: 'app-m3u-vod-detail .player-shell__actions button:has(mat-icon[svgicon="content_copy"])',
    },
    {
        geste: 'lecteur-copier-lien',
        ligne: 115,
        sur: 'app-m3u-vod-detail .player-shell__actions button:has(mat-icon[svgicon="content_copy"])',
        vu: 'mat-snack-bar-container',
        papiers: true,
    },
    // 77, EN DERNIER : une fenêtre restée ouverte n'arrêterait qu'eux. Les détails d'une chaîne, au clic droit, n'existent que pour une source M3U ;
    // son programme est celui que semer-m3u.cjs lui donne. Jamais un clic sur la ligne : elle se lancerait.
    { va: LIGNE, par: 'menu', jusqua: MENU },
    {
        geste: 'm3u-chaine-details',
        ligne: 77,
        sur: `${MENU} [mat-menu-item]:has([data-mat-icon-name="info"])`,
        vu: FENETRE,
    },
    {
        geste: 'm3u-chaine-details-fermer',
        ligne: 77,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },
    {
        geste: 'm3u-chaine-programme',
        ligne: 77,
        sur: `${LIGNE} .program-info-button:not([disabled])`,
        vu: FENETRE,
    },
    {
        geste: 'm3u-chaine-programme-fermer',
        ligne: 77,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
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
const SUITE = [VERS_LE_TEMOIN, TEMOIN, ...MES_GESTES];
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
    touche,
    dit,
    dans,
    papiers,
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
    const lu = () =>
        (
            [...document.querySelectorAll(change)].find(vis)?.textContent || ''
        ).trim();
    const avantTexte = change && lu();
    const nombre = () => document.querySelectorAll(compte).length;
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && nombre();
    const fait = () => {
        if (dit)
            return [...document.querySelectorAll(dans)].some(
                (e) => vis(e) && e.textContent.includes(dit)
            );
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
    let copies = 0;
    if (papiers) {
        document.execCommand = (quoi) => quoi === 'copy' && ++copies > 0;
        if (navigator.clipboard)
            Object.defineProperty(navigator.clipboard, 'writeText', {
                configurable: true,
                value: async () => void copies++,
            });
    }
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
                t > (r.contenu === null ? 8000 : 6000 + r.contenu)
            ) {
                guet.disconnect();
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu (8 s)';
                if (papiers) {
                    r.copies = copies;
                    if (copies !== 1 && !r.erreur)
                        r.erreur = `${copies} copie(s) au lieu d’une`;
                }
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
        if (par === 'menu') {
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
        } else if (par === 'touche') {
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: touche,
                    code: 'Digit' + touche,
                    keyCode: 48 + Number(touche),
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else element.click();
        requestAnimationFrame(tour);
    });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function mesurer(port, sortie, sansAnimations) {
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
            if (e.attendre || e.touches) {
                const rate = await (async () => {
                    if (e.attendre) {
                        await page
                            .locator(e.attendre)
                            .first()
                            .waitFor({ state: 'visible', timeout: 20000 });
                        return pause(e.calme ?? 1200);
                    }
                    await page.evaluate(async (chiffres) => {
                        for (const key of chiffres) {
                            document.body.dispatchEvent(
                                new KeyboardEvent('keydown', {
                                    key,
                                    code: 'Digit' + key,
                                    keyCode: 48 + Number(key),
                                    bubbles: true,
                                    cancelable: true,
                                })
                            );
                            await new Promise((r) => setTimeout(r, 120));
                        }
                    }, e.touches);
                    if (!e.jusqua) return;
                    await page
                        .locator(e.jusqua)
                        .first()
                        .waitFor({ state: 'attached', timeout: 20000 });
                    return pause(3000);
                })().then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(
                        `tour ${tour}, étape ratée : ${JSON.stringify(e)} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `étape ${Object.keys(e)[0]}`,
                        tour,
                        erreur: rate,
                    });
                }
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

module.exports = { SUITE, GESTES, TEMOIN, VERS_LE_TEMOIN, gesteDansLaPage };

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-m3u.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else {
        const racine = require('./main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../..')
        );
        const profil = path.join(
            racine,
            '.aurora',
            `profil-mesure-speed-${process.env.SPEED_WINDOW}`
        );
        if (
            !process.env.SPEED_WINDOW ||
            !fs.existsSync(profil) ||
            fs.existsSync(path.join(profil, 'firebase-backup.json'))
        ) {
            console.error(
                `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne : un favori de la mesure partirait dans la sienne`
            );
            process.exit(4);
        }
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
}
