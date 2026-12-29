// The sound of a relayed film, gesture by gesture, for a machine that compares two codes (V1, window 3, 28 Dec 2026; Hugo, that day at
// 18:57: « go le faire pour liberer ici »). The measure is audio-relay-start.cjs, untouched: a real Electron window plays the film. The
// other benches run in Electron as node and give one time per round and per gesture, beside their witness; this one starts the measure
// and says it in their words. Which gestures, and which of their times: the two ceilings files, so a new ceiling is a new gesture here.
// Usage: ELECTRON_RUN_AS_NODE=1 electron --import tsx audio-relay-speed.mts - <rounds> <out.json>
//   « - » : no ceiling is judged here, Hugo's PC does it (audio-relay-start.sh).
// Exit 0: measured; 2: not measured, the reason is said.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Gesture = Record<string, number | string | null | undefined>;
type Pass = { witness: number } & Record<string, Gesture | undefined>;

const HERE = dirname(fileURLToPath(import.meta.url));
/** What audio-relay-start.cjs exits with once its times are written: 0 and 1 judge them, 3 says the machine is not Hugo's PC. */
const MEASURED = [0, 1, 3];

function read(file: string) {
    return JSON.parse(readFileSync(file, 'utf8'));
}

function measure(rounds: number, outFile: string): void {
    const raw = `${outFile}.passes.json`;
    rmSync(raw, { force: true });
    // A window this time, not node.
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(
        process.execPath,
        [join(HERE, 'audio-relay-start.cjs'), raw, String(rounds)],
        { env, stdio: 'inherit' }
    );
    if (!MEASURED.includes(run.status ?? -1) || !existsSync(raw))
        throw new Error(
            `audio-relay-start.cjs measured nothing (code ${run.status}${run.error ? `, ${run.error.message}` : ''})`
        );
    const passes: Pass[] = read(raw).passes;
    if (passes.length !== rounds)
        throw new Error(`${passes.length} rounds out of ${rounds}`);
    const locks: { chaine: string; mesure: string }[] = [
        'audio-relay-ceilings-f5.json',
        'audio-relay-ceilings-f4.json',
    ].flatMap((name) => read(join(HERE, name)).verrous);
    const times: Record<string, number[]> = {
        temoin: passes.map((pass) => pass.witness),
    };
    for (const { chaine, mesure } of locks)
        times[chaine] = passes.map((pass, at) => {
            const time = pass[chaine]?.[mesure];
            if (typeof time === 'number' && !pass[chaine]?.error) return time;
            throw new Error(
                `${chaine}, round ${at + 1}: no « ${mesure} » (${JSON.stringify(pass[chaine])})`
            );
        });
    writeFileSync(outFile, JSON.stringify({ rounds, times }, null, 2));
}

const [ceilings, rounds, outFile] = process.argv.slice(2);
try {
    if (ceilings !== '-' || !(Number(rounds) > 0) || !outFile)
        throw new Error('usage: audio-relay-speed.mts - <rounds> <out.json>');
    measure(Number(rounds), resolve(outFile));
} catch (error) {
    console.error(String(error));
    process.exitCode = 2;
}
