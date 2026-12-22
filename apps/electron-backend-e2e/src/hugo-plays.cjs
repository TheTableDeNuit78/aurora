// Does Hugo play? For an essay that measures speed between its launches (aurora-live-list-speed.e2e.ts, H26 5-10 b) and redoes a
// launch he played through (Hugo, 26 Nov 2026 at 01:00: « je vais joue ca va fausser des trucs »). The twin of `joue` in
// tools/aurora-speed/hugo-joue.sh (window 1, 27 Nov 2026), same rule, same cases, for the three holes of reading
// `.claude/hooks/mode-jeu.cjs` once and trusting "jeu":false, seen during his game of 27 Nov, 17:52-18:10:
//   - the full-power note (`.aurora/pleine-puissance.json`) makes mode-jeu answer "jeu":false without looking at the games — so it
//     reads here a note that never exists, and looks at the games themselves (refusing the note would stop every measure for 12 h
//     after « je ne joue plus »);
//   - about one read in eight does not read the GPU and says "jeu":false with "incomplet":true while RocketLeague takes 76 % of it:
//     such a read tells nothing, nor does no answer at all;
//   - a read in full can say "jeu":false in the middle of his game (18:08:26: 1 of 10): one dip.
// So: free only after two reads in full that say "jeu":false (four reads at most; a game seen ends it); and a game that mode-jeu
// saw less than 60 s ago (its guard, `.aurora/mode-jeu.json` of the main folder, written by the heavy commands of every window;
// GARDE_MS of mode-jeu.cjs) means he plays, without reading.
// Two windows of 1 s per call by default, like hugo-joue.sh (da113859b; window 4's `mode-jeu.cjs --lectures N`, 5463b5ea9: one
// PowerShell and one PDH start for both; measured on 27 Nov 2026 at 21:38, 5 rounds each: 3 040 ms for one call against 4 119 for
// two). Each decision line (` {"jeu":…}`, after the raw read `{"etat":…}`) is one read, judged in order by the same rule; a call
// that gives none is one read without answer. HUGO_JOUE_ARGS, the same variable as hugo-joue.sh: set but empty, one read per call.
// Test: node --test apps/electron-backend-e2e/src/hugo-plays.test.cjs
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { dirname, join } = require('node:path');

const GARDE_MS = 60_000;
const READS = 4;

/** A game guarded by mode-jeu less than GARDE_MS ago; unreadable or older: no. */
function guarded(file) {
    let g = null;
    try {
        g = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return false;
    }
    if (!g || g.jeu !== true || typeof g.t !== 'number') return false;
    const age = Date.now() - g.t;
    return age >= 0 && age < GARDE_MS;
}

/** True when Hugo plays, or when nobody can tell. `modeJeu`: the main folder's `.claude/hooks/mode-jeu.cjs`. */
function hugoPlays(modeJeu) {
    const main = join(dirname(modeJeu), '..', '..');
    const guard =
        process.env.HUGO_JOUE_GARDE || join(main, '.aurora', 'mode-jeu.json');
    if (guarded(guard)) return true;
    const env = {
        ...process.env,
        AURORA_PLEINE_PUISSANCE: join(
            main,
            '.aurora',
            'aucune-note-pleine-puissance-pour-les-mesures.json'
        ),
    };
    const args = (process.env.HUGO_JOUE_ARGS ?? '--lectures 2')
        .split(/\s+/)
        .filter(Boolean);
    let free = 0;
    let read = 0;
    while (read < READS) {
        let out = '';
        try {
            out = execFileSync(process.execPath, [modeJeu, ...args], {
                encoding: 'utf8',
                env,
                stdio: ['ignore', 'pipe', 'ignore'],
            });
        } catch {
            out = '';
        }
        const decisions = out
            .split(/\r?\n/)
            .filter((line) => /^ *\{"jeu":/.test(line));
        if (decisions.length === 0) decisions.push('');
        for (const line of decisions) {
            if (read >= READS) break;
            read++;
            if (/"jeu"\s*:\s*true/.test(line)) return true;
            if (/"incomplet"\s*:\s*true/.test(line)) continue;
            if (/"jeu"\s*:\s*false/.test(line) && ++free >= 2) return false;
        }
    }
    return true;
}

module.exports = { hugoPlays };
