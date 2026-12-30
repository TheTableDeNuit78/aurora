// La 8, 22 déc. 2026 — 5-GESTES-F1 et 5-AUTRES-ECRANS-F1, les gestes du TÉLÉPHONE : ce que gesteDansLaPage de la 1 (serie-5/gestes/measure-gestes.cjs)
// ne mesure pas. Chaque fonction est envoyée en texte dans la page : rien d'extérieur dedans.
'use strict';

/**
 * Le panneau qui glisse (le tiroir, la page des catégories) : posé contre le bord gauche, ou sorti de l'écran, en ms depuis l'appel. Une
 * transition CSS ne change aucun attribut : le « complet » de la 1 ne la voit pas. null : déjà là avant, ou jamais venu (8 s).
 */
function quandPose({ panneau, parti }) {
    const t0 = performance.now();
    const etat = () => {
        const e = document.querySelector(panneau);
        if (!e) return 'parti';
        const r = e.getBoundingClientRect();
        if (
            getComputedStyle(e).visibility === 'hidden' ||
            r.right <= 0 ||
            r.left >= innerWidth
        )
            return 'parti';
        return Math.abs(r.left) < 0.5 ? 'pose' : 'glisse';
    };
    const voulu = parti ? 'parti' : 'pose';
    if (etat() === voulu) return Promise.resolve(null);
    return new Promise((fin) => {
        const tour = () => {
            const t = performance.now() - t0;
            if (etat() === voulu) fin(Math.round(t));
            else if (t > 8000) fin(null);
            else requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}

/**
 * Avant un défilement au doigt. Deux choses : le voile de la barre (phone-page-scroll.ts), depuis le 1er défilement — ou, vers le haut,
 * depuis l'arrivée tout en haut — ; et les images du fil principal tant que la page bouge (une image > 50 ms : 3 sautées à 60 par seconde).
 */
function armerDefilement({ versLeHaut }) {
    const barre = document.querySelector('.app-rail');
    if (!barre) return 'barre absente';
    const voile = () => barre.classList.contains('is-over-content');
    const d = {
        avant: voile(),
        depart: null,
        premier: null,
        dernier: null,
        de: null,
        a: null,
        voile: null,
        voilePeint: null,
        images: [],
        longues: [],
    };
    if (d.avant !== versLeHaut)
        return versLeHaut
            ? 'la page est déjà en haut (barre sans voile)'
            : 'la barre a déjà son voile';
    const auDefilement = (e) => {
        const z = e.target === document ? document.scrollingElement : e.target;
        // Une rangée glissée sur le côté ne compte pas (la même règle que phone-page-scroll.ts).
        if (!z || z.scrollHeight <= z.clientHeight + 1) return;
        const t = performance.now();
        d.premier ??= t;
        d.de ??= Math.round(z.scrollTop);
        d.dernier = t;
        d.a = Math.round(z.scrollTop);
        if (!versLeHaut || z.scrollTop <= 0) d.depart ??= t;
    };
    addEventListener('scroll', auDefilement, { capture: true, passive: true });
    const guet = new PerformanceObserver((l) =>
        d.longues.push(
            ...l.getEntries().map((e) => ({ t: e.startTime, ms: e.duration }))
        )
    );
    guet.observe({ type: 'longtask' });
    let precedente = null;
    let vivant = true;
    const tour = (t) => {
        if (precedente !== null) d.images.push({ t, ms: t - precedente });
        precedente = t;
        if (d.voile === null && d.depart !== null && voile() !== d.avant) {
            d.voile = performance.now() - d.depart;
            const canal = new MessageChannel();
            canal.port1.onmessage = () =>
                (d.voilePeint = performance.now() - d.depart);
            canal.port2.postMessage(0);
        }
        if (vivant) requestAnimationFrame(tour);
    };
    requestAnimationFrame(tour);
    window.__finirDefilement = () => {
        vivant = false;
        removeEventListener('scroll', auDefilement, { capture: true });
        guet.disconnect();
        if (d.premier === null) return { erreur: 'rien n’a défilé' };
        const pendant = (x) => x.t >= d.premier && x.t <= d.dernier + 100;
        const images = d.images.filter(pendant).map((x) => x.ms);
        const longues = d.longues.filter(pendant).map((x) => x.ms);
        const r = {
            contenu: d.voile === null ? null : Math.round(d.voile),
            apresImage: d.voilePeint === null ? null : Math.round(d.voilePeint),
            pireImage: Math.round(Math.max(0, ...images)),
            imagesLentes: images.filter((ms) => ms > 50).length,
            images: images.length,
            tacheLongue: Math.round(Math.max(0, ...longues)),
            tachesLongues: longues.length,
            de: d.de,
            a: d.a,
            duree: Math.round(d.dernier - d.premier),
        };
        if (d.depart === null)
            r.erreur = `la page n’est pas revenue tout en haut (${d.a} px)`;
        else if (d.voile === null)
            r.erreur = 'le voile de la barre n’a pas changé';
        return r;
    };
    return null;
}

/**
 * Posée au début de chaque page : après un clic qui recharge l'app (se relier au PC), le temps depuis ce clic, d'une page à l'autre
 * (Date.now(), noté dans sessionStorage juste avant). « demande » : la page neuve commence ; « contenu » : l'effet attendu se voit.
 */
function guetApresRechargement({ cle, vu }) {
    let depart = 0;
    try {
        depart = Number(sessionStorage.getItem(cle));
        sessionStorage.removeItem(cle);
    } catch {
        return; // about:blank : pas de sessionStorage
    }
    if (!depart) return;
    const r = { demande: Date.now() - depart, contenu: null, apresImage: null };
    const voir = () => {
        const e = document.querySelector(vu);
        if (!e) return false;
        const b = e.getBoundingClientRect();
        return (
            b.width > 0 &&
            b.height > 0 &&
            b.top < innerHeight &&
            b.bottom > 0 &&
            getComputedStyle(e).visibility !== 'hidden'
        );
    };
    const tour = () => {
        if (!voir()) return requestAnimationFrame(tour);
        r.contenu = Date.now() - depart;
        const canal = new MessageChannel();
        canal.port1.onmessage = () => {
            r.apresImage = Date.now() - depart;
            window.__apresRechargement = r;
        };
        canal.port2.postMessage(0);
    };
    requestAnimationFrame(tour);
}

/**
 * Le doigt : du toucher au « click » que l'app reçoit. gesteDansLaPage part de element.click(), donc sans lui ; un navigateur qui attendrait
 * un 2e toucher (300 ms) se verrait ici, jamais dans les autres chiffres.
 */
function guetDuDoigt() {
    window.__doigt = new Promise((fin) => {
        let touche = 0;
        addEventListener('touchstart', (e) => (touche = e.timeStamp), {
            capture: true,
            once: true,
            passive: true,
        });
        addEventListener(
            'click',
            () => fin(Math.round(performance.now() - touche)),
            { capture: true, once: true }
        );
    });
}

module.exports = {
    quandPose,
    armerDefilement,
    guetApresRechargement,
    guetDuDoigt,
};
