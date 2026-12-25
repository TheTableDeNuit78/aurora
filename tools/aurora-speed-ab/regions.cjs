// La 3, 25 déc. 2026, 05:30 — ce que coûte chaque boîte d'un écran, ses styles et sa mise en page (ab-regions.ts la joue sur GitHub ; jetable, jamais sur master).
//   peser : dans la page ; chaque boîte cachée puis remise, chronométrée, en descendant dans celles qui pèsent. Les boîtes pareilles vont ensemble,
//           celles qu'on voit d'un côté, celles hors de l'écran de l'autre.
//   dire  : les lancements mis ensemble (le milieu, du plus petit au plus grand), et « <<< » devant ce que la règle retient (ETAT.md, point 3).
'use strict';

function peser({ racine, fois, seuil }) {
    const depart = document.querySelector(racine);
    if (!depart) return [];
    const milieu = (tous) => [...tous].sort((a, b) => a - b)[tous.length >> 1];
    const nom = (boite) =>
        [boite.localName, ...[...boite.classList].filter((c) => !/^(ng-|mat-|mdc-|cdk-)/.test(c)).slice(0, 2)].join('.');
    /** Une boîte « display: contents » n'en est pas une : ses enfants prennent sa place. */
    const enfants = (boite) =>
        [...boite.children].flatMap((e) => {
            if (!(e instanceof HTMLElement)) return [];
            const { display } = getComputedStyle(e);
            return display === 'none' ? [] : display === 'contents' ? enfants(e) : [e];
        });
    const vue = (boite) => {
        const { top, right, bottom, left, width, height } = boite.getBoundingClientRect();
        return (
            width > 0 && height > 0 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth &&
            boite.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        );
    };
    const cout = (boites) => {
        const gardes = boites.map((b) => b.getAttribute('style'));
        const styles = [];
        const places = [];
        for (let i = 0; i <= fois; i++) {
            for (const b of boites) b.style.setProperty('display', 'none', 'important');
            document.documentElement.getBoundingClientRect();
            boites.forEach((b, n) => {
                if (gardes[n] === null) b.removeAttribute('style');
                else b.setAttribute('style', gardes[n]);
            });
            const debut = performance.now();
            void getComputedStyle(boites[0]).color;
            const stylee = performance.now();
            boites[0].getBoundingClientRect();
            const placee = performance.now();
            // Le premier paie ce que la boîte d'avant a laissé.
            if (i === 0) continue;
            styles.push(stylee - debut);
            places.push(placee - stylee);
        }
        return { styles: milieu(styles), place: milieu(places) };
    };
    const compter = (boites, quoi) => boites.reduce((n, b) => n + b.getElementsByTagName(quoi).length, 0);
    const dites = [];
    const noter = (chemin, profondeur, boites, vues) => {
        const ligne = {
            chemin,
            profondeur,
            ...cout(boites),
            boites: boites.length,
            elements: boites.length + compter(boites, '*'),
            options: compter(boites, 'option'),
            vues,
        };
        dites.push(ligne);
        return ligne.styles + ligne.place;
    };
    const ouvrir = (boite, chemin, profondeur) => {
        const groupes = new Map();
        for (const e of enfants(boite)) {
            const vu = vue(e);
            const cle = `${nom(e)}${vu ? '' : ' (hors de l’écran)'}`;
            if (!groupes.has(cle)) groupes.set(cle, { vu, boites: [] });
            groupes.get(cle).boites.push(e);
        }
        for (const [cle, { vu, boites }] of groupes) {
            const ici = `${chemin} > ${cle}`;
            const ms = noter(ici, profondeur, boites, vu);
            if (ms >= seuil && dites.length < 160 && profondeur < 16) ouvrir(boites[0], ici, profondeur + 1);
        }
    };
    noter(nom(depart), 0, [depart], true);
    ouvrir(depart, nom(depart), 1);
    return dites;
}

/** Un écran, ses lancements mis ensemble : une ligne par boîte. */
function dire(ecran, lancements) {
    const joues = lancements.filter((l) => l.length);
    if (!joues.length) return [`=== ${ecran} : rien pesé`];
    const base = joues.reduce((a, b) => (b.length > a.length ? b : a));
    const connus = new Set(base.map((l) => l.chemin));
    const lignes = [...base];
    for (const autre of joues)
        for (const l of autre)
            if (!connus.has(l.chemin)) {
                connus.add(l.chemin);
                lignes.push(l);
            }
    const un = (x) => x.toFixed(1);
    return [
        `=== ${ecran}, ${joues.length} lancements`,
        ...lignes.map((l) => {
            const pareilles = joues.flatMap((j) => j.filter((x) => x.chemin === l.chemin));
            const tri = (de) => pareilles.map(de).sort((a, b) => a - b);
            const tout = tri((x) => x.styles + x.place);
            const milieu = (t) => t[t.length >> 1];
            const cache = !l.vues || (l.options > 0 && l.options * 2 > l.elements);
            return [
                `${milieu(tout) >= 2 && cache ? '<<< ' : ''}${'  '.repeat(l.profondeur)}${un(milieu(tout))} ms (${un(tout[0])} à ${un(tout.at(-1))} ; styles ${un(milieu(tri((x) => x.styles)))}, place ${un(milieu(tri((x) => x.place)))})`,
                `${l.elements} éléments${l.options ? `, dont ${l.options} option` : ''}`,
                `${l.boites > 1 ? `${l.boites} x ` : ''}${l.chemin.split(' > ').at(-1)}${pareilles.length < joues.length ? ` ; vu ${pareilles.length} fois sur ${joues.length}` : ''}`,
            ].join(' ; ');
        }),
    ];
}

module.exports = { peser, dire };
