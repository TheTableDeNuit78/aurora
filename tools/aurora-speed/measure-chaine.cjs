// La 5, 23 déc. 2026 — 5-DIRECT-F5 et 5-GUIDE-F5 : le temps des gestes du Direct et du Guide TV pendant qu'une chaîne JOUE, dans L'EXE, sur le bureau
// caché, avec la copie du profil branchée sur un faux fournisseur de ce PC (lecteur-brancher.cjs, chaine-serveur.cjs). Rien ne part chez le vrai, et sa
// place n'est pas prise ; un flux demandé ailleurs que sur ce PC arrête la mesure (chaine-flux.cjs).
// Les lignes de l'INVENTAIRE : 72 (changer de chaîne), 73 (une autre version), 89 et 90 (le Guide en lecture), 91 (la frise sous le lecteur) ; les lignes
// 74, 85, 110 et 111 sont dans aurora-live-playing-speed.e2e.ts, de la 7. La façon de compter est celle de measure-gestes.cjs, plus l'effet « image » :
// une AUTRE lecture joue, sa première image peinte.
//   node measure-chaine.cjs <port de l'exe> <sortie.json> [--sans-animations]      le port du faux fournisseur : SPEED_PROVIDER_PORT
//   node measure-chaine.cjs --liste
// Code 0 : tout est mesuré ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const VIDEO = 'app-web-player-view video';
const LIGNE = '#live-channels [data-test-id="channel-item"]';
const BLOC = 'app-epg-guide .epg-guide-row__block';
const JOURNEE = '.epg-timeline__day-main';
const FICHE = '.now-playing__close-sheet, mat-dialog-container';
const REGARDER =
    '.now-playing__watch, mat-dialog-container .epg-dialog__btn--primary';
const PRECEDENTE = T('player-controls-previous-channel');

const SUITE = [
    { va: onglet('live'), jusqua: T('live-view-toggle') },
    { va: T('context-show-all'), jusqua: `${T('context-show-all')}.is-chosen` },
    { va: 'app-grid-list [data-test-id="channel-tile-title"]', jusqua: LIGNE },
    { calme: true },
    // ——— la colonne des chaînes
    // Appuyé 80 ms comme à la main : l'app demande la liste de la chaîne à l'appui (5-CHAINE-LISTE-DES-L-APPUI-F5) ; le temps part du clic.
    {
        geste: 'direct-changer',
        ligne: 72,
        sur: `${LIGNE}:not(.active)`,
        image: VIDEO,
        appui: 80,
    },
    {
        geste: 'direct-changer-encore',
        ligne: 72,
        sur: `${LIGNE}:not(.active)`,
        image: VIDEO,
        appui: 80,
    },
    { calme: true },
    // La souris posée 300 ms dessus, puis appuyée : la liste se demande dès qu'elle s'y arrête (5-CHAINE-LISTE-DES-LE-SURVOL-F5).
    {
        geste: 'direct-changer-au-survol',
        ligne: 72,
        sur: `${LIGNE}:not(.active)`,
        image: VIDEO,
        pose: 300,
        appui: 80,
        neuf: true,
    },
    { calme: true },
    // On en revient, sans le mesurer : les chaînes des gestes d'après restent celles d'avant ce geste.
    { touche: `${LIGNE}:not(.active)` },
    { calme: true },
    // Son programme dans la frise : celui de ce PC, sans attendre le fournisseur (5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5).
    // Appuyé 80 ms comme à la main : l'app lit ce programme à l'appui (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8), un clic seul ne le verrait pas.
    // « appui » juste après « sur » : fenetre-2-travail/changer-programme/raccourcir.cjs cherche cet ordre-là.
    {
        geste: 'direct-changer-programme',
        ligne: 72,
        sur: `${LIGNE}:not(.active)`,
        appui: 80,
        montre: '.epg-timeline__block',
    },
    { calme: true },
    // ——— la frise sous le lecteur
    {
        geste: 'frise-zoom',
        ligne: 91,
        sur: '.epg-timeline__zoom',
        largeur: '.epg-timeline__block',
    },
    {
        geste: 'frise-jour-suivant',
        ligne: 91,
        sur: '.epg-timeline__stepper button:last-of-type',
        montre: JOURNEE,
    },
    {
        geste: 'frise-maintenant',
        ligne: 91,
        sur: '.epg-timeline__jump',
        montre: JOURNEE,
    },
    {
        geste: 'frise-replier',
        ligne: 91,
        sur: '.epg-timeline__collapse',
        parti: '.epg-timeline__ribbon',
    },
    {
        geste: 'frise-deplier',
        ligne: 91,
        sur: '.epg-timeline__collapse',
        vu: '.epg-timeline__ribbon',
    },
    // « Regarder » ne se montre qu'au survol de son émission, et pas au zoom « jour », trop étroit.
    { touche: '.epg-timeline__zoom[data-zoom-level="day"]' },
    { survole: '.epg-timeline__block.is-past' },
    // Appuyé 80 ms, comme « guide-depuis-le-debut » et « guide-regarder » plus bas : l'émission se demande à l'appui (5-EMISSION-PASSEE-DEMARRE-F5).
    {
        geste: 'frise-revoir-une-emission',
        ligne: 91,
        sur: '.epg-timeline__block.is-past .epg-timeline__watch',
        image: VIDEO,
        appui: 80,
    },
    { calme: true },
    { survole: false },
    // Appuyé 80 ms, comme les deux autres qui lancent une chaîne plus bas (« guide-revenir-en-direct », « direct-autre-version ») : sa liste se demande à
    // l'appui là aussi (5-CHAINE-APRES-UNE-EMISSION-PASSEE-DES-L-APPUI-F5, 5-CHAINE-VERSIONS-DES-L-APPUI-F5), un clic seul ne le verrait pas.
    {
        geste: 'frise-revenir-au-direct',
        ligne: 91,
        sur: '.epg-timeline__livebtn',
        image: VIDEO,
        appui: 80,
    },
    { calme: true },
    // ——— le Guide, une chaîne en lecture
    {
        geste: 'guide-ouvrir-en-lecture',
        ligne: 90,
        sur: '.epg-timeline__guide',
        vu: BLOC,
    },
    // Le lecteur du Guide garde son dernier état ; replié chez Hugo. Il part donc toujours replié : on le déplie, puis on le replie.
    { touche: '.now-playing__actions button[aria-expanded="true"]' },
    {
        geste: 'guide-deplier-le-lecteur',
        ligne: 90,
        sur: '.now-playing__actions button[aria-expanded="false"]',
        bascule: 'aria-expanded',
    },
    {
        geste: 'guide-replier-le-lecteur',
        ligne: 90,
        sur: '.now-playing__actions button[aria-expanded="true"]',
        bascule: 'aria-expanded',
    },
    // Lecteur replié, la fiche s'ouvre en fenêtre ; déplié, à côté de l'image. Les deux places comptent.
    {
        geste: 'guide-une-emission',
        ligne: 89,
        sur: `${BLOC}:not(.is-now)`,
        vu: FICHE,
    },
    {
        geste: 'guide-fermer-sa-fiche',
        ligne: 89,
        sur: '.now-playing__close-sheet, mat-dialog-container .epg-dialog__close',
        parti: FICHE,
    },
    {
        geste: 'guide-depuis-le-debut',
        ligne: 90,
        sur: '.now-playing__actions [data-testid="start-over"]',
        image: VIDEO,
        appui: 80,
    },
    { calme: true },
    {
        geste: 'guide-cliquer-une-chaine',
        ligne: 89,
        sur: 'app-epg-guide .epg-guide-row__channel[aria-pressed="false"]',
        image: VIDEO,
        appui: 80,
    },
    { calme: true },
    {
        geste: 'guide-fermer-en-lecture',
        ligne: 90,
        sur: 'app-epg-guide',
        par: 'Escape',
        parti: 'app-epg-guide',
    },
    // ——— « Regarder », dans la fiche d'une émission passée, puis sa chaîne touchée : le direct revient. Un clic sur l'émission en cours, lui, lance la chaîne.
    { va: '.epg-timeline__guide', jusqua: BLOC, neuf: true },
    { va: `${BLOC}.is-past`, jusqua: REGARDER, neuf: true },
    {
        geste: 'guide-regarder',
        ligne: 89,
        sur: REGARDER,
        image: VIDEO,
        appui: 80,
        neuf: true,
    },
    { calme: true, neuf: true },
    {
        geste: 'guide-revenir-en-direct',
        ligne: 90,
        sur: 'app-epg-guide .epg-guide-row__channel[aria-pressed="true"]',
        image: VIDEO,
        appui: 80,
        neuf: true,
    },
    { calme: true, neuf: true },
    { refermer: 'app-epg-guide' },
    // ——— le bouton « chaîne précédente » du lecteur, appuyé 80 ms : sa liste se demande à l'appui (5-CHAINE-PRECEDENTE-DES-L-APPUI-F5).
    {
        geste: 'direct-chaine-precedente',
        ligne: 72,
        sur: PRECEDENTE,
        image: VIDEO,
        appui: 80,
        neuf: true,
    },
    { calme: true, neuf: true },
    // On en revient, sans le mesurer : la chaîne muette d'après, et ses versions, restent celles d'avant ce geste.
    { touche: PRECEDENTE },
    { calme: true, neuf: true },
    // ——— une chaîne muette : ses autres versions, sous le lecteur ; la première n'en a pas toujours
    { muet: true },
    { touche: `${LIGNE}:not(.active)` },
    { attend: T('live-version-choice'), delai: 40000 },
    { muet: false },
    {
        geste: 'direct-autre-version',
        ligne: 73,
        sur: T('live-version-choice'),
        image: VIDEO,
        appui: 80,
        facultatif: true,
    },
    { revenir: T('live-view-toggle') },
];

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
    delai,
    image,
    largeur,
    pose,
    appui,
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
    const luListe = () =>
        [...document.querySelectorAll(montre)]
            .filter(vis)
            .slice(0, 6)
            .map((e) => e.textContent.trim())
            .join('|');
    const avantListe = montre && luListe();
    const avantVideo = image && document.querySelector(image);
    const avantSource = avantVideo && avantVideo.currentSrc;
    const large = () =>
        Math.round(
            document.querySelector(largeur)?.getBoundingClientRect().width ?? 0
        );
    const avantLargeur = largeur && large();
    const fait = () => {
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
        if (largeur) return large() !== avantLargeur;
        if (montre) return luListe() !== avantListe && luListe() !== '';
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
                        : 1200 + r.contenu)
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
        if (appui) {
            // Comme à la main : la souris sur le bouton, enfoncé, puis relâché. L'app demande la liste ou lit le programme à l'appui ; le temps part du clic.
            // « pose » : elle y reste d'abord ce temps-là.
            const souris = (nom) =>
                element.dispatchEvent(
                    new PointerEvent(nom, {
                        bubbles: true,
                        button: 0,
                        isPrimary: true,
                        pointerType: 'mouse',
                    })
                );
            const appuyer = () => {
                souris('pointerdown');
                setTimeout(() => {
                    dernier = 0;
                    r.changements = 0;
                    t0 = performance.now();
                    element.click();
                    requestAnimationFrame(tour);
                }, appui);
            };
            souris('pointerover');
            if (pose) setTimeout(appuyer, pose);
            else appuyer();
            return;
        }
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
        } else if (par === 'choisir') {
            const autre = [...element.options].findIndex(
                (o, i) => i !== element.selectedIndex
            );
            element.selectedIndex = autre;
            element.dispatchEvent(new Event('change', { bubbles: true }));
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
    const {
        arreterLesFlux,
        attendreLeCalme,
        revenir,
        muet,
        survoler,
    } = require('./chaine-flux.cjs');
    const flux = await arreterLesFlux(page);
    const guideImporte = await page
        .evaluate(
            () =>
                new Promise((fin) => {
                    const base = indexedDB.open('ngStorage');
                    base.onerror = () => fin('illisible');
                    base.onsuccess = () => {
                        const db = base.result;
                        const dire = (v) => {
                            db.close();
                            fin(v);
                        };
                        try {
                            const lu = db
                                .transaction('localStorage')
                                .objectStore('localStorage')
                                .get('settings');
                            lu.onsuccess = () =>
                                dire(
                                    lu.result
                                        ? lu.result
                                              .preferUploadedEpgOverXtream ===
                                              true
                                        : 'aucun réglage enregistré'
                                );
                            lu.onerror = () => dire('illisible');
                        } catch {
                            dire('illisible');
                        }
                    };
                })
        )
        .catch(() => 'illisible');
    console.log('le guide importé avant le fournisseur : ' + guideImporte);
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
        guideImporte,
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
            if (e.va) {
                const rate = await aller(page, e).catch((x) =>
                    String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate && e.neuf)
                    console.log(
                        `tour ${tour}, un geste neuf, y aller a raté : ${e.va} — ${rate}`
                    );
                else if (rate) {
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
            if (flux.partis)
                throw new Error(
                    'REFUS : un flux est parti chez le fournisseur ; la mesure s’arrête'
                );
            if (e.muet !== undefined) {
                await muet(e.muet);
                continue;
            }
            if (e.survole !== undefined) {
                const rate = await survoler(page, e.survole).then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(`tour ${tour}, ${rate}`);
                    resultat.etapes.push({
                        ecran: 'survoler',
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            if (e.attend) {
                const la = await page
                    .locator(e.attend)
                    .first()
                    .waitFor({ state: 'visible', timeout: e.delai })
                    .then(
                        () => 'oui',
                        () => 'non'
                    );
                console.log(`tour ${tour}, ${e.attend} : ${la}`);
                continue;
            }
            if (e.touche && !e.geste) {
                // Pas mesuré, et pas toujours là : un champ déjà vide, un plein écran déjà quitté.
                await page.evaluate(
                    (s) =>
                        [...document.querySelectorAll(s)]
                            .find((x) => x.getBoundingClientRect().width > 0)
                            ?.click(),
                    e.touche
                );
                await pause(1200);
                continue;
            }
            if (e.refermer) {
                // Ce que les gestes neufs ont laissé ouvert : une fiche, un menu, le Guide lui-même.
                for (
                    let i = 0;
                    i < 8 && (await page.locator(e.refermer).count());
                    i++
                ) {
                    await page.keyboard.press('Escape');
                    await pause(500);
                }
                const reste = await page.locator(e.refermer).count();
                console.log(`tour ${tour}, refermé : ${reste ? 'NON' : 'oui'}`);
                if (reste)
                    resultat.etapes.push({
                        ecran: `refermer ${e.refermer}`,
                        tour,
                        erreur: 'toujours là après huit Échap',
                    });
                continue;
            }
            if (e.calme || e.revenir) {
                const rate = await (
                    e.calme
                        ? attendreLeCalme(page, flux)
                        : revenir(page, e.revenir)
                ).then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                console.log(
                    `tour ${tour}, ${e.calme ? 'une chaîne choisie' : 'la chaîne refermée'} : ${rate ?? 'oui'} ; flux arrêtés ${flux.arretes}, partis ${flux.partis}`
                );
                if (rate && !e.neuf)
                    resultat.etapes.push({
                        ecran: e.calme
                            ? 'choisir une chaîne'
                            : 'refermer la chaîne',
                        tour,
                        erreur: rate,
                    });
                continue;
            }
            const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent à cette taille de fenêtre';
            }
            if (r.erreur && e.neuf) {
                r.passe = `geste neuf, pas joué : ${r.erreur}`;
                delete r.erreur;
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

module.exports = { SUITE, GESTES, gesteDansLaPage };

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-chaine.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else {
        const racine = require('./main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../..')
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
