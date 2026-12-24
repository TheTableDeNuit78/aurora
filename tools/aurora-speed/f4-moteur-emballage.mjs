// For GitHub alone, never committed: the engine's bench keeps its times by gesture, the player there reads one flat gesture.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TSX = resolve(HERE, '../../node_modules/tsx/dist/loader.mjs');

export function play(gesture, key) {
    const [, rounds, out, ...options] = process.argv.slice(2);
    const raw = `${out}.brut.json`;
    const { status } = spawnSync(
        process.execPath,
        [
            '--import',
            pathToFileURL(TSX).href,
            join(HERE, 'engine-speed.mts'),
            '-',
            rounds,
            raw,
            ...options,
        ],
        { stdio: 'inherit', env: process.env }
    );
    if (status !== 0) process.exit(status ?? 2);
    const { temoin, maintenant, avant } = JSON.parse(
        readFileSync(raw, 'utf8')
    ).times;
    const times = { temoin, [key]: maintenant[gesture], avant: avant[gesture] };
    writeFileSync(out, JSON.stringify({ times }));
}
