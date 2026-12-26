// JETABLE, jamais sur master (la 5, 26 déc. 2026) : f5-strict.mjs, les deux passes de tsc sur le serveur.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DOSSIER, FAUSSE } from './f5-strict.mjs';

const r = spawnSync(process.execPath, ['tools/testing/f5-strict.mjs'], { encoding: 'utf8', maxBuffer: 1 << 28 });
const mot = `${r.stderr}${r.stdout}`.split('\n').filter(Boolean).slice(0, 12).join(' ¦ ').slice(0, 1500);
test(`tsc joue deux fois ${r.status === 0 ? '' : `: code ${r.status} ${r.signal ?? ''} ${mot}`}`, () => {
    assert.equal(r.status, 0);
});
test('sans strict, rien, pas même la fausse erreur ; avec, la fausse erreur est vue', () => {
    const { normal, strict } = JSON.parse(readFileSync(path.join(DOSSIER, 'vu.json'), 'utf8'));
    assert.deepEqual([normal.vus.length, normal.ailleurs.length], [0, 0]);
    assert.deepEqual(strict.vus.filter((v) => v.f === FAUSSE).map((v) => [v.l, v.code]), [[4, 2532], [5, 7006], [6, 7030]]);
});
