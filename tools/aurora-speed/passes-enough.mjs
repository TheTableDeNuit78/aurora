#!/usr/bin/env node
// Can a third pass still change what the speed locks say? (window 6, 25 Dec 2026; Hugo at 0:33, the brakes of the measures.) The judge
// (check-speed-locks.mjs) reads nothing but medians: once two passes are there, the third can only put each median somewhere between the
// two. A lock that holds at both ends holds whatever the third reads, one that falls at both ends for the same reason falls: the pass is
// worth playing only when it can still tip a lock. Of 58 series already replayed, 24 could stop there, and the third had changed none.
// Only to JUDGE ceilings already set (run-speed-locks.sh names them, pass.sh asks here): a measure that SETS one keeps its three passes.
// What stopping gives up: a gesture that fails, or a window that changes, on the third pass alone.
// Usage: node passes-enough.mjs <the pass's out dir> <its ceilings files in this folder, a,b — or all> <1 when the pass has no animations>
// Exit: 0, and why: the pass can change nothing; 1: it counts; 2: unreadable. Whoever asks plays it on anything but 0.
// Its tests: check-speed-locks.test.mjs (what it decides), pass.test.cjs (what pass.sh does with it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    allCeilings,
    over,
    readPasses,
    stat,
    windows,
} from './check-speed-locks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KINDS = ['cout', 'reduit', 'normal', 'calme'];

/** The medians a measure can still end on: its own after three passes; after two, both ends, and their middle, judged if no third comes. */
function medians(passes, where) {
    const s = stat(passes, where);
    if (!s) return [null];
    return passes.length > 2 ? [s.med] : [s.min, s.med, s.max];
}

/**
 * Which side's third pass can still change what these ceilings say: `reduced` as soon as one lock, or the witness, is not settled;
 * `normal` only when what is not settled reads the normal passes (the fades' cost, normalMax).
 */
export function stillOpen(normal, reduced, ceilings) {
    const { temoin, verrous } = ceilings;
    const witness = medians(reduced, temoin);
    const loaded = witness.map((w) => w === null || w > temoin.reduitMax);
    const open = { normal: false, reduced: new Set(loaded).size > 1 };
    for (const lock of verrous) {
        const ns = medians(normal, lock);
        const rs = medians(reduced, lock);
        // « rien mesuré »: this lock falls, whatever a third pass reads.
        if (ns[0] === null || (rs[0] === null && !lock.seulAvecAnimations))
            continue;
        const seen = ns.flatMap((n) =>
            rs.flatMap((r) =>
                witness.map((w) =>
                    over(lock, temoin, { normal: n, reduced: r, witness: w })
                )
            )
        );
        // Over the same ceiling everywhere: it falls. Over one at an end and over another at the other end, it may still hold in between.
        if (KINDS.some((kind) => seen.every((o) => kind in o))) continue;
        const unsettled = KINDS.filter((kind) => seen.some((o) => kind in o));
        if (!unsettled.length) continue;
        open.reduced = true;
        if (unsettled.includes('cout') || unsettled.includes('normal'))
            open.normal = true;
    }
    return open;
}

function main([out, names, withoutAnimations]) {
    if (!out || !names) {
        console.error(
            'Usage : node passes-enough.mjs <dossier du passage> <plafonds,… ou all> <1 : sans animations>'
        );
        return 2;
    }
    const side = (name) =>
        path.join(
            path.dirname(out),
            path.basename(out).replace(/(^|-)(?:normal|reduit)$/, `$1${name}`)
        );
    const normal = readPasses(side('normal'));
    // One directory alone (Series first, a sheet opened again, the first loading): its passes are both sides, as for the judge.
    const alone = side('normal') === side('reduit');
    const reduced = alone ? normal : readPasses(side('reduit'));
    if (normal.length < 2 || reduced.length < 2) return 1;
    if (!windows([...normal, ...reduced]).same) return 1;
    const files =
        names === 'all'
            ? allCeilings()
            : names.split(',').map((f) => path.join(HERE, f));
    const ceilings = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    const mine = alone || withoutAnimations === '1' ? 'reduced' : 'normal';
    if (ceilings.some((c) => stillOpen(normal, reduced, c)[mine])) return 1;
    const locks = ceilings.reduce((n, c) => n + c.verrous.length, 0);
    console.log(
        `après 2 passages, un 3e ne change plus aucun des ${locks} verrous, quel que soit son temps`
    );
    return 0;
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    try {
        process.exitCode = main(process.argv.slice(2));
    } catch (e) {
        console.error(`ILLISIBLE : ${e.message}`);
        process.exitCode = 2;
    }
}
