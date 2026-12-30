// La 4, 22 déc. 2026 — un geste de lecture et sa mesure, DANS la page (la fonction y est envoyée en texte : rien d'extérieur). Mêmes champs que le banc
// de la 5 (gestes-lecteur/dans-la-page.cjs) : « contenu », « apresImage », « complet », « longues », « erreur ».
// Ce qui change : l'effet « image », la 1re image d'une AUTRE vidéo. Le « joue » de la 5 compterait ici les images de l'épisode d'avant, qui avance
// encore pendant que le suivant se demande.
'use strict';

/**
 * sur : ce qu'on touche ; touche : au clavier ; par: 'bord' : la souris entre dessus, sans cliquer.
 * image : la 1re image de la vidéo chargée depuis le geste, à cette seconde du film au moins (une reprise peut montrer le début avant de sauter).
 * vu / parti : ce sélecteur se voit, ou plus ; change : le texte de ce repère n'est plus celui d'avant.
 */
async function gesteDansLaPage({
    geste,
    sur,
    par,
    touche,
    image,
    vu,
    parti,
    change,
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
    const texte = () =>
        document.querySelector(change)?.textContent.trim() ?? '';
    const element = sur
        ? ([...document.querySelectorAll(sur)].filter(place)[0] ?? null)
        : null;
    if (sur && !element)
        return Promise.resolve({
            ecran: geste,
            erreur: `rien à toucher : ${sur}`,
        });
    if (element?.disabled)
        return Promise.resolve({ ecran: geste, erreur: `inerte : ${sur}` });
    if (change && !texte())
        return Promise.resolve({
            ecran: geste,
            erreur: `rien à lire avant le geste : ${change}`,
        });
    if (image === undefined && !vu && !parti && !change)
        return Promise.resolve({ ecran: geste, erreur: 'aucun effet attendu' });

    const avant = change ? texte() : '';
    const enImage = image !== undefined;
    let suivie = null;
    let montree = false;
    let suivante = null;
    let fini = false;
    const fait = () =>
        (!enImage || (montree && vis(suivie))) &&
        (!vu || voir(vu)) &&
        (!parti || !voir(parti)) &&
        (!change || (!!texte() && texte() !== avant));
    if (fait())
        return Promise.resolve({
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        });

    // Comme une vraie main (5-SONDE-LECTURE-CLIQUE-SANS-SOURIS-F4) : la souris se pose, appuie, puis clique. L'app demande d'avance au survol et à
    // l'appui (le détail du film, la place du compte) ; cliqué sans eux, un film attendait deux allers-retours que Hugo n'attend pas. Le temps part du clic.
    if (element && !touche && par !== 'bord') {
        // Une main n'entre jamais deux fois au même point. Sans coordonnées, toutes les entrées étaient en (0, 0) : au 2e tour, l'app prenait la vitrine
        // pour une page qui tourne sous une souris immobile (SheetPrefetchWait.entered) et ne demandait rien d'avance.
        const cadre = element.getBoundingClientRect();
        const entree = (window.__entreesDeSouris =
            (window.__entreesDeSouris ?? 0) + 1);
        const clientX = Math.round(
            cadre.left + 1 + (entree % Math.max(1, Math.floor(cadre.width) - 2))
        );
        const clientY = Math.round(cadre.top + cadre.height / 2);
        const souris = (type, bubbles, button) =>
            element.dispatchEvent(
                new PointerEvent(type, {
                    bubbles,
                    cancelable: bubbles,
                    button,
                    isPrimary: true,
                    pointerType: 'mouse',
                    clientX,
                    clientY,
                    screenX: window.screenX + clientX,
                    screenY: window.screenY + clientY,
                })
            );
        const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
        souris('pointerover', true, -1);
        souris('pointerenter', false, -1);
        await attendre(300);
        souris('pointerdown', true, 0);
        await attendre(80);
        if (!place(element))
            return { ecran: geste, erreur: `parti pendant le survol : ${sur}` };
        if (fait())
            return {
                ecran: geste,
                erreur: 'l’effet attendu est venu avant le clic',
            };
    }

    // « loadstart » dit qu'une source neuve se charge, que l'app garde sa balise ou en crée une. Pas « emptied » : une balise qu'on vide le dit aussi.
    const charge = (e) => {
        const v = e.target;
        if (v?.tagName !== 'VIDEO') return;
        suivie = v;
        montree = false;
        suivante = null;
        const une = (_, m) => {
            if (fini || v !== suivie || suivante !== null) return;
            if (m.mediaTime < image) return v.requestVideoFrameCallback(une);
            suivante = performance.now();
            montree = true;
        };
        v.requestVideoFrameCallback(une);
        // Prêt avant que le lecteur le prenne (demandé à l'appui) : son image se voit au dessin suivant. requestVideoFrameCallback ne dit alors que celle
        // d'APRÈS, un 24e de seconde plus tard au moins. Deux tours : le dessin qui la montre est fait. L'autre temps reste écrit (« suivante »).
        if (v.readyState >= 2 && !v.seeking && v.currentTime >= image)
            requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                    if (!fini && v === suivie) montree = true;
                })
            );
    };
    const ZONES =
        'app-web-player-view, app-player-controls, app-portal-inline-player, .fullscreen-channel-panel, [data-test-id="aurora-loading-screen"]';
    // La barre du temps glisse tant que le film avance : ce n'est pas l'effet du geste.
    const TOUJOURS = 'app-player-timeline';
    const anime = () =>
        document.getAnimations().some((a) => {
            const e = a.effect?.target;
            return (
                a.playState === 'running' &&
                e &&
                a.effect.getComputedTiming().endTime !== Infinity &&
                e.closest(ZONES) &&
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
            ...(enImage ? { moments: {} } : {}),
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
        // Où part le temps, du clic à l'image : chaque étape de la vidéo neuve, à sa 1re fois. Rien de mesuré n'en dépend.
        const ETAPES = [
            'loadstart',
            'loadedmetadata',
            'loadeddata',
            'seeking',
            'seeked',
        ];
        const etape = (e) => {
            if (e.target !== suivie || r.contenu !== null) return;
            // Une source de plus : les étapes de celle d'avant ne comptent plus.
            if (e.type === 'loadstart') r.moments = { clic: r.moments.clic };
            r.moments[e.type] ??= Math.round(ms());
        };
        const finir = (erreur) => {
            fini = true;
            blocages.disconnect();
            document.removeEventListener('loadstart', charge, true);
            for (const nom of ETAPES)
                document.removeEventListener(nom, etape, true);
            if (erreur) r.erreur = erreur;
            if (suivante !== null) r.suivante = Math.round(suivante - t0);
            fin(r);
        };
        const tour = () => {
            const t = ms();
            if (r.contenu === null) {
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
                if (anime()) bouge = Math.round(t);
                const calme = t - bouge > 400;
                if (calme && r.complet === null) r.complet = bouge;
                if ((calme && r.apresImage !== null) || t > r.contenu + 4000)
                    return finir();
            }
            requestAnimationFrame(tour);
        };
        if (enImage) document.addEventListener('loadstart', charge, true);
        // Après « charge », qui dit quelle vidéo est suivie.
        if (enImage)
            for (const nom of ETAPES)
                document.addEventListener(nom, etape, true);
        t0 = performance.now();
        // Sur le corps de la page : le panneau des épisodes met le curseur dans sa recherche, où une touche s'écrit au lieu d'agir.
        if (touche)
            for (const nom of ['keydown', 'keyup'])
                document.body.dispatchEvent(
                    new KeyboardEvent(nom, {
                        ...touche,
                        bubbles: true,
                        composed: true,
                        cancelable: true,
                    })
                );
        else if (par === 'bord') {
            const b = element.getBoundingClientRect();
            element.dispatchEvent(
                new PointerEvent('pointerenter', {
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true,
                    button: -1,
                    clientX: b.left + b.width / 2,
                    clientY: b.top + b.height / 2,
                })
            );
        } else element.click();
        if (enImage) r.moments.clic = Math.round(ms());
        requestAnimationFrame(tour);
    });
}

module.exports = { gesteDansLaPage };
