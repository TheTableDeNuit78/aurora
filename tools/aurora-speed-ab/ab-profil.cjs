// La 3, 25 déc. 2026 — où passe le temps d'un geste : le profil du processeur et la trace de Chrome, coupés du clic au contenu, avec les noms du
// vrai code (la page est bâtie avec ses « .map »). ab-profil.ts les prend sur GitHub ; lire-profil.cjs remet le texte entier au PC.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { SourceMap } = require('node:module');

const MARQUE = 'geste-t0';
const r1 = (x) => Math.round(x * 10) / 10;

/** D'une place de la page bâtie à sa ligne d'origine. */
function origines(web) {
    const cartes = new Map(
        fs
            .readdirSync(web, { recursive: true })
            .map(String)
            .filter((f) => f.endsWith('.js.map'))
            .map((f) => [path.basename(f).slice(0, -4), path.join(web, f)])
    );
    const lues = new Map();
    const vues = new Map();
    const lire = (nom) => {
        if (!lues.has(nom)) {
            const brut = JSON.parse(fs.readFileSync(cartes.get(nom), 'utf8'));
            lues.set(nom, {
                // hintScreens ajoute une ligne en tête (startup-code-hints.cjs) : la carte ne la connaît pas.
                ajoute: fs
                    .readFileSync(cartes.get(nom).slice(0, -4), 'utf8')
                    .startsWith('//# functionsCalledOnLoad=')
                    ? 1
                    : 0,
                carte: new SourceMap(brut),
                textes: new Map(
                    brut.sources.map((s, i) => [
                        s,
                        (brut.sourcesContent?.[i] ?? '').split('\n'),
                    ])
                ),
            });
        }
        return lues.get(nom);
    };
    return ({ url, lineNumber, columnNumber, functionName }) => {
        const nom = path.basename((url || '').replace(/[?#].*$/, ''));
        const cle = `${nom}:${lineNumber}:${columnNumber}:${functionName}`;
        if (vues.has(cle)) return vues.get(cle);
        let dit = {
            fichier: nom || '(natif)',
            ligne: nom ? lineNumber + 1 : 0,
            texte: functionName || '(anonyme)',
        };
        if (cartes.has(nom)) {
            const { ajoute, carte, textes } = lire(nom);
            const e = carte.findEntry(lineNumber - ajoute, columnNumber);
            if (e?.originalSource)
                dit = {
                    fichier: e.originalSource
                        .replace(/^(\.\.?\/)+/, '')
                        .replace(/^.*node_modules\//, 'nm/'),
                    ligne: e.originalLine + 1,
                    texte: (
                        textes.get(e.originalSource)?.[e.originalLine] ?? ''
                    )
                        .trim()
                        .slice(0, 80),
                };
        }
        const mot = `${dit.fichier}:${dit.ligne} « ${dit.texte} »`;
        vues.set(cle, mot);
        return mot;
    };
}

/** Le profil entre deux instants (µs) : par sorte, et par fonction, son temps à elle (« soi ») et avec tout ce qu'elle appelle (« tout »). */
function couperProfil(profil, de, a, origine) {
    const noeuds = new Map(profil.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of profil.nodes)
        for (const c of n.children ?? []) parent.set(c, n.id);
    const sortes = { js: 0, horsJs: 0, gc: 0, libre: 0 };
    const soi = new Map();
    const tout = new Map();
    const plus = (m, k, ms) => m.set(k, (m.get(k) ?? 0) + ms);
    const { samples, timeDeltas } = profil;
    let t = profil.startTime;
    for (let i = 0; i < samples.length; i++) {
        t += timeDeltas[i];
        const fin =
            i + 1 < samples.length ? t + timeDeltas[i + 1] : profil.endTime;
        const ms = (Math.min(fin, a) - Math.max(t, de)) / 1000;
        if (!(ms > 0)) continue;
        const nom = noeuds.get(samples[i]).callFrame.functionName;
        if (nom === '(idle)') sortes.libre += ms;
        else if (nom === '(program)' || nom === '(root)') sortes.horsJs += ms;
        else {
            if (nom === '(garbage collector)') sortes.gc += ms;
            else sortes.js += ms;
            const pile = new Set();
            for (let id = samples[i]; id !== undefined; id = parent.get(id)) {
                const cadre = noeuds.get(id).callFrame;
                if (cadre.functionName !== '(root)') pile.add(origine(cadre));
            }
            plus(soi, [...pile][0], ms);
            for (const mot of pile) plus(tout, mot, ms);
        }
    }
    return { sortes, soi, tout };
}

/** Les appels des bibliothèques qui disent QUI travaille ; les autres (la détection d'Angular qui descend) sont traversés sans se dire. */
const A_DIRE =
    /destroy|activate|createComponent|navigat|recogni|resolve|cleanup|dispose|insertBefore|nativeRemove|addStyles|removeStyles|afterRender|runEffects|runRootEffects|scheduleCallback|\btick\b/i;

/** Qui appelle qui, entre deux instants : notre code, ce que fait le navigateur, et les appels de A_DIRE. « ms » : avec tout ce qui est dessous. */
function couperArbre(profil, de, a, origine) {
    const noeuds = new Map(profil.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of profil.nodes)
        for (const c of n.children ?? []) parent.set(c, n.id);
    const chemins = new Map();
    const chemin = (id) => {
        if (chemins.has(id)) return chemins.get(id);
        const cadres = [];
        for (let i = id; i !== undefined; i = parent.get(i)) {
            const cadre = noeuds.get(i).callFrame;
            if (/^\((root|program)\)$/.test(cadre.functionName)) continue;
            const mot = origine(cadre);
            if (/^(apps|libs|\(natif\))/.test(mot) || A_DIRE.test(mot))
                if (cadres[0] !== mot) cadres.unshift(mot);
        }
        chemins.set(id, cadres);
        return cadres;
    };
    const racine = { ms: 0, sous: new Map() };
    const { samples, timeDeltas } = profil;
    let t = profil.startTime;
    for (let i = 0; i < samples.length; i++) {
        t += timeDeltas[i];
        const fin =
            i + 1 < samples.length ? t + timeDeltas[i + 1] : profil.endTime;
        const ms = (Math.min(fin, a) - Math.max(t, de)) / 1000;
        if (!(ms > 0)) continue;
        if (noeuds.get(samples[i]).callFrame.functionName === '(idle)')
            continue;
        let ici = racine;
        ici.ms += ms;
        for (const mot of chemin(samples[i])) {
            if (!ici.sous.has(mot)) ici.sous.set(mot, { ms: 0, sous: new Map() });
            ici = ici.sous.get(mot);
            ici.ms += ms;
        }
    }
    return racine;
}

/** Les arbres de plusieurs passages, en un seul, à la moyenne. */
function fondreArbres(arbres) {
    const racine = { ms: 0, sous: new Map() };
    const verser = (de, vers) => {
        vers.ms += de.ms / arbres.length;
        for (const [mot, n] of de.sous) {
            if (!vers.sous.has(mot))
                vers.sous.set(mot, { ms: 0, sous: new Map() });
            verser(n, vers.sous.get(mot));
        }
    };
    for (const arbre of arbres) verser(arbre, racine);
    return racine;
}

/** L'arbre en lignes, le plus gros d'abord ; une branche qui tient dans une seule autre se dit sur la même ligne. */
function direArbre(arbre, seuil = 1, combien = 90) {
    const lignes = [];
    const court = (mot) =>
        mot
            .replace(/^(.*\/)?([^/]+:\d+) /, '$2 ')
            .replace(/« (.{0,60}).* »$/, '« $1 »');
    const descendre = (n, marge) => {
        for (let [mot, enfant] of [...n.sous].sort(
            (p, q) => q[1].ms - p[1].ms
        )) {
            if (enfant.ms < seuil || lignes.length >= combien) return;
            const noms = [court(mot)];
            for (;;) {
                const [seul] = [...enfant.sous].sort(
                    (p, q) => q[1].ms - p[1].ms
                );
                if (!seul || seul[1].ms < enfant.ms * 0.93) break;
                if (noms.length < 3) noms.push(court(seul[0]));
                else noms[2] = court(seul[0]);
                enfant = seul[1];
            }
            lignes.push(`${marge}${r1(enfant.ms)} ${noms.join(' > ')}`);
            descendre(enfant, `${marge} `);
        }
    };
    descendre(arbre, ' ');
    return lignes;
}

/** Les évènements d'un fil entre deux instants :le temps propre de chacun, et ceux du dessus (les tâches). */
function couperFil(evenements, de, a) {
    const x = evenements
        .filter(
            (e) => e.ph === 'X' && e.dur > 0 && e.ts < a && e.ts + e.dur > de
        )
        .sort((p, q) => p.ts - q.ts || q.dur - p.dur);
    const parNom = new Map();
    const taches = [];
    const forcees = [];
    const pile = [];
    const duree = (e) =>
        (Math.min(e.ts + e.dur, a) - Math.max(e.ts, de)) / 1000;
    const noter = (nom, ms, fois) => {
        const n = parNom.get(nom) ?? { ms: 0, fois: 0 };
        n.ms += ms;
        n.fois += fois;
        parNom.set(nom, n);
    };
    for (const e of x) {
        while (pile.length && pile.at(-1).ts + pile.at(-1).dur <= e.ts)
            pile.pop();
        const ms = duree(e);
        noter(e.name, ms, 1);
        if (pile.length) noter(pile.at(-1).name, -ms, 0);
        else taches.push({ debut: (Math.max(e.ts, de) - de) / 1000, ms, e });
        if (
            /^(Layout|UpdateLayoutTree)$/.test(e.name) &&
            pile.some((p) =>
                /FunctionCall|RunMicrotasks|EvaluateScript/.test(p.name)
            )
        ) {
            const cadres =
                e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace;
            forcees.push({ nom: e.name, ms, cadre: cadres?.[0] });
        }
        pile.push(e);
    }
    return { parNom, taches, forcees };
}

/**
 * Un geste, une fois. « profil » : Profiler.stop ; « trace » : ses évènements, avec la marque posée au clic ; les deux ont la même horloge
 * (µs, monotone). « contenu » et « complet » : ce que la sonde a dit (measure-gestes.cjs), en ms depuis le clic.
 */
function resumer({ profil, trace, contenu, complet, apresImage, origine }) {
    const marque = trace.find((e) => e.name === MARQUE);
    if (!marque) throw new Error('la marque du clic n’est pas dans la trace');
    const de = marque.ts;
    const a = de + contenu * 1000;
    const page = trace.filter(
        (e) => e.pid === marque.pid && e.tid === marque.tid
    );
    const { parNom, taches, forcees } = couperFil(page, de, a);
    const cpu = couperProfil(profil, de, a, origine);
    const lieu = (cadre) =>
        cadre
            ? origine({
                  url: cadre.url,
                  lineNumber: cadre.lineNumber - 1,
                  columnNumber: cadre.columnNumber - 1,
                  functionName: cadre.functionName,
              })
            : 'le navigateur';
    // Chaque calcul de styles et chaque mise en page, dans l'ordre : combien d'éléments, et qui l'a demandé.
    const calculs = page
        .filter(
            (e) =>
                e.ph === 'X' &&
                /^(Layout|UpdateLayoutTree)$/.test(e.name) &&
                e.ts < a &&
                e.ts + e.dur > de
        )
        .sort((p, q) => p.ts - q.ts)
        .map((e) => ({
            nom: e.name === 'Layout' ? 'mise en page' : 'styles',
            debut: (e.ts - de) / 1000,
            ms: e.dur / 1000,
            elements:
                e.args?.elementCount ?? e.args?.beginData?.dirtyObjects ?? 0,
            ou: lieu((e.args?.beginData?.stackTrace ?? [])[0]),
        }));
    const dedans = (e) => e.ts >= de && e.ts <= a;
    // Le prix de chaque sélecteur (la machine qui le demande) : son temps, ses essais, ses réussites.
    const selecteurs = new Map();
    for (const e of trace)
        if (e.name === 'SelectorStats' && e.pid === marque.pid && dedans(e))
            for (const s of e.args?.selector_stats?.selector_timings ?? []) {
                const n = selecteurs.get(s.selector) ?? { us: 0, essais: 0, justes: 0 };
                const cle = Object.keys(s).find((k) => /elapsed/.test(k));
                n.us += Number(s[cle] ?? 0);
                n.essais += Number(s.match_attempts ?? 0);
                n.justes += Number(s.match_count ?? 0);
                selecteurs.set(s.selector, n);
            }
    // Pourquoi un élément est recalculé.
    const raisons = new Map();
    for (const e of trace)
        if (/InvalidationTracking$/.test(e.name) && e.pid === marque.pid && dedans(e)) {
            const d = e.args?.data ?? {};
            const mot = [e.name.replace('InvalidationTracking', ''), d.reason, d.extraData, d.selectorPart, d.changedClass]
                .filter(Boolean)
                .join(' · ');
            raisons.set(mot, (raisons.get(mot) ?? 0) + 1);
        }
    // Les autres fils (le moteur, la base, la carte graphique) : ce qui les occupe pendant ce temps.
    const noms = new Map(
        trace
            .filter(
                (e) => e.ph === 'M' && /^(thread|process)_name$/.test(e.name)
            )
            .map((e) => [
                e.name === 'process_name' ? `${e.pid}` : `${e.pid}/${e.tid}`,
                e.args?.name,
            ])
    );
    const fils = new Map();
    for (const e of trace)
        if (!(e.pid === marque.pid && e.tid === marque.tid) && e.ph === 'X') {
            const cle = `${e.pid}/${e.tid}`;
            if (!fils.has(cle)) fils.set(cle, []);
            fils.get(cle).push(e);
        }
    const autres = new Map();
    const fond = new Map();
    for (const [cle, liste] of fils) {
        if (cle.startsWith(`${marque.pid}/`))
            for (const [mot, { ms }] of couperFil(liste, de, a).parNom)
                fond.set(mot, (fond.get(mot) ?? 0) + ms);
        const pris = couperFil(liste, de, a).taches.reduce(
            (s, t) => s + t.ms,
            0
        );
        const nom = `${noms.get(cle.split('/')[0]) ?? '?'} ${noms.get(cle) ?? '?'}`;
        autres.set(nom, (autres.get(nom) ?? 0) + pris);
    }
    return {
        contenu,
        complet,
        apresImage,
        ...cpu,
        arbre: couperArbre(profil, de, a, origine),
        travail: parNom,
        forcees: forcees.map(({ nom, ms, cadre }) => ({
            nom,
            ms,
            // La trace compte les lignes et les colonnes à partir de 1, le profil à partir de 0.
            ou: cadre
                ? origine({
                      url: cadre.url,
                      lineNumber: cadre.lineNumber - 1,
                      columnNumber: cadre.columnNumber - 1,
                      functionName: cadre.functionName,
                  })
                : '?',
        })),
        autres,
        calculs,
        selecteurs,
        raisons,
        fond,
        taches: taches
            .filter((t) => t.ms >= 1.5)
            .map((t) => ({
                debut: t.debut,
                ms: t.ms,
                fait: [
                    ...couperFil(
                        page,
                        de + t.debut * 1000,
                        de + (t.debut + t.ms) * 1000
                    ).parNom,
                ]
                    .filter(([, n]) => n.ms >= 1)
                    .sort((p, q) => q[1].ms - p[1].ms)
                    .slice(0, 7)
                    .map(([nom, n]) => `${nom} ${r1(n.ms)}`),
                quoi: [
                    ...couperProfil(
                        profil,
                        de + t.debut * 1000,
                        de + (t.debut + t.ms) * 1000,
                        origine
                    ).tout,
                ]
                    .filter(([mot]) => /^(apps|libs)\//.test(mot))
                    .sort((p, q) => q[1] - p[1])
                    .slice(0, 4)
                    .map(([mot, ms]) => `${r1(ms)} ${mot}`),
            })),
    };
}

/** La moyenne des passages d'un geste, en texte. */
function dire(titre, passages) {
    const n = passages.length;
    if (!n) return `=== ${titre} : aucun passage lu`;
    const tries = [...passages].sort((p, q) => p.contenu - q.contenu);
    const milieu = tries[Math.floor(n / 2)];
    const moyenne = (lire) => passages.reduce((s, p) => s + lire(p), 0) / n;
    const fondre = (lire) => {
        const m = new Map();
        for (const p of passages)
            for (const [k, v] of lire(p)) m.set(k, (m.get(k) ?? 0) + v / n);
        return [...m].sort((p, q) => q[1] - p[1]);
    };
    const lignes = (liste, combien, seuil) =>
        liste
            .filter(([, ms]) => ms >= seuil)
            .slice(0, combien)
            .map(([mot, ms]) => `  ${String(r1(ms)).padStart(6)}  ${mot}`);
    const travail = new Map();
    for (const p of passages)
        for (const [nom, { ms, fois }] of p.travail) {
            const t = travail.get(nom) ?? { ms: 0, fois: 0 };
            t.ms += ms / n;
            t.fois += fois / n;
            travail.set(nom, t);
        }
    const tout = fondre((p) => p.tout);
    const aNous = ([mot]) => /^(apps|libs)\//.test(mot);
    const forcees = fondre((p) => {
        const m = new Map();
        for (const f of p.forcees) {
            const mot = `${f.nom} ${f.ou}`;
            m.set(mot, (m.get(mot) ?? 0) + f.ms);
        }
        return m;
    });
    return [
        `=== ${titre} : ${n} passages ; contenu ${tries.map((p) => p.contenu).join(' ')} ; milieu ${milieu.contenu}, image ${milieu.apresImage}, complet ${milieu.complet}`,
        `la page, du clic au contenu : JS ${r1(moyenne((p) => p.sortes.js))}, hors JS ${r1(moyenne((p) => p.sortes.horsJs))}, mémoire ${r1(moyenne((p) => p.sortes.gc))}, libre ${r1(moyenne((p) => p.sortes.libre))}`,
        `son travail, trace : ${[...travail]
            .filter(([, t]) => t.ms >= 0.5)
            .sort((p, q) => q[1].ms - p[1].ms)
            .slice(0, 14)
            .map(([nom, t]) => `${nom} ${r1(t.ms)} (${r1(t.fois)} fois)`)
            .join(' ; ')}`,
        `les autres fils : ${fondre((p) => p.autres)
            .filter(([, ms]) => ms >= 2)
            .slice(0, 8)
            .map(([nom, ms]) => `${nom} ${r1(ms)}`)
            .join(' ; ')}`,
        `les autres fils de la page, en détail : ${fondre((p) => p.fond)
            .filter(([, ms]) => ms >= 1.5)
            .slice(0, 10)
            .map(([nom, ms]) => `${nom} ${r1(ms)}`)
            .join(' ; ')}`,
        `éléments recalculés, par passage : ${passages
            .map((p) =>
                p.calculs
                    .filter((c) => c.nom === 'styles')
                    .reduce((s, c) => s + c.elements, 0)
            )
            .sort((p, q) => p - q)
            .join(' ')}`,
        `les calculs du passage du milieu (début, ms, éléments ; entre crochets, le milieu de ce rang sur les passages au même compte) :`,
        ...milieu.calculs.map((c, i) => {
            const memes = passages
                .filter((p) => p.calculs.length === milieu.calculs.length)
                .map((p) => p.calculs[i].ms)
                .sort((p, q) => p - q);
            return `  ${r1(c.debut)} ${c.nom} ${r1(c.ms)} (${c.elements}) [${r1(memes[Math.floor(memes.length / 2)])}] ${c.ou}`;
        }),
        ...(milieu.selecteurs.size
            ? [
                  `les sélecteurs, passage du milieu : ${milieu.selecteurs.size}, ${r1([...milieu.selecteurs.values()].reduce((s, x) => s + x.us, 0) / 1000)} ms`,
                  ...[...milieu.selecteurs]
                      .sort((p, q) => q[1].us - p[1].us)
                      .slice(0, 60)
                      .map(([mot, x]) => `  ${Math.round(x.us)} µs, ${x.essais} essais, ${x.justes} justes : ${mot.slice(0, 160)}`),
              ]
            : []),
        ...(milieu.raisons.size
            ? [
                  'pourquoi un élément est recalculé, passage du milieu :',
                  ...[...milieu.raisons]
                      .sort((p, q) => q[1] - p[1])
                      .slice(0, 30)
                      .map(([mot, n]) => `  ${n} x ${mot.slice(0, 160)}`),
              ]
            : []),
        `mises en page demandées par le code : ${r1(moyenne((p) => p.forcees.length))} par passage`,
        ...lignes(forcees, 8, 0.2),
        `les tâches du passage du milieu (${milieu.contenu} ms) :`,
        ...milieu.taches.map(
            (t) =>
                `  ${r1(t.debut)} → ${r1(t.debut + t.ms)} (${r1(t.ms)}) [${t.fait.join(', ')}] ${t.quoi.join(' | ')}`
        ),
        'le temps propre :',
        ...lignes(
            fondre((p) => p.soi),
            30,
            0.3
        ),
        'avec ce qu’elle appelle, notre code :',
        ...lignes(tout.filter(aNous), 45, 0.8),
        'avec ce qu’elle appelle, les bibliothèques :',
        ...lignes(
            tout.filter((x) => !aNous(x)),
            14,
            2
        ),
        // Le 1er tour seul, et un geste d'au moins 60 ms : GitHub ne garde que huit morceaux.
        ...(/tour 1$/.test(titre) && milieu.contenu >= 60
            ? [
                  'qui appelle qui :',
                  ...direArbre(fondreArbres(passages.map((p) => p.arbre))),
              ]
            : []),
    ].join('\n');
}

/** Ce que le 1er tour paie en plus du 2e : la différence des moyennes, par sorte de travail et par fonction. */
function comparer(titre, premiers, seconds) {
    if (!premiers.length || !seconds.length)
        return `=== ${titre} : rien à comparer`;
    const moyenne = (passages, lire) => {
        const m = new Map();
        for (const p of passages)
            for (const [k, v] of lire(p))
                m.set(k, (m.get(k) ?? 0) + v / passages.length);
        return m;
    };
    const lignes = (lire, combien, seuil) => {
        const [un, deux] = [premiers, seconds].map((p) => moyenne(p, lire));
        return [...new Set([...un.keys(), ...deux.keys()])]
            .map((k) => [k, un.get(k) ?? 0, deux.get(k) ?? 0])
            .filter(([, a, b]) => a - b >= seuil)
            .sort((p, q) => q[1] - q[2] - (p[1] - p[2]))
            .slice(0, combien)
            .map(
                ([mot, a, b]) =>
                    `  +${r1(a - b)}  ${mot} (${r1(a)} contre ${r1(b)})`
            );
    };
    return [
        `=== ${titre}, ce que le 1er tour paie en plus du 2e`,
        'le travail, trace :',
        ...lignes((p) => [...p.travail].map(([k, t]) => [k, t.ms]), 25, 0.3),
        'le temps propre :',
        ...lignes((p) => p.soi, 45, 0.4),
        'avec ce qu’elle appelle, notre code :',
        ...lignes(
            (p) => [...p.tout].filter(([mot]) => /^(apps|libs)\//.test(mot)),
            60,
            1
        ),
    ].join('\n');
}

module.exports = {
    MARQUE,
    origines,
    couperProfil,
    couperArbre,
    fondreArbres,
    direArbre,
    couperFil,
    resumer,
    dire,
    comparer,
};
