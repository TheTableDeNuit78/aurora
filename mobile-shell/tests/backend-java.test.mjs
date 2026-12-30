// JETABLE, jamais pour master (la 4, 30 déc. 2026, 07:12 ; refait à 09:00) : les suites Java d'un film, seules, sans Gradle ni téléphone simulé, pour
// leurs fausses. Sur master, c'est « backendTests » (backend/build.gradle) qui les joue, avec toutes les autres. Ici : javac et java de la machine de
// GitHub, CHAQUE ESSAI DANS SON java, six à la fois (ils attendent surtout) : les uns après les autres, une fausse prenait 250 à 305 s et la machine
// s'arrêtait à 45 min (run 52699510118, neuf fausses pas jouées). Le temps de chacun est dit.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SUITES = { FilmRelayTest: 1, FilmDownloadTest: 13, FilmDownloadsTest: 16, PageStoreTest: 13 };
const ENSEMBLE = 6;
const LIMITE_S = 120;
const SRC = fileURLToPath(new URL('../android/backend/src/', import.meta.url));
const NOM = 'fr.aurora.telephone.backend';
const PAQUET = `java/${NOM.replaceAll('.', '/')}`;
const JDK = process.env.JAVA_HOME_17_X64 ?? process.env.JAVA_HOME;
const outil = (nom) => (JDK ? path.join(JDK, 'bin', nom) : nom);

// TestMain sans aucune suite (les autres demandent SQLite, que Gradle va chercher) : il ne reste que ses « assert… », que les suites appellent
const dossier = mkdtempSync(path.join(tmpdir(), 'backend-java-'));
const LISTE = /Class<\?>\[\] suites = \{[\s\S]*?\};/;
const entier = readFileSync(path.join(SRC, 'test', PAQUET, 'TestMain.java'), 'utf8');
assert.match(entier, LISTE);
const main = path.join(dossier, 'TestMain.java');
writeFileSync(
    main,
    entier.replace(LISTE, () => 'Class<?>[] suites = {};')
);
// Un essai d'une suite, comme TestMain le joue ; ou, sans essai, le nom de tous ceux des suites dites.
const seul = path.join(dossier, 'UnEssai.java');
writeFileSync(
    seul,
    `package ${NOM};

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

public final class UnEssai {
    public static void main(String[] args) throws Exception {
        if (args[0].equals("--liste")) {
            for (int i = 1; i < args.length; i++) {
                for (Method method : Class.forName("${NOM}." + args[i]).getMethods()) {
                    if (!method.getName().startsWith("test") || method.getParameterTypes().length != 0) continue;
                    System.out.println("ESSAI " + args[i] + " " + method.getName());
                }
            }
            return;
        }
        Class<?> suite = Class.forName("${NOM}." + args[0]);
        Object instance = suite.getDeclaredConstructor().newInstance();
        try {
            suite.getMethod(args[1]).invoke(instance);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            System.out.println("FAUX " + String.valueOf(cause).replaceAll("\\\\s+", " "));
            cause.printStackTrace(System.out);
            System.exit(1);
        }
        System.out.println("JUSTE");
        System.exit(0);
    }
}
`
);
const classes = path.join(dossier, 'classes');
mkdirSync(classes);
const sources = ['main', 'test'].map((s) => path.join(SRC, s, 'java'));
const suites = Object.keys(SUITES);
const compile = spawnSync(
    outil('javac'),
    [
        ...['-encoding', 'UTF-8', '--release', '11', '-d', classes, '-sourcepath', sources.join(path.delimiter), main, seul],
        ...suites.map((s) => path.join(SRC, 'test', PAQUET, `${s}.java`)),
    ],
    { encoding: 'utf8' }
);
const compilees = compile.status === 0;

test('les suites se compilent', () => {
    assert.ok(compilees, `${compile.error ?? ''}${compile.stdout ?? ''}${compile.stderr ?? ''}`.slice(0, 1500));
});

const java = (...args) => ['-cp', classes, `${NOM}.UnEssai`, ...args];

/** Un essai, dans son java : { juste, cause, secondes }. */
const joue = (suite, nom) =>
    new Promise((fini) => {
        const debut = Date.now();
        const enfant = spawn(outil('java'), java(suite, nom), { stdio: ['ignore', 'pipe', 'pipe'] });
        let dit = '';
        for (const sortie of [enfant.stdout, enfant.stderr]) sortie.setEncoding('utf8').on('data', (texte) => (dit += texte));
        let coupe = false;
        const garde = setTimeout(() => {
            coupe = true;
            enfant.kill('SIGKILL');
        }, LIMITE_S * 1000);
        const rend = (code, erreur = '') => {
            clearTimeout(garde);
            const secondes = (Date.now() - debut) / 1000;
            const juste = code === 0 && /^JUSTE\r?$/m.test(dit);
            const cause = coupe ? `coupé à ${LIMITE_S} s` : (/^FAUX (.*?)\r?$/m.exec(dit)?.[1] ?? `code ${code} ${erreur}`);
            console.log(`  ${juste ? 'ok  ' : 'FAIL'} ${suite}.${nom} — ${secondes.toFixed(1)} s${juste ? '' : ` : ${cause}\n${dit.slice(0, 4000)}`}`);
            fini({ suite, nom, juste, cause });
        };
        enfant.on('error', (erreur) => rend(-1, String(erreur)));
        enfant.on('close', (code) => rend(code));
    });

if (compilees) {
    const liste = spawnSync(outil('java'), java('--liste', ...suites), { encoding: 'utf8', timeout: 60_000 });
    const essais = [...liste.stdout.matchAll(/^ESSAI (\w+) (\w+)\r?$/gm)].map(([, suite, nom]) => [suite, nom]);
    const debut = Date.now();
    const file = [...essais];
    const vus = [];
    await Promise.all(
        Array.from({ length: ENSEMBLE }, async () => {
            for (let suivant = file.shift(); suivant; suivant = file.shift()) vus.push(await joue(...suivant));
        })
    );
    console.log(`${vus.length} essais en ${((Date.now() - debut) / 1000).toFixed(0)} s, ${ENSEMBLE} à la fois`);
    for (const { suite, nom, juste, cause } of vus) test(`${suite}.${nom}`, () => assert.ok(juste, cause));
    test('chaque suite a joué, jusqu’à la fin', () => {
        for (const [suite, combien] of Object.entries(SUITES)) {
            const siens = vus.filter((essai) => essai.suite === suite).length;
            assert.ok(siens >= combien, `${suite} : ${siens} ${liste.stderr}`);
        }
    });
}
