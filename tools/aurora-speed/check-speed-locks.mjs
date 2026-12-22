#!/usr/bin/env node
// Aurora's speed locks for the four screens (Home, Movies, Series, Live, and what is inside them): the ms ceiling of every
// slowness already brought down, so that it cannot creep back unseen (Hugo, 27 Nov 2026 at 00:32 and 00:43; CLAUDE.md,
// « Chaque lenteur baissée reçoit un verrou »). IPTVnator's own ratchet (tools/performance) counts calls and mutations; this
// one reads milliseconds, measured on the hidden desktop by measure.cjs, so it judges each ceiling against a series taken
// twice — with the app's animations and without them (prefers-reduced-motion) — and against a witness screen:
//   - costMax: normal − without animations, what the fades cost; it barely depends on the machine's load;
//   - reducedMax / normalMax: absolute ceilings, judged only when the witness is under its own (otherwise the machine is
//     loaded: exit 3, run again later);
//   - calme { temoinMax, reduitMax }: a tighter ceiling without animations, judged only when the witness is at or under
//     temoinMax — a quiet machine. The launch needs both: 404 ms on a quiet machine (witness 23), 527-536 ms under the
//     other windows' load (witness 32-34), so one ceiling is either too loose to see a slip or falls on load alone.
// Every window keeps its own ceilings-<window>.json (never the same file); a ceiling is raised only with a written reason.
// Usage: node tools/aurora-speed/check-speed-locks.mjs <normal dir> <reduced dir> [ceilings-*.json …]
// Exit: 0 all pass · 1 a lock fell · 2 unreadable input · 3 a witness is over its ceiling (absolute ceilings not judged).
// Its test: node --test tools/aurora-speed/check-speed-locks.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function median(values) {
    const s = [...values].sort((a, b) => a - b);
    return s.length % 2
        ? s[(s.length - 1) / 2]
        : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
}

/** Every passage-N.json of a series directory, in order. */
export function readPasses(dir) {
    const files = fs
        .readdirSync(dir)
        .filter((f) => /^passage-\d+\.json$/.test(f))
        .sort();
    if (!files.length) throw new Error(`no passage-N.json in ${dir}`);
    return files.map((f) =>
        JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    );
}

/**
 * Median, min and max of one measure over the passes; null when one pass saw nothing. The launch is no step: `ecran:
 * 'demarrage'` reads each pass's `demarrage` (premierRegard, accueilContenu, accueilComplet: ms from the window's
 * start), so the launch's speed-ups — the database worker started with the window (5521bd4f0), the theme before
 * Angular (6b3c336c4) — have their ceiling too (C148 a).
 */
export function stat(passes, { ecran, tour, mesure }) {
    const steps = passes.map((p) =>
        ecran === 'demarrage'
            ? p.demarrage
            : p.etapes.find(
                  (e) => e.ecran === ecran && Number(e.tour) === Number(tour)
              )
    );
    if (steps.some((e) => !e || e.erreur || typeof e[mesure] !== 'number'))
        return null;
    const v = steps.map((e) => e[mesure]);
    return { med: median(v), min: Math.min(...v), max: Math.max(...v) };
}

/** Judges one ceilings file against a normal and a reduced series. */
export function judge(normalPasses, reducedPasses, ceilings) {
    const w = ceilings.temoin;
    const ws = stat(reducedPasses, w);
    const loaded = !ws || ws.med > w.reduitMax;
    const rows = ceilings.verrous.map((lock) => {
        const n = stat(normalPasses, lock);
        const r = stat(reducedPasses, lock);
        const faults = [];
        if (!n || !r) faults.push('rien mesuré');
        const cost = n && r ? n.med - r.med : null;
        if (
            cost !== null &&
            typeof lock.coutMax === 'number' &&
            cost > lock.coutMax
        )
            faults.push(`coût ${cost} > ${lock.coutMax}`);
        if (
            !loaded &&
            r &&
            typeof lock.reduitMax === 'number' &&
            r.med > lock.reduitMax
        )
            faults.push(`sans animations ${r.med} > ${lock.reduitMax}`);
        if (
            !loaded &&
            n &&
            typeof lock.normalMax === 'number' &&
            n.med > lock.normalMax
        )
            faults.push(`normal ${n.med} > ${lock.normalMax}`);
        const calm = lock.calme;
        const quiet = Boolean(calm && ws && ws.med <= calm.temoinMax);
        if (quiet && r && r.med > calm.reduitMax)
            faults.push(
                `au calme (témoin ${ws.med} ≤ ${calm.temoinMax}) sans animations ${r.med} > ${calm.reduitMax}`
            );
        return { lock, normal: n, reduced: r, cost, faults, quiet };
    });
    return {
        witness: { ...w, stat: ws, loaded },
        rows,
        fell: rows.some((r) => r.faults.length),
    };
}

function format(s) {
    return s ? `${s.med} (${s.min}–${s.max})` : 'rien';
}

function main(argv) {
    const [normalDir, reducedDir, ...given] = argv;
    if (!normalDir || !reducedDir) {
        console.error(
            'Usage : node check-speed-locks.mjs <normal> <sans animations> [ceilings-*.json …]'
        );
        return 2;
    }
    const files = given.length
        ? given
        : fs
              .readdirSync(HERE)
              .filter((f) => /^ceilings-.+\.json$/.test(f))
              .sort()
              .map((f) => path.join(HERE, f));
    let normal;
    let reduced;
    try {
        normal = readPasses(normalDir);
        reduced = readPasses(reducedDir);
    } catch (e) {
        console.error(`ILLISIBLE : ${e.message}`);
        return 2;
    }
    console.log(
        `${normal.length} passages normaux, ${reduced.length} sans animations`
    );
    let fell = false;
    let loaded = false;
    for (const file of files) {
        const result = judge(
            normal,
            reduced,
            JSON.parse(fs.readFileSync(file, 'utf8'))
        );
        const w = result.witness;
        console.log(
            `\n${path.basename(file)} — témoin : ${w.nom} : ${format(w.stat)} ms, plafond ${w.reduitMax} → ${
                w.loaded
                    ? 'AU-DESSUS : machine chargée, les plafonds absolus ne sont pas jugés'
                    : 'ok'
            }`
        );
        console.log(
            '| Verrou | normal | sans animations | coût (plafond) | sans animations (plafond) | |'
        );
        console.log('|---|---|---|---|---|---|');
        for (const r of result.rows) {
            console.log(
                `| ${r.lock.nom} | ${format(r.normal)} | ${format(r.reduced)} | ${r.cost ?? '—'} (${r.lock.coutMax ?? '—'}) | ${
                    r.reduced ? r.reduced.med : '—'
                } (${r.lock.reduitMax ?? '—'}${w.loaded ? ', pas jugé' : ''}${
                    r.lock.calme
                        ? ` ; au calme ${r.lock.calme.reduitMax}${r.quiet ? '' : ', pas jugé'}`
                        : ''
                }) | ${
                    r.faults.length
                        ? `**TOMBE** : ${r.faults.join(' ; ')}`
                        : 'passe'
                } |`
            );
        }
        fell ||= result.fell;
        loaded ||= w.loaded;
    }
    if (fell) {
        console.log(
            '\nUN VERROU TOMBE : lire la lenteur, puis la corriger ; un plafond ne se relève que sur une raison écrite.'
        );
        return 1;
    }
    return loaded ? 3 : 0;
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = main(process.argv.slice(2));
}
