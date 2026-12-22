/**
 * Les navigations refusées (refused-navigation.ts), sans navigateur : un faux
 * navigateur dont le `goto` échoue comme Chromium, et un vrai port.
 *   node --import tsx --test apps/web-e2e/src/refused-navigation.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { Browser, TestInfo } from '@playwright/test';
import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { after, before, mock, test } from 'node:test';
import {
    ATTENTES_AVANT_REPRISE,
    compterLesEtats,
    reprendreLesRefusDuNavigateur,
} from './refused-navigation';

let serveur: Server;
let adresse = '';
let port = 0;

before(async () => {
    // ::1 seul, comme le serveur d'Angular.
    serveur = createServer((prise) => prise.on('error', () => undefined));
    await new Promise<void>((pret) => serveur.listen(0, '::1', pret));
    port = (serveur.address() as AddressInfo).port;
    adresse = `http://localhost:${port}/workspace/sources`;
});

after(() => new Promise<void>((fini) => serveur.close(() => fini())));

const refus = (ou = adresse, code = 'REFUSED') =>
    new Error(`page.goto: net::ERR_CONNECTION_${code} at ${ou}\nCall log:`);

/** Va sur l'app ; chaque `goto` rend une erreur de la liste, puis réussit. */
async function aller(erreurs: Error[], fermee = false) {
    const demandes: unknown[][] = [];
    const page = {
        goto: async (...demande: unknown[]) => {
            demandes.push(demande);
            const erreur = erreurs[demandes.length - 1];
            if (erreur) {
                throw erreur;
            }
            return 'la réponse';
        },
        isClosed: () => fermee,
    };
    const navigateur = {
        newContext: async () => ({ newPage: async () => page }),
    } as unknown as Browser;
    const infos = {
        annotations: [] as { type: string; description: string }[],
    };
    const avertir = mock.method(console, 'warn', () => undefined);
    const debut = performance.now();
    try {
        reprendreLesRefusDuNavigateur(
            navigateur,
            () => infos as unknown as TestInfo
        );
        const ouverte = await (await navigateur.newContext()).newPage();
        const options = { waitUntil: 'commit' } as const;
        const issue = await ouverte.goto('/workspace/sources', options).then(
            (reponse) => ({ reponse }),
            (erreur: unknown) => ({ erreur })
        );
        for (const demande of demandes) {
            assert.deepEqual(demande, ['/workspace/sources', options]);
        }
        return {
            issue,
            essais: demandes.length,
            annotations: infos.annotations,
            lignes: avertir.mock.calls.map((appel) => appel.arguments[0]),
            duree: performance.now() - debut,
        };
    } finally {
        avertir.mock.restore();
    }
}

test('un refus d’un instant se reprend, et se dit avec ce que le port répond', async () => {
    const { issue, essais, annotations, lignes } = await aller([refus()]);
    assert.deepEqual(issue, { reponse: 'la réponse' });
    assert.equal(essais, 2);
    assert.equal(annotations.length, 1);
    const [{ type, description }] = annotations;
    assert.equal(type, 'navigation-refusee');
    assert.ok(
        description.startsWith(
            `${adresse} : ERR_CONNECTION_REFUSED, essai 1 sur 3, à `
        ),
        description
    );
    assert.match(description, /; ::1 répond \(\d+ ms\) ;/);
    assert.match(description, /; 127\.0\.0\.1 ECONNREFUSED \(\d+ ms\) ;/);
    assert.deepEqual(lignes, [`NAVIGATION REFUSÉE : ${description}`]);
});

test('un serveur tombé ne se cache pas : deux reprises, puis la première erreur', async () => {
    const premiere = refus();
    premiere.stack = [
        premiere.message,
        '    at Proxy.goto (C:/app/src/refused-navigation.ts:125:30)',
        '    at openSources (C:/app/src/sources-pwa.helpers.ts:175:16)',
    ].join('\n');
    const { issue, essais, annotations, duree } = await aller([
        premiere,
        refus(adresse, 'RESET'),
        refus(),
        refus(),
    ]);
    assert.equal((issue as { erreur: unknown }).erreur, premiere);
    // Le rapport montre la ligne de l'essai, pas celle de l'aide.
    assert.match(premiere.stack, /Call log:\n +at openSources /);
    assert.equal(essais, 3);
    assert.equal(annotations.length, 3);
    assert.match(
        annotations[1].description,
        /ERR_CONNECTION_RESET, essai 2 sur 3/
    );
    const attendu = ATTENTES_AVANT_REPRISE.reduce((a, b) => a + b, 0);
    assert.ok(duree >= attendu - 5, `${duree} ms, ${attendu} attendus`);
});

test('la page d’erreur du refus coupe la reprise : elle se refait, sans rien dire de plus', async () => {
    const coupee = new Error(
        `page.goto: Navigation to "${adresse}" is interrupted by another navigation to "chrome-error://chromewebdata/"`
    );
    const reprise = await aller([refus(), coupee]);
    assert.deepEqual(reprise.issue, { reponse: 'la réponse' });
    assert.equal(reprise.essais, 3);
    assert.equal(reprise.annotations.length, 1);

    const seule = await aller([coupee]);
    assert.equal((seule.issue as { erreur: unknown }).erreur, coupee);
    assert.equal(seule.essais, 1);
});

test('toute autre erreur, un autre hôte, une page fermée : pas de reprise', async () => {
    for (const erreur of [
        new Error('page.goto: Timeout 30000ms exceeded.'),
        new Error(`page.goto: net::ERR_ABORTED at ${adresse}`),
        refus('http://192.0.2.1:4210/workspace/sources'),
    ]) {
        const { issue, essais, annotations } = await aller([erreur]);
        assert.equal((issue as { erreur: unknown }).erreur, erreur);
        assert.equal(essais, 1);
        assert.deepEqual(annotations, []);
    }
    const premiere = refus();
    const fermee = await aller([premiere], true);
    assert.equal((fermee.issue as { erreur: unknown }).erreur, premiere);
    assert.equal(fermee.essais, 1);
    assert.equal(fermee.annotations.length, 1);
});

test('les états du port et de la machine se comptent dans netstat', () => {
    const sortie = [
        'Connexions actives',
        '  Proto  Adresse locale         Adresse distante       État',
        '  TCP    0.0.0.0:445            0.0.0.0:0              LISTENING',
        '  TCP    [::1]:4210             [::]:0                 LISTENING',
        '  TCP    [::1]:4210             [::1]:50001            ESTABLISHED',
        '  TCP    [::1]:50001            [::1]:4210             ESTABLISHED',
        '  TCP    [::1]:50002            [::1]:4210             TIME_WAIT',
        '  TCP    127.0.0.1:42100        127.0.0.1:50003        TIME_WAIT',
        '  UDP    [::1]:4210             *:*',
    ].join('\r\n');
    assert.equal(
        compterLesEtats(sortie, 4210),
        'port 4210 : LISTENING 1, ESTABLISHED 2, TIME_WAIT 1 ; machine : 6 connexions, dont 2 en TIME_WAIT'
    );
    assert.equal(
        compterLesEtats('', 4210),
        'port 4210 : rien ; machine : 0 connexions, dont 0 en TIME_WAIT'
    );
});
