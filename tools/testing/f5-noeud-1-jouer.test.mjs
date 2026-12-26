// JETABLE, jamais sur master (la 5, 26 déc. 2026) : f5-noeud.mjs, tsc avec les types de node 20, puis ceux de node 24.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DOSSIER, FAUSSE } from './f5-noeud.mjs';

const r = spawnSync(process.execPath, ['tools/testing/f5-noeud.mjs'], { encoding: 'utf8', maxBuffer: 1 << 28 });
const mot = `${r.stderr}${r.stdout}`.split('\n').filter(Boolean).slice(0, 12).join(' ¦ ').slice(0, 1500);
test(`tsc joue partout ${r.status === 0 ? '' : `: code ${r.status} ${r.signal ?? ''} ${mot}`}`, () => {
    assert.equal(r.status, 0);
});
test('le serveur : la fausse erreur vue en 24, plus un seul fichier de node 20', () => {
    const { apres } = JSON.parse(readFileSync(path.join(DOSSIER, 'vu.json'), 'utf8'));
    const serveur = apres['apps/electron-backend/tsconfig.app.json'];
    const vues = serveur.vus.filter((v) => v.f === FAUSSE);
    assert.deepEqual(vues.map((v) => v.l), [2]);
    assert.ok([2305, 2724].includes(vues[0].code), String(vues[0].code));
    assert.equal(serveur.de[20], undefined);
    assert.ok(serveur.de[24] > 0);
});
