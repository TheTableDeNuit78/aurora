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
//   - seulAvecAnimations: a button drawn only with the animations (the hero's pause and play, window 1, 24 Dec 2026): the reduced series
//     has nothing to read, normalMax alone judges it. Without that word on the lock, a side that saw nothing still makes it fall.
// Every window keeps its own ceilings-<window>.json (never the same file); a ceiling is raised only with a written reason.
// Usage: node tools/aurora-speed/check-speed-locks.mjs <normal dir> <reduced dir> [ceilings-*.json …]
// The window measured (measure.cjs's « vue », window 4, 15 Dec 2026, 3R-VERROUS-TOMBES-12DEC-F5): printed first; when the passes
// did not all measure the same window (its CSS px and density), nothing is judged — a bigger window paints more, so its slower
// times would make a lock fall on the window, not on the app (on the screen switched off, the hidden desktop is 1024×768: C541).
// A series measured before the « vue » existed is judged as before.
// The sheet measured (measure.cjs's « pending », window 4, 22 Dec 2026, 5-SONDE-FICHE-TETE-OU-ENTIERE-F4): printed too. A film the
// profile's copy already keeps is drawn whole at once, a film never opened shows its head alone first: two drawings, two times. From
// 28 Nov on, the copy kept the film of the « fiche » tour, and ceilings posed on the head alone judged the whole sheet. A lock may now
// say the sheet its ceiling was measured on (`fiche`: 'tete' or 'entiere'): on the other one it is not judged, and that is said; nor
// is any lock of a tour whose passes did not all measure the same sheet. A measure needs a lock judged on the sheet really seen (two
// locks, one per sheet, always give one): without it, exit 3. A series measured before « pending » is judged as before.
// Exit: 0 all pass · 1 a lock fell · 2 unreadable input · 3 a witness is over its ceiling (absolute ceilings not judged), the
// window changed from one pass to another (nothing judged): run again; or a measure has no lock for the sheet measured (said).
// « dessin » (window 4, 23 Dec 2026): a sheet kept waiting for its provider is judged from its address to its first image. On the click
// alone, the ceiling had to leave room for the answer (0 to 150 ms): a drawing almost twice as long would have passed under it (4-9).
// « depuis »: 'programme' (window 4, 25 Dec 2026, 5-LANCEMENT-CHRONO-PART-DE-LA-PAGE-F4): a time of the launch counted from the program's
// start, measure.cjs's « duProgramme » added to it. Counted from the page alone, it grew when the page came to open earlier (340 → 167 ms
// after the program): a launch no slower as a whole went over its ceiling. A pass without « duProgramme »: nothing measured, the lock falls.
// « partie » (window 2, 25 Dec 2026, 5-FICHE-MUETTE-SEULE-ROUGE-FAUX-F2): a measure played in part (measure-fiches-rouvertes.cjs) says in each pass
// the screens it set out to play. The locks of the other screens were not asked for: said, not judged; they used to fall, « rien mesuré », a false red.
// A screen of the part that saw nothing still falls. A pass without that word, or two passes of two parts: the whole sheet is judged.
// « tours » in a ceilings file (window 7, 25 Dec 2026, 5-MESURE-TOURS-DE-PLUS-F7): its ceilings were posed on passes of that many rounds
// (SPEED_ROUNDS, measure-gestes.cjs), and are judged so: the 2nd round and the later ones together, three values a side at least, however few
// the launches: from the 2nd round on, one launch adds nothing to another for the middle gesture (0 %, against 13 % from round to round; 42
// series of four launches or more), and each costs almost a round. A 1st round is timed once a launch: no ceiling of a 1st round in such a file.
// Without the word: the 2nd round alone, as before.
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

/** The step of one pass that a lock reads; the launch is no step: `ecran: 'demarrage'` reads the pass's `demarrage`. */
function stepOf(pass, { ecran, tour }) {
    return ecran === 'demarrage'
        ? pass.demarrage
        : pass.etapes.find(
              (e) => e.ecran === ecran && Number(e.tour) === Number(tour)
          );
}

/** One measure of a step, as measure.cjs wrote it; « dessin », and a time counted from the program's start, are read from two of them. */
function valueOf(step, { mesure, depuis }) {
    if (depuis === 'programme')
        return typeof step.duProgramme === 'number' &&
            typeof step[mesure] === 'number'
            ? step.duProgramme + step[mesure]
            : null;
    if (mesure !== 'dessin') return step[mesure];
    return typeof step.adresse === 'number' && typeof step.contenu === 'number'
        ? step.contenu - step.adresse
        : null;
}

/** How many values a side needs, in a part of fewer launches and more rounds: under three, one unlucky round makes the median. */
const VALUES = 3;

/**
 * Every value a lock reads over the passes; null when one pass saw nothing on the lock's own round. With `rounds`, a lock of the 2nd round reads
 * the later ones too: one that failed drops itself alone, the pass has already its own.
 */
function valuesOf(passes, lock, rounds = 2) {
    const values = [];
    for (const pass of passes) {
        const own = stepOf(pass, lock);
        const value = own && !own.erreur ? valueOf(own, lock) : null;
        if (typeof value !== 'number') return null;
        values.push(value);
        for (let tour = 3; Number(lock.tour) === 2 && tour <= rounds; tour++) {
            const later = stepOf(pass, { ...lock, tour });
            const more = later && !later.erreur ? valueOf(later, lock) : null;
            if (typeof more === 'number') values.push(more);
        }
    }
    return values;
}

/** Why a lock of a part played in fewer launches says nothing; null when each side that was seen has its values. */
function tooFew(sides, rounds) {
    const least = Math.min(...sides.filter(Boolean).map((v) => v.length));
    return rounds > 2 && least < VALUES
        ? `${least} valeur${least > 1 ? 's' : ''} seulement, il en faut ${VALUES}`
        : null;
}

/**
 * Median, min and max of one measure over the passes; null when one pass saw nothing. The launch's own measures
 * (premierRegard, accueilContenu, accueilComplet: ms from the window's start) are read the same way, so its
 * speed-ups — the database worker started with the window (5521bd4f0), the theme before Angular (6b3c336c4) —
 * have their ceiling too (C148 a).
 */
export function stat(passes, lock, rounds) {
    const v = valuesOf(passes, lock, rounds);
    return v && { med: median(v), min: Math.min(...v), max: Math.max(...v) };
}

/**
 * The windows the passes measured (measure.cjs's `vue`), one entry per window — « L×H à dpr », its screens and its number of
 * passes —, and `unknown`, the passes measured before the `vue` existed. `same` is true when every pass measured one window, or
 * when none says (an older series: judged as before); a known window beside an unknown one proves nothing, so it is not the same.
 */
export function windows(passes) {
    const byWindow = new Map();
    let unknown = 0;
    for (const p of passes) {
        const v = p.vue;
        if (
            !v ||
            typeof v.largeur !== 'number' ||
            typeof v.hauteur !== 'number' ||
            typeof v.dpr !== 'number'
        ) {
            unknown++;
            continue;
        }
        const fenetre = `${v.largeur}×${v.hauteur} à ${v.dpr}`;
        const ecran = v.ecran
            ? `${v.ecran.largeur}×${v.ecran.hauteur}`
            : 'inconnu';
        const seen = byWindow.get(fenetre) ?? {
            fenetre,
            ecrans: [],
            passes: 0,
        };
        if (!seen.ecrans.includes(ecran)) seen.ecrans.push(ecran);
        seen.passes++;
        byWindow.set(fenetre, seen);
    }
    const views = [...byWindow.values()];
    return {
        views,
        unknown,
        same: views.length === 0 || (views.length === 1 && unknown === 0),
    };
}

/** What a sheet's state is called in the command's output. */
const SHEETS = { tete: 'la tête seule', entiere: 'la fiche entière' };

/**
 * The sheet the passes measured on a « fiche » tour, as its title showed (measure.cjs's `pending`): how many saw « tete », the head
 * alone, how many « entiere », the whole sheet at once, how many do not say (`unknown`, measured before it was read), and the cards
 * opened. `state` is the sheet every pass measured, « inconnue » when none says (judged as before), « melange » when they differ — a
 * known one beside an unknown one proves nothing —, null when no pass saw a sheet, or when the screen is no « fiche » tour.
 */
export function sheetSeen(passes, { ecran, tour }) {
    const seen = { tete: 0, entiere: 0, unknown: 0, cartes: [] };
    for (const p of ecran === 'fiche' ? passes : []) {
        const step = stepOf(p, { ecran, tour });
        if (typeof step?.contenu !== 'number') continue;
        if (typeof step.pending !== 'boolean') seen.unknown++;
        else seen[step.pending ? 'tete' : 'entiere']++;
        if (step.carte && !seen.cartes.includes(step.carte))
            seen.cartes.push(step.carte);
    }
    const known = Object.keys(SHEETS).filter((s) => seen[s]);
    let state = known[0] ?? (seen.unknown ? 'inconnue' : null);
    if (known.length + (seen.unknown ? 1 : 0) > 1) state = 'melange';
    return { ...seen, state };
}

/** Why a lock says nothing of the sheet measured; null when it judges it. */
function sheetMismatch(state, lock) {
    if (state === 'melange')
        return 'les passages n’ont pas tous mesuré la même fiche';
    if (!lock.fiche || !SHEETS[state] || lock.fiche === state) return null;
    return `son plafond vaut pour ${SHEETS[lock.fiche]}, la mesure a vu ${SHEETS[state]}`;
}

/**
 * The ceilings of a lock that these times go over, each with its words: the fades' cost, without animations, with them, on a quiet machine.
 * A time nobody saw (null) goes over nothing. The judge reads it on its medians, passes-enough.mjs on every median still possible.
 */
export function over(lock, temoin, { normal, reduced, witness }) {
    const above = (ms, max) =>
        typeof ms === 'number' && typeof max === 'number' && ms > max;
    const seen = typeof witness === 'number';
    const loaded = !seen || witness > temoin.reduitMax;
    const cost =
        typeof normal === 'number' && typeof reduced === 'number'
            ? normal - reduced
            : null;
    const calm = lock.calme;
    const faults = {};
    if (above(cost, lock.coutMax))
        faults.cout = `coût ${cost} > ${lock.coutMax}`;
    if (!loaded && above(reduced, lock.reduitMax))
        faults.reduit = `sans animations ${reduced} > ${lock.reduitMax}`;
    if (!loaded && above(normal, lock.normalMax))
        faults.normal = `normal ${normal} > ${lock.normalMax}`;
    if (
        calm &&
        seen &&
        witness <= calm.temoinMax &&
        above(reduced, calm.reduitMax)
    )
        faults.calme = `au calme (témoin ${witness} ≤ ${calm.temoinMax}) sans animations ${reduced} > ${calm.reduitMax}`;
    return faults;
}

/** Every ceilings-<window>.json of this folder: what the four screens are judged on. */
export function allCeilings() {
    return fs
        .readdirSync(HERE)
        .filter((f) => /^ceilings-.+\.json$/.test(f))
        .sort()
        .map((f) => path.join(HERE, f));
}

/** The part every pass says it played (`partie`: its name and its screens); null when one says nothing, or another part. */
export function partPlayed(passes) {
    const [first, ...others] = passes.map((p) => p.partie);
    if (!first?.ecrans?.length) return null;
    const said = JSON.stringify(first);
    return others.every((p) => JSON.stringify(p) === said) ? first : null;
}

/**
 * Judges one ceilings file against a normal and a reduced series. A row whose lock was measured on another sheet has its reason in
 * `notJudged` and no fault; `covered` says that another lock judged the same measure on the sheet really seen. `unjudged` is true when
 * a measure has none: whoever reads the rows must not take it for held. A part played alone has rows for its own screens only, the others
 * counted in `notAsked`; a part without a single lock here proves nothing, the whole file is judged. `few` is true when a lock had too few
 * values to be judged.
 */
export function judge(normalPasses, reducedPasses, ceilings) {
    const part = partPlayed([...normalPasses, ...reducedPasses]);
    const ofPart = ceilings.verrous.filter((lock) =>
        part?.ecrans.includes(lock.ecran)
    );
    const locks = ofPart.length ? ofPart : ceilings.verrous;
    const w = ceilings.temoin;
    const rounds = ceilings.tours;
    const ws = stat(reducedPasses, w, rounds);
    const loaded = !ws || ws.med > w.reduitMax;
    const rows = locks.map((lock) => {
        const n = stat(normalPasses, lock, rounds);
        const r = stat(reducedPasses, lock, rounds);
        const few = tooFew(
            [normalPasses, reducedPasses].map((p) => valuesOf(p, lock, rounds)),
            rounds
        );
        const faults = [];
        const oneSide = lock.seulAvecAnimations === true;
        if (!n || (!r && !oneSide)) faults.push('rien mesuré');
        else if (oneSide && typeof lock.normalMax !== 'number')
            faults.push('aucun plafond à juger');
        const cost = n && r ? n.med - r.med : null;
        const mismatch =
            sheetMismatch(
                sheetSeen([...normalPasses, ...reducedPasses], lock).state,
                lock
            ) ?? few;
        // A pass that saw nothing is a fault on any sheet.
        const notJudged = faults.length ? null : mismatch;
        if (mismatch)
            return {
                lock,
                normal: n,
                reduced: r,
                cost,
                faults,
                quiet: false,
                notJudged,
                few: notJudged !== null && notJudged === few,
            };
        faults.push(
            ...Object.values(
                over(lock, w, {
                    normal: n?.med,
                    reduced: r?.med,
                    witness: ws?.med,
                })
            )
        );
        const calm = lock.calme;
        const quiet = Boolean(calm && ws && ws.med <= calm.temoinMax);
        return {
            lock,
            normal: n,
            reduced: r,
            cost,
            faults,
            quiet,
            notJudged,
        };
    });
    for (const row of rows)
        row.covered =
            !row.notJudged ||
            rows.some(
                (o) =>
                    !o.notJudged &&
                    o.lock.fiche &&
                    ['ecran', 'tour', 'mesure'].every(
                        (k) => o.lock[k] === row.lock[k]
                    )
            );
    return {
        witness: { ...w, stat: ws, loaded },
        rows,
        part: ofPart.length ? part : null,
        notAsked: ceilings.verrous.length - locks.length,
        fell: rows.some((r) => r.faults.length),
        unjudged: rows.some((r) => !r.covered && !r.few),
        few: rows.some((r) => r.few),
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
    const files = given.length ? given : allCeilings();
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
    // The same directory given twice (Series first, run-speed-locks.sh) counts its passes once.
    const measured = windows(
        path.resolve(normalDir) === path.resolve(reducedDir)
            ? normal
            : [...normal, ...reduced]
    );
    console.log(
        `fenêtre mesurée : ${
            measured.views.length
                ? measured.views
                      .map(
                          (v) =>
                              `${v.fenetre} (écran ${v.ecrans.join(', ')}) sur ${v.passes} passage${v.passes > 1 ? 's' : ''}`
                      )
                      .join(' ; ')
                : 'inconnue'
        }${measured.unknown ? ` ; ${measured.unknown} passage${measured.unknown > 1 ? 's' : ''} sans elle (mesuré${measured.unknown > 1 ? 's' : ''} avant qu’elle se relève)` : ''}`
    );
    if (!measured.same) {
        console.log(
            '\nLA FENÊTRE A CHANGÉ d’un passage à l’autre : rien n’est jugé, à refaire (une série, une seule fenêtre).'
        );
        return 3;
    }
    for (const tour of [1, 2]) {
        const s = sheetSeen([...normal, ...reduced], { ecran: 'fiche', tour });
        if (!s.state) continue;
        const seen = [
            ...Object.keys(SHEETS)
                .filter((k) => s[k])
                .map((k) => `${SHEETS[k]} (${s[k]})`),
            ...(s.unknown ? [`inconnue (${s.unknown})`] : []),
        ];
        console.log(
            `fiche mesurée, tour ${tour}, par passage : ${seen.join(' ; ')} — ${s.cartes.join(' ; ') || 'carte sans nom'}`
        );
    }
    let fell = false;
    let loaded = false;
    let unjudged = false;
    let few = false;
    for (const file of files) {
        const ceilings = JSON.parse(fs.readFileSync(file, 'utf8'));
        const result = judge(normal, reduced, ceilings);
        const w = result.witness;
        console.log(
            `\n${path.basename(file)} — témoin : ${w.nom} : ${format(w.stat)} ms, plafond ${w.reduitMax} → ${
                w.loaded
                    ? 'AU-DESSUS : machine chargée, les plafonds absolus ne sont pas jugés'
                    : 'ok'
            }${ceilings.tours ? ` ; les tours 2 à ${ceilings.tours} jugés ensemble` : ''}`
        );
        if (result.part)
            console.log(
                `partie « ${result.part.nom} » jouée seule : ${result.rows.length} verrous jugés, ${result.notAsked} pas demandés`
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
                        : r.notJudged
                          ? `${r.covered ? 'pas jugé' : '**PAS JUGÉ**'} : ${r.notJudged}${r.covered ? ' (un autre verrou la juge)' : ''}`
                          : 'passe'
                } |`
            );
        }
        fell ||= result.fell;
        loaded ||= w.loaded;
        unjudged ||= result.unjudged;
        few ||= result.few;
    }
    if (few)
        console.log(
            `\nTROP PEU DE VALEURS : un verrou n’est pas jugé sous ${VALUES} valeurs de chaque côté (un tour a raté, ou la partie n’a pas été jouée avec les tours que ses plafonds demandent). À refaire.`
        );
    if (unjudged)
        console.log(
            '\nUNE MESURE N’EST PAS JUGÉE : aucun plafond ne vaut pour la fiche mesurée. La refaire n’y change rien : ouvrir la fiche que le verrou attend, ou poser le plafond de l’autre (« fiche » : « tete » ou « entiere »). Passages mélangés : la copie du profil a changé pendant la série, à refaire.'
        );
    if (fell) {
        console.log(
            '\nUN VERROU TOMBE : lire la lenteur, puis la corriger ; un plafond ne se relève que sur une raison écrite.'
        );
        return 1;
    }
    return loaded || unjudged || few ? 3 : 0;
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = main(process.argv.slice(2));
}
