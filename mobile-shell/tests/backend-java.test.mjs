// JETABLE, jamais pour master (la 4, 30 déc. 2026, 07:12) : les suites Java d'un film, seules, sans Gradle ni téléphone simulé, pour leurs fausses.
// Sur master, c'est « backendTests » (backend/build.gradle) qui les joue, avec toutes les autres. Ici : javac et java de la machine de GitHub.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SUITES = { FilmRelayTest: 1, FilmDownloadTest: 13, FilmDownloadsTest: 11, PageStoreTest: 13 };
const SRC = fileURLToPath(new URL('../android/backend/src/', import.meta.url));
const PAQUET = 'java/fr/aurora/telephone/backend';
const JDK = process.env.JAVA_HOME_17_X64 ?? process.env.JAVA_HOME;
const outil = (nom) => (JDK ? path.join(JDK, 'bin', nom) : nom);

// TestMain, avec ces suites seulement : les autres demandent SQLite, que Gradle va chercher
const dossier = mkdtempSync(path.join(tmpdir(), 'backend-java-'));
const LISTE = /Class<\?>\[\] suites = \{[\s\S]*?\};/;
const entier = readFileSync(path.join(SRC, 'test', PAQUET, 'TestMain.java'), 'utf8');
assert.match(entier, LISTE);
const main = path.join(dossier, 'TestMain.java');
writeFileSync(
    main,
    entier.replace(LISTE, () => {
        const classes = Object.keys(SUITES).map((s) => `${s}.class`);
        return `Class<?>[] suites = {${classes.join(', ')}};`;
    })
);
const classes = path.join(dossier, 'classes');
mkdirSync(classes);
const sources = ['main', 'test'].map((s) => path.join(SRC, s, 'java'));
const compile = spawnSync(
    outil('javac'),
    ['-encoding', 'UTF-8', '--release', '11', '-d', classes, '-sourcepath', sources.join(path.delimiter), main],
    { encoding: 'utf8' }
);
const compilees = compile.status === 0;

test('les suites se compilent', () => {
    assert.ok(compilees, `${compile.error ?? ''}${compile.stdout ?? ''}${compile.stderr ?? ''}`.slice(0, 1500));
});

if (compilees) {
    const joue = spawnSync(outil('java'), ['-cp', classes, 'fr.aurora.telephone.backend.TestMain'], {
        encoding: 'utf8',
        timeout: 5 * 60_000,
    });
    console.log(joue.stdout, joue.stderr);
    const lignes = [...joue.stdout.matchAll(/^ {2}(ok {2}|FAIL) (\w+)\.(\w+)(?:: (.*?))?\r?$/gm)];
    for (const [, etat, suite, nom, cause = ''] of lignes) {
        test(`${suite}.${nom}`, () => assert.ok(etat !== 'FAIL', cause));
    }
    test('chaque suite a joué, jusqu’à la fin', () => {
        for (const [suite, combien] of Object.entries(SUITES)) {
            const siens = lignes.filter(([, , s]) => s === suite).length;
            assert.ok(siens >= combien, `${suite} : ${siens}`);
        }
        assert.match(joue.stdout, /\d+ passed, \d+ failed/);
    });
}
