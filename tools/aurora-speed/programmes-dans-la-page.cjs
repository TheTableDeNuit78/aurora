// La 2, 24 déc. 2026 (5-DIRECT-LIGNES-… et 5-DIRECT-TUILES-PROGRAMME-300-MS-F6) — ce que measure-programmes.cjs joue DANS la page. Chaque fonction y est envoyée
// en texte : rien d'extérieur. Les heures sont celles de la page (performance.now, l'heure des images et celle d'IntersectionObserver : la même origine).
'use strict';

/** Au repos : l'heure de 90 images de suite, pour la durée ordinaire d'une image sur cet écran. */
function reposDansLaPage() {
    return new Promise((fin) => {
        const images = [];
        const tour = (t) => {
            images.push(t);
            if (images.length < 90) requestAnimationFrame(tour);
            else fin(images);
        };
        requestAnimationFrame(tour);
    });
}

/**
 * La liste descendue à vitesse régulière pendant `duree`, puis laissée au repos 1,5 s. Pour chaque chaîne qui ENTRE à l'écran (à moitié vue) : l'heure
 * où on la voit, celle où son programme s'écrit, celle où elle sort. Celles déjà là au départ ne comptent pas : leur programme est venu au repos.
 * Rien ne lit la mise en page pendant la descente : IntersectionObserver et MutationObserver disent tout sans la forcer.
 */
function descendreDansLaPage({ carte, titre, nom, vitesse, duree }) {
    const cartes = [...document.querySelectorAll(carte)].filter(
        (e) => e.getBoundingClientRect().width > 0
    );
    let boite = cartes[0];
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 400 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (!boite)
        return Promise.resolve({ erreur: `rien ne défile autour de ${carte}` });
    // La clé d'une tuile ; une ligne n'en a pas : son nom et son logo.
    const cleDe = (e) => {
        const cle = e.getAttribute('data-catalog-focus-key');
        if (cle) return cle;
        const logo = e.querySelector('img');
        return `${(e.querySelector(nom)?.textContent ?? '').trim()}|${logo ? logo.getAttribute('src') : ''}`;
    };
    const nomDe = (e) => (e.querySelector(nom)?.textContent ?? '').trim();
    const titres = new Map();
    const suivies = new Map();
    const auDepart = new Set();
    let parti = false;
    const yeux = new IntersectionObserver(
        (entrees) => {
            for (const x of entrees) {
                const dedans = x.isIntersecting && x.intersectionRatio >= 0.5;
                if (!parti) {
                    if (dedans) auDepart.add(x.target);
                    continue;
                }
                if (auDepart.has(x.target)) continue;
                const f = suivies.get(x.target);
                if (dedans && !f)
                    suivies.set(x.target, {
                        cle: cleDe(x.target),
                        nom: nomDe(x.target),
                        vue: x.time,
                        partie: null,
                    });
                else if (!dedans && f && f.partie === null) f.partie = x.time;
            }
        },
        { root: boite, threshold: 0.5 }
    );
    const dedansOuLui = (racine, s) => [
        ...(racine.matches(s) ? [racine] : []),
        ...racine.querySelectorAll(s),
    ];
    const naissances = new MutationObserver((lots) => {
        const t = performance.now();
        for (const lot of lots)
            for (const n of lot.addedNodes) {
                if (n.nodeType !== 1) continue;
                for (const e of dedansOuLui(n, carte)) yeux.observe(e);
                for (const x of dedansOuLui(n, titre)) {
                    const e = x.closest(carte);
                    if (e && !titres.has(e)) titres.set(e, t);
                }
            }
    });
    naissances.observe(boite, { childList: true, subtree: true });
    for (const e of cartes) {
        yeux.observe(e);
        if (e.querySelector(titre)) titres.set(e, 0);
    }
    return new Promise((fin) => {
        const place0 = boite.scrollTop;
        const images = [];
        let debut = null;
        const finir = (arret) => {
            yeux.disconnect();
            naissances.disconnect();
            const fait = boite.scrollTop - place0;
            const voulu = (vitesse * duree) / 1000;
            const autres = [...suivies].filter(
                ([e, f]) => e.isConnected && cleDe(e) !== f.cle
            ).length;
            const r = {
                images,
                suivies: [...suivies].map(([e, f]) => ({
                    ...f,
                    titre: titres.has(e) ? titres.get(e) : null,
                })),
                arret,
                fin: performance.now(),
                place0,
                place: boite.scrollTop,
            };
            if (fait < 0.9 * voulu)
                r.erreur = `la liste n'est descendue que de ${Math.round(fait)} px sur ${Math.round(voulu)}`;
            else if (autres)
                r.erreur = `${autres} chaînes ont changé dans la même case : les heures ne sont plus les leurs`;
            else if (!suivies.size)
                r.erreur = 'aucune chaîne n’est entrée à l’écran';
            fin(r);
        };
        const tour = (t) => {
            debut ??= t;
            images.push(t);
            const e = t - debut;
            if (e > duree) return void setTimeout(finir, 1500, t);
            boite.scrollTop = place0 + (vitesse * e) / 1000;
            requestAnimationFrame(tour);
        };
        // Deux images : IntersectionObserver a dit d'abord celles qui sont déjà là.
        requestAnimationFrame(() =>
            requestAnimationFrame(() =>
                setTimeout(() => {
                    parti = true;
                    requestAnimationFrame(tour);
                }, 50)
            )
        );
    });
}

/**
 * Après une descente : la même hauteur remontée écran par écran, au repos. Rend les chaînes qui y montrent un programme (`avec`) ; les autres n'en ont
 * pas sur ce PC, leur attente ne se juge pas. Puis revient en bas, prêt pour la descente suivante.
 */
async function couvrirDansLaPage({ carte, titre, nom, haut, bas }) {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    let boite = [...document.querySelectorAll(carte)].find(
        (e) => e.getBoundingClientRect().width > 0
    );
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 400 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (!boite) return { erreur: `rien ne défile autour de ${carte}` };
    const cleDe = (e) => {
        const cle = e.getAttribute('data-catalog-focus-key');
        if (cle) return cle;
        const logo = e.querySelector('img');
        return `${(e.querySelector(nom)?.textContent ?? '').trim()}|${logo ? logo.getAttribute('src') : ''}`;
    };
    const avec = new Set();
    const sans = new Set();
    const pas = Math.max(100, boite.clientHeight * 0.8);
    for (let place = bas; ; place = Math.max(haut, place - pas)) {
        boite.scrollTop = place;
        // Au repos : 0,9 s au moins, puis tant qu'un programme arrive encore, 3 s au plus.
        let combien = -1;
        for (let ms = 900; ms <= 3000; ms += 300) {
            await pause(ms === 900 ? 900 : 300);
            const n = boite.querySelectorAll(titre).length;
            if (n === combien) break;
            combien = n;
        }
        const cadre = boite.getBoundingClientRect();
        for (const e of boite.querySelectorAll(carte)) {
            const b = e.getBoundingClientRect();
            if (b.bottom <= cadre.top || b.top >= cadre.bottom) continue;
            (e.querySelector(titre) ? avec : sans).add(cleDe(e));
        }
        if (place <= haut) break;
    }
    boite.scrollTop = bas;
    await pause(1500);
    // Deux chaînes au même nom et au même logo, l'une avec, l'autre sans : on ne sait plus laquelle est laquelle.
    return { avec: [...avec].filter((c) => !sans.has(c)), sans: sans.size };
}

/**
 * La 3, 25 déc. 2026 (5-DIRECT-PROGRAMMES-GUIDE-DU-PC-F3) — une catégorie cliquée (`ligne`), et, image par image depuis ce clic : l'heure où sa liste est
 * là (les quatre premiers noms ont changé), puis, tuile par tuile, celle où son programme s'écrit et RESTE : un autre texte sur la même chaîne (celui de
 * la chaîne d'avant dans cette case) la fait repartir. Finie après `calme` ms sans rien de neuf, `max` au plus. Rend les tuiles à l'écran, seules.
 */
function choisirDansLaPage(ligne, { carte, titre, nom, calme, max }) {
    const cartes = () => [...document.querySelectorAll(carte)];
    const texte = (e, s) => (e.querySelector(s)?.textContent ?? '').trim();
    const noms = () =>
        cartes()
            .slice(0, 4)
            .map((e) => texte(e, nom))
            .join('|');
    const avant = noms();
    const venus = new Map();
    return new Promise((fin) => {
        let liste = null;
        let dernier = 0;
        const depart = performance.now();
        ligne.click();
        const tour = () => {
            const ici = performance.now() - depart;
            const lus = liste === null ? noms() : '';
            if (lus && lus !== avant) liste = dernier = ici;
            if (liste !== null)
                for (const e of cartes()) {
                    const cle = e.getAttribute('data-catalog-focus-key');
                    const ecrit = texte(e, titre);
                    if (ecrit === (venus.get(cle)?.ecrit ?? '')) continue;
                    venus.set(cle, { ecrit, ici });
                    dernier = ici;
                }
            if (ici < max && (liste === null || ici - dernier < calme))
                return void requestAnimationFrame(tour);
            const tuiles = cartes()
                .filter((e) => {
                    const { top, bottom } = e.getBoundingClientRect();
                    return bottom + top > 0 && bottom + top < 2 * innerHeight;
                })
                .map((e) => {
                    const v = venus.get(
                        e.getAttribute('data-catalog-focus-key')
                    );
                    return v?.ecrit ? v.ici : null;
                });
            fin({ liste, tuiles });
        };
        requestAnimationFrame(tour);
    });
}

/**
 * La 6, 25 déc. 2026 (5-ACCUEIL-EN-COURS-GUIDE-DU-PC-F7) — la flèche d'une rangée de l'Accueil cliquée (`fleche`), et, image par image depuis ce clic, pour
 * chaque carte qui n'avait pas encore son programme : l'heure où elle arrive à l'écran (à moitié vue), celle où elle n'est plus vide (effacé, il est à réécrire). Finie après
 * `calme` ms sans rien de neuf, `max` au plus. Rend celles qui sont à l'écran à la fin ; `avant` : celles qui l'étaient déjà avant le clic, sans programme.
 */
function tournerDansLaPage(fleche, { carte, titre, calme, max }) {
    const rangee = fleche.parentElement;
    const texte = (e) => (e.querySelector(titre)?.textContent ?? '').trim();
    const suivies = new Map(
        [...rangee.querySelectorAll(carte)]
            .filter((e) => !texte(e))
            .map((e) => [e, { la: false, vue: null, ecrit: '', venu: null }])
    );
    let depart = null;
    let dernier = 0;
    const yeux = new IntersectionObserver(
        (entrees) => {
            for (const x of entrees) {
                const s = suivies.get(x.target);
                const la = x.isIntersecting && x.intersectionRatio >= 0.5;
                if (la === s.la) continue;
                s.la = la;
                if (depart === null) continue;
                dernier = x.time - depart;
                if (la) s.vue ??= dernier;
            }
        },
        { root: rangee, threshold: 0.5 }
    );
    for (const e of suivies.keys()) yeux.observe(e);
    return new Promise((fin) => {
        const tour = () => {
            const ici = performance.now() - depart;
            for (const [e, s] of suivies) {
                const ecrit = texte(e);
                if (ecrit === s.ecrit) continue;
                // Remplacé par celui du fournisseur : la carte n'est pas restée vide, son attente était finie.
                if (!s.ecrit) s.venu = ici;
                s.ecrit = ecrit;
                dernier = ici;
            }
            if (ici < max && ici - dernier < calme)
                return void requestAnimationFrame(tour);
            yeux.disconnect();
            fin({
                avant,
                cartes: [...suivies]
                    .filter(([e, s]) => s.la && e.isConnected)
                    .map(([, s]) => ({
                        vue: s.vue,
                        venu: s.ecrit ? s.venu : null,
                    })),
            });
        };
        let avant = 0;
        // Deux images : IntersectionObserver a dit d'abord celles qui sont déjà là.
        requestAnimationFrame(() =>
            requestAnimationFrame(() =>
                setTimeout(() => {
                    avant = [...suivies.values()].filter((s) => s.la).length;
                    depart = performance.now();
                    fleche.click();
                    requestAnimationFrame(tour);
                }, 50)
            )
        );
    });
}

module.exports = {
    choisirDansLaPage,
    tournerDansLaPage,
    reposDansLaPage,
    descendreDansLaPage,
    couvrirDansLaPage,
};
