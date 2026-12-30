// JETABLE, jamais sur master (la 4, 29 déc. 2026, C731) : posé sur la machine de GitHub à côté des sondes du PC (tools/aurora-speed/f4-compteurs.cjs).
// Sans carte graphique, l'attente entre deux images ne dit rien de l'app (« F7 », c731/RECHERCHE.md) : ici, le temps de processeur.
//   fil      le fil de la page (Performance, TaskDuration) ;
//   tout     le processus de la page et celui du dessin, réunis (SystemInfo, cpuTime) ;
//   dessin   celui du dessin seul, noté.
//   node compteurs.cjs --essai   ses essais
'use strict';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const auDixieme = (ms) => Math.round(ms * 10) / 10;
const milieu = (valeurs) => {
    const t = [...valeurs].sort((a, b) => a - b);
    const m = t.length >> 1;
    return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};

const connexions = new WeakMap();
async function brancher(page) {
    const fil = await page.context().newCDPSession(page);
    // Le temps de processeur ; refusé par la machine, le même compte en temps d'horloge, et le relevé le dit.
    const horloge = await fil
        .send('Performance.enable', { timeDomain: 'threadTicks' })
        .then(
            () => 'processeur',
            async () => {
                await fil.send('Performance.enable');
                return 'horloge';
            }
        );
    const nav = await page.context().browser().newBrowserCDPSession();
    const carte = await nav.send('SystemInfo.getInfo').then(
        ({ gpu }) =>
            [
                gpu.devices?.[0]?.deviceString || 'aucune carte',
                gpu.featureStatus?.gpu_compositing,
                gpu.featureStatus?.rasterization,
            ].join(', '),
        (e) => `carte pas lue : ${String(e.message).slice(0, 80)}`
    );
    return { fil, nav, horloge, carte };
}

/** Le travail fait depuis le début, en ms ; `processus` : ceux de la page et du dessin aussi. */
async function compter(page, processus = true) {
    if (!connexions.has(page)) connexions.set(page, await brancher(page));
    const { fil, nav, horloge, carte } = connexions.get(page);
    const [{ metrics }, { processInfo }] = await Promise.all([
        fil.send('Performance.getMetrics'),
        processus
            ? nav.send('SystemInfo.getProcessInfo')
            : { processInfo: [] },
    ]);
    const de = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
    const somme = (sorte) =>
        processInfo
            .filter((p) => sorte.test(p.type))
            .reduce((s, p) => s + p.cpuTime * 1000, 0);
    return {
        // L'heure de la page, celle de performance.now()
        quand: (de.Timestamp - de.NavigationStart) * 1000,
        fil: de.TaskDuration * 1000,
        page: somme(/^renderer$/i),
        dessin: somme(/^gpu$/i),
        horloge,
        carte,
    };
}

/**
 * La mémoire de la page ramassée AVANT un geste, hors du temps compté (la 3, 30 déc. 2026, 13:50 ; case 5-ACCUEIL-MOLETTE-TRAVAIL-D-UN-COUP-F3). Sans cela, le
 * grand ramassage du navigateur tombe au hasard dans un geste ou un autre, de n'importe quel côté, et y ajoute 80 à 170 ms : 25 passages hauts sur 144 (1207,
 * 1209, 1314), 0 sur 48 avec lui (1316). Rend ce qu'il a enlevé, en Mo, sans limite à tenir (colonne « calme » du relevé, vide sinon à la molette) : une app
 * qui laisserait bien plus à ramasser ne se voit plus dans le temps, elle se lit là, en comparant deux relevés (idée de la 1, 13:51).
 */
async function ramasser(page) {
    if (!connexions.has(page)) connexions.set(page, await brancher(page));
    const { fil } = connexions.get(page);
    const memoire = async () => {
        const { metrics } = await fil.send('Performance.getMetrics');
        return metrics.find((m) => m.name === 'JSHeapUsedSize').value;
    };
    const avant = await memoire();
    await fil.send('HeapProfiler.collectGarbage');
    const enleve = auDixieme((avant - (await memoire())) / 1e6);
    await pause(300);
    return enleve;
}

/** La molette : ce qu'a coûté un défilement, pour 1 000 px. */
function pourMille(avant, apres, r) {
    if (!r.parcouru) return {};
    const un = (cle) => ((apres[cle] - avant[cle]) * 1000) / r.parcouru;
    return {
        fil: auDixieme(un('fil')),
        tout: auDixieme(un('page') + un('dessin')),
        dessin: auDixieme(un('dessin')),
        attente: r.perdu1000,
        longue: r.plusLongue,
        horloge: apres.horloge,
        carte: apres.carte,
    };
}

/** Le défilé : le fil relevé toutes les 50 ms jusqu'à `finir`. */
function guetter(page) {
    let encore = true;
    const releves = [];
    const boucle = (async () => {
        while (encore) {
            releves.push(await compter(page, false));
            await pause(50);
        }
        releves.push(await compter(page, false));
        return releves;
    })();
    boucle.catch(() => undefined);
    return {
        finir: () => {
            encore = false;
            return boucle;
        },
    };
}

/** Le milieu, sur les morceaux d'un passage, du travail du fil dans les 250 ms qui suivent chacun ; `calme` : le même, 1,5 s avant. */
function auxMorceaux(releves, { arrives, debut, fin }) {
    const fait = (t) => {
        const n = releves.findIndex((x) => x.quand >= t);
        if (n < 1) return null;
        const [x, y] = [releves[n - 1], releves[n]];
        return x.fil + ((y.fil - x.fil) * (t - x.quand)) / (y.quand - x.quand);
    };
    const pendant = (de) => {
        const [x, y] = [fait(de), fait(de + 250)];
        return x === null || y === null ? null : y - x;
    };
    // Les mêmes bornes que resumer (measure-defile.cjs)
    const comptes = arrives.filter((a) => a > debut + 1500 && a < fin - 300);
    const lus = (decale) =>
        comptes.map((a) => pendant(a - decale)).filter((x) => x !== null);
    const [apres, avant] = [lus(0), lus(1500)];
    if (!apres.length || !avant.length)
        return { erreur: 'aucun morceau relevé par les compteurs' };
    return {
        fil: auDixieme(milieu(apres)),
        calme: auDixieme(milieu(avant)),
        horloge: releves[0].horloge,
        // Chaque morceau, noté au bout de la carte : le bruit vient-il des morceaux, ou d'un passage à l'autre ? Il ne juge rien.
        carte: `${releves[0].carte} ; ${apres.map(auDixieme).join(' ')}`,
    };
}

module.exports = { ramasser, compter, pourMille, guetter, auxMorceaux };

async function essayer() {
    const assert = require('node:assert/strict');
    const metrique = (fil, quand, tas) => [
        { name: 'JSHeapUsedSize', value: tas },
        { name: 'Timestamp', value: 100 + quand / 1000 },
        { name: 'NavigationStart', value: 100 },
        { name: 'TaskDuration', value: fil / 1000 },
    ];
    /** Une fausse page : `refuse`, le temps de processeur n'y est pas permis. */
    const demandes = [];
    const fausse = (refuse) => {
        let n = 0;
        let tas = 312.34e6;
        const envoyer = async (quoi, params) => {
            demandes.push(quoi);
            if (quoi === 'HeapProfiler.collectGarbage') tas = 180e6;
            if (quoi === 'Performance.enable' && params && refuse)
                throw new Error('Thread time is not supported');
            if (quoi === 'Performance.getMetrics')
                return { metrics: metrique(++n * 30, n * 50, tas) };
            if (quoi === 'SystemInfo.getProcessInfo')
                return {
                    processInfo: [
                        { type: 'browser', cpuTime: 99 },
                        { type: 'renderer', cpuTime: n * 0.1 },
                        { type: 'GPU', cpuTime: n * 0.05 },
                        { type: 'Utility', cpuTime: 99 },
                    ],
                };
            if (quoi === 'SystemInfo.getInfo')
                return {
                    gpu: {
                        devices: [{ deviceString: '' }],
                        featureStatus: {
                            gpu_compositing: 'disabled_software',
                            rasterization: 'disabled_software',
                        },
                    },
                };
            return {};
        };
        const session = async () => ({ send: envoyer });
        return {
            context: () => ({
                newCDPSession: session,
                browser: () => ({ newBrowserCDPSession: session }),
            }),
        };
    };
    const page = fausse(false);
    const [un, deux] = [await compter(page), await compter(page)];
    assert.equal(Math.round(un.quand), 50, 'l’heure de la page');
    assert.deepEqual(
        pourMille(un, deux, { parcouru: 500, perdu1000: 7, plusLongue: 33 }),
        {
            fil: 60,
            tout: 300,
            dessin: 100,
            attente: 7,
            longue: 33,
            horloge: 'processeur',
            carte: 'aucune carte, disabled_software, disabled_software',
        },
        'pour 1 000 px, la page et le dessin seuls'
    );
    assert.deepEqual(pourMille(un, deux, { parcouru: 0 }), {});
    assert.ok(!demandes.includes('HeapProfiler.collectGarbage'), 'compter ne ramasse rien');
    assert.equal(await ramasser(fausse(false)), 132.3, 'ramasser rend ce qu’il a enlevé, en Mo, sur une page neuve aussi');
    assert.deepEqual(
        demandes.slice(-3),
        ['Performance.getMetrics', 'HeapProfiler.collectGarbage', 'Performance.getMetrics'],
        'la mémoire lue juste avant et juste après, rien d’autre'
    );
    assert.equal(
        (await compter(fausse(true))).horloge,
        'horloge',
        'le temps de processeur refusé se dit'
    );
    // Un fil qui travaille 10 ms toutes les 50 ms, et 60 de plus dans les 100 ms qui suivent chaque morceau
    const arrives = [1000, 3000, 9000, 15000, 21000, 39900];
    const fait = (t) =>
        t / 5 +
        arrives.reduce(
            (s, a) => s + 60 * Math.min(1, Math.max(0, (t - a) / 100)),
            0
        );
    const releves = Array.from({ length: 801 }, (_, n) => ({
        quand: n * 50,
        fil: fait(n * 50),
        horloge: 'processeur',
        carte: 'x',
    }));
    assert.deepEqual(
        auxMorceaux(releves, { arrives, debut: 0, fin: 40000 }),
        {
            fil: 110,
            calme: 50,
            horloge: 'processeur',
            carte: 'x ; 110 110 110 110',
        },
        'le travail d’un morceau, et le calme d’avant ; ceux des deux bouts ne comptent pas'
    );
    assert.match(
        auxMorceaux(releves.slice(0, 2), { arrives, debut: 0, fin: 40000 })
            .erreur,
        /aucun morceau/
    );
    const guet = guetter(fausse(false));
    await pause(180);
    assert.ok((await guet.finir()).length >= 3, 'un relevé toutes les 50 ms');
    const muet = guetter({
        context: () => ({
            newCDPSession: async () => {
                throw new Error('page fermée');
            },
        }),
    });
    await pause(20);
    await assert.rejects(muet.finir(), /page fermée/, 'une page fermée se dit');
    console.log('les compteurs : tous leurs essais sont justes');
}
if (require.main === module && process.argv[2] === '--essai')
    essayer().catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
