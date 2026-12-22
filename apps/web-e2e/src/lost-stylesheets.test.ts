/**
 * Les feuilles de style et les scripts perdus (lost-stylesheets.ts), sans
 * navigateur : une fausse page qui rejoue ses requêtes.
 *   node --import tsx --test apps/web-e2e/src/lost-stylesheets.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { Page, TestInfo } from '@playwright/test';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { direLesFichiersPerdus } from './lost-stylesheets';

const FEUILLE = 'http://localhost:4210/styles.css';
const SCRIPT = 'http://localhost:4210/main-ABCD1234.js';

/** Joue des requêtes sur une fausse page ; rend les annotations et les lignes. */
function jouer(
    requetes: { type: string; url?: string; erreur?: string; code?: number }[]
): {
    annotations: unknown[];
    lignes: unknown[];
} {
    const suivis = new Map<string, (evenement: unknown) => void>();
    const page = {
        on: (nom: string, suite: (evenement: unknown) => void) =>
            suivis.set(nom, suite),
    } as unknown as Page;
    const infos = { annotations: [] as unknown[] };
    const avertir = mock.method(console, 'warn', () => undefined);
    try {
        direLesFichiersPerdus(page, infos as unknown as TestInfo);
        for (const { type, url = FEUILLE, erreur, code } of requetes) {
            const requete = {
                url: () => url,
                resourceType: () => type,
                failure: () => (erreur ? { errorText: erreur } : null),
            };
            if (code === undefined) {
                suivis.get('requestfailed')?.(requete);
            } else {
                suivis.get('response')?.({
                    url: () => url,
                    status: () => code,
                    request: () => requete,
                });
            }
        }
        return {
            annotations: infos.annotations,
            lignes: avertir.mock.calls.map((appel) => appel.arguments[0]),
        };
    } finally {
        avertir.mock.restore();
    }
}

test('une feuille de style qui n’arrive pas se dit, avec sa raison', () => {
    const { annotations, lignes } = jouer([
        { type: 'stylesheet', erreur: 'net::ERR_CONNECTION_RESET' },
        { type: 'stylesheet', code: 504 },
    ]);
    assert.deepEqual(annotations, [
        {
            type: 'feuille-de-style-perdue',
            description: `${FEUILLE} : net::ERR_CONNECTION_RESET`,
        },
        {
            type: 'feuille-de-style-perdue',
            description: `${FEUILLE} : code 504`,
        },
    ]);
    assert.deepEqual(lignes, [
        `FEUILLE DE STYLE PERDUE : ${FEUILLE} : net::ERR_CONNECTION_RESET`,
        `FEUILLE DE STYLE PERDUE : ${FEUILLE} : code 504`,
    ]);
});

test('un script qui n’arrive pas se dit aussi, sous son nom à lui', () => {
    const { annotations, lignes } = jouer([
        { type: 'script', url: SCRIPT, erreur: 'net::ERR_CONNECTION_REFUSED' },
        { type: 'script', url: SCRIPT, code: 504 },
    ]);
    assert.deepEqual(annotations, [
        {
            type: 'script-perdu',
            description: `${SCRIPT} : net::ERR_CONNECTION_REFUSED`,
        },
        { type: 'script-perdu', description: `${SCRIPT} : code 504` },
    ]);
    assert.deepEqual(lignes, [
        `SCRIPT PERDU : ${SCRIPT} : net::ERR_CONNECTION_REFUSED`,
        `SCRIPT PERDU : ${SCRIPT} : code 504`,
    ]);
});

test('un script arrivé, coupé par le départ de la page, ou d’une page incrustée : rien', () => {
    const bandeAnnonce = 'https://www.youtube-nocookie.com/s/player.js';
    assert.deepEqual(
        jouer([
            { type: 'script', url: SCRIPT, code: 200 },
            { type: 'script', url: SCRIPT, erreur: 'net::ERR_ABORTED' },
            { type: 'script', url: bandeAnnonce, erreur: 'net::ERR_FAILED' },
            { type: 'script', url: bandeAnnonce, code: 404 },
        ]),
        { annotations: [], lignes: [] }
    );
});

test('une feuille arrivée, une page qui s’en va, une image perdue : rien', () => {
    assert.deepEqual(
        jouer([
            { type: 'stylesheet', code: 200 },
            { type: 'stylesheet', code: 304 },
            { type: 'stylesheet', erreur: 'net::ERR_ABORTED' },
            { type: 'image', erreur: 'net::ERR_CONNECTION_RESET' },
            { type: 'image', code: 404 },
        ]),
        { annotations: [], lignes: [] }
    );
});
