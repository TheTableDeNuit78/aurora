// La 2, 22 déc. 2026 — 5-DEPART-MESURES-F2 : les écrans que tools/aurora-speed/measure.cjs n'ouvre pas encore, dans L'EXE, sur le
// bureau caché : Favoris, Historique, Téléchargements, Comptes, Réglages, Guide TV, Recherche, la fiche d'un acteur. Deux tours (à froid,
// puis déjà ouvert). Rien n'est lu chez le fournisseur par la sonde ; aucune vidéo n'est lancée.
// Les temps se prennent DANS LA PAGE, depuis le clic, image par image, comme measure.cjs :
//   - « contenu » : le 1er élément de l'écran, visible à l'œil (ni caché, ni sous 5 % d'opacité, lui et ses parents) ;
//   - « apresImage » : l'image qui l'a montré est peinte (un MessageChannel posté depuis elle) ;
//   - « complet » : le dernier changement VISIBLE (un texte, un élément, une image arrivée), une fois 1,2 s sans rien de neuf ;
//     null si ça bouge encore au bout de 8 s.
// Une capture après chaque étape (<sortie>-<étape>.png) prouve quel écran a été mesuré. Une étape sans cible le dit (« erreur »).
//   node measure-pages.cjs <port> <sortie.json> [--sans-animations]
'use strict';
const fs = require('fs');
const { chromium } = require('@playwright/test');
const [port, sortie, option] = process.argv.slice(2);
if (require.main === module && (!port || !sortie)) {
    console.error(
        'usage : node measure-pages.cjs <port> <sortie.json> [--sans-animations]'
    );
    process.exit(2);
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (id) => `[data-test-id="${id}"]`;

// ecran, ce qui se clique, ce qui doit se voir, et ce qui ne doit plus se voir (un squelette)
// « sousLeBord » : dessiné sous le bas de la fenêtre compte aussi, comme dans measure.cjs (5-SONDE-FILMS-AFFICHES-SOUS-LE-BORD-F5). Dans une
// fenêtre de 681 px, la vitrine de Films pousse la première affiche dessous, et « Reprendre » la première ligne de l'Historique (la 7, 26 déc.
// 2026) : la sonde les attendait 15 s, puis n'avait plus d'affiche à cliquer. La page ne défile pas.
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const ECRANS = {
    favoris: {
        cible: onglet('favorites'),
        contenu: '.fav-family__title, .fav-empty__title',
    },
    historique: {
        cible: onglet('history'),
        contenu: '.hist-day .hist-row, .hist-empty__title',
        sans: '.hist-list--skeleton',
        sousLeBord: true,
    },
    telechargements: {
        cible: onglet('downloads'),
        contenu: `${T('downloads-tabs')}`,
        sans: '.downloads__skeleton',
    },
    comptes: {
        cible: onglet('accounts'),
        contenu: `${T('account-poster')} .poster__name, app-source-row`,
    },
    reglages: {
        cible: T('bar-settings'),
        contenu: `${T('settings-page-header')}`,
    },
    accueil: { cible: T('bar-brand'), contenu: '.rails-page img' },
    films: {
        cible: onglet('movies'),
        contenu: 'app-grid-list mat-card:not(.grid-card--tile)',
        sousLeBord: true,
    }, // sans les tuiles du Direct d'où l'on vient (vues à 4 ms, 10:27)
    direct: { cible: onglet('live'), contenu: '.channel-tile-name' },
    guide: { cible: T('xtream-epg-guide'), contenu: '.epg-guide-row__block' },
    recherche: {
        entree: '#workspace-shell-search-input',
        mot: 'star',
        contenu:
            'app-search-layout .results-container app-content-card .content-card',
    }, // la carte même : son hôte n'a pas de taille (la 3, 22 déc., 11:48)
    fiche: {
        cible: 'app-grid-list mat-card',
        contenu: 'app-content-hero .details__title',
        sousLeBord: true,
    },
    acteur: { cible: '.person', contenu: 'app-actor-view h1' },
};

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

function etapeDansLaPage({ ecran, cible, entree, contenu, sans, sousLeBord }) {
    const vis = (e, dessous = false) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (
            r.width <= 0 ||
            r.height <= 0 ||
            r.bottom <= 0 ||
            (!dessous && r.top >= innerHeight) ||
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
    const voir = (sel) =>
        [...document.querySelectorAll(sel)].find((e) => vis(e, sousLeBord));
    const element = entree ? document.querySelector(entree) : voir(cible);
    if (!element)
        return Promise.resolve({
            ecran,
            erreur: `rien à cliquer : ${entree || cible}`,
        });
    // Déjà là avant le clic, il se lirait « 2 ms » : une erreur, jamais un temps, comme la sonde des gestes.
    if (voir(contenu) && !(sans && voir(sans)))
        return Promise.resolve({
            ecran,
            erreur: 'le contenu attendu est déjà là avant le clic',
        });
    return new Promise((fin) => {
        const r = {
            ecran,
            contenu: null,
            apresImage: null,
            complet: null,
            changements: 0,
        };
        let dernier = null;
        const bouges = [];
        let t0 = 0;
        const ms = () => performance.now() - t0;
        // Un changement compte s'il se voit : le nœud, ou son parent pour un texte.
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
                if (m.type === 'characterData') noter(m.target);
                for (const n of m.addedNodes)
                    if (n.nodeType === 1 || (n.nodeType === 3 && n.data.trim()))
                        noter(n);
                // Une cale de la grille, vide : les rangées hors de l'écran ont pris sa place, rien ne bouge à l'œil (la 3 l'a vu, 24 déc. 2026).
                const cale = [...m.removedNodes].some((n) =>
                    n.classList?.contains('grid-list__spacer')
                );
                if (cale) r.cale = Math.round(ms());
                else if (m.removedNodes.length && !m.addedNodes.length)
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
            if (r.contenu === null && voir(contenu) && !(sans && voir(sans))) {
                r.contenu = Math.round(t);
                suivre();
                const canal = new MessageChannel();
                canal.port1.onmessage = () => (r.apresImage = Math.round(ms()));
                canal.port2.postMessage(0);
            }
            const calme =
                r.contenu !== null &&
                t - Math.max(dernier ?? 0, r.contenu) > 1200;
            if (
                (calme && r.apresImage !== null) ||
                t > (r.contenu === null ? 15000 : 8000 + r.contenu)
            ) {
                guet.disconnect();
                document.removeEventListener('load', image, true);
                if (calme)
                    r.complet = Math.round(Math.max(dernier ?? 0, r.contenu));
                r.url = location.href
                    .split('/web/')
                    .pop()
                    .split('?')[0]
                    .replace(/[0-9a-f-]{36}/, '<compte>');
                fin(r);
            } else requestAnimationFrame(tour);
        };
        // Branché à « contenu » : avant, rien n'est à juger, et le guet pèserait sur la page qui travaille.
        const suivre = () =>
            guet.observe(document.body, {
                subtree: true,
                childList: true,
                characterData: true,
            });
        document.addEventListener('load', image, true);
        t0 = performance.now();
        if (entree)
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Enter',
                    code: 'Enter',
                    keyCode: 13,
                    bubbles: true,
                    cancelable: true,
                })
            );
        else element.click();
        requestAnimationFrame(tour);
    });
}

async function etape(page, ecran) {
    const e = ECRANS[ecran];
    if (e.entree) {
        // Le mot est déjà dans le champ : le temps part de la touche Entrée.
        const champ = page.locator(e.entree);
        if (!(await champ.count()))
            return { ecran, erreur: `pas de champ ${e.entree}` };
        await champ.focus();
        await champ.fill(e.mot);
        await pause(300);
    } else {
        // Un onglet passé sous « ⋯ » : l'ouvrir d'abord, hors du temps mesuré. Un acteur : le faire venir à l'écran.
        const vus = page.locator(e.cible);
        let visible = false;
        for (let i = 0; i < 40 && !visible; i++) {
            for (const l of await vus.all())
                visible ||= await l.isVisible().catch(() => false);
            if (!visible && ecran !== 'acteur') break;
            if (!visible) await pause(250);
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
        if (ecran === 'acteur' && visible) {
            await vus
                .first()
                .scrollIntoViewIfNeeded()
                .catch(() => undefined);
            await pause(700);
        }
    }
    return page.evaluate(etapeDansLaPage, { ecran, ...e });
}

// Le Guide TV ne s'ouvre que pendant une lecture : measure-lecture.cjs le mesure avec cette même étape.
module.exports = { ECRANS, etapeDansLaPage };

if (require.main === module)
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
        await page.waitForFunction(
            (s) =>
                document.querySelector(s) &&
                !document.querySelector('.aurora-intro'),
            T('bar-brand'),
            { timeout: 60000 }
        );
        await page
            .waitForFunction(
                () =>
                    [...document.querySelectorAll('.rails-page img')].filter(
                        (i) => i.complete && i.naturalWidth > 0
                    ).length >= 5,
                null,
                { timeout: 30000 }
            )
            .catch(() => undefined);
        await pause(2000);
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
        // « * » : un pas pour arriver à l'écran mesuré, gardé lui aussi (il sert de témoin : measure.cjs le mesure déjà)
        const unTour = [
            'favoris',
            'historique',
            'telechargements',
            'comptes',
            'reglages',
            'accueil',
            'recherche',
            'direct',
            'films',
            'fiche',
            'acteur',
        ];
        for (const tour of [1, 2])
            for (const ecran of unTour) {
                const r = await etape(page, ecran).catch((e) => ({
                    ecran,
                    erreur: String(e.message).split('\n')[0].slice(0, 200),
                }));
                r.tour = tour;
                resultat.etapes.push(r);
                console.log(JSON.stringify(r));
                if (tour === 1)
                    await page
                        .screenshot({
                            path: sortie.replace(/\.json$/, `-${ecran}.png`),
                        })
                        .catch(() => undefined);
                await pause(1500);
            }
        resultat.fin = new Date().toISOString();
        fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
        // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, node sort seul, et sans ce code il rendait 0 (10:25,
        // trois écrans sans mesure et « code 0 »).
        process.exitCode = resultat.etapes.some(
            (e) => e.erreur || e.contenu === null
        )
            ? 1
            : 0;
        const cdp = await nav.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => undefined);
        process.exit();
    })().catch(async (e) => {
        console.error('ERREUR', e.message);
        try {
            const nav = await chromium.connectOverCDP(
                `http://127.0.0.1:${port}`
            );
            const cdp = await nav.newBrowserCDPSession();
            await cdp.send('Browser.close').catch(() => undefined);
        } catch {
            // L'exe est déjà fermé.
        }
        process.exit(1);
    });
