/**
 * L'attente du démarrage (startup-wait.ts), sans navigateur : une fausse page
 * et un faux document (3R-E2E-DEMARRAGE-CACHE-45-ESSAIS-F1, 16 déc. 2026).
 *   node --import tsx --test apps/web-e2e/src/startup-wait.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { Page, TestInfo } from '@playwright/test';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    attendreApresNavigation,
    attendreLeDemarrage,
    sansAttenteDuDemarrage,
} from './startup-wait';

type Reponse = 'ok' | 'detruit' | 'delai';

/** Une page qui note ses appels ; `waitForFunction` répond dans l'ordre donné. */
function faussePage(
    url = 'http://localhost:4230/workspace',
    reponses: Reponse[] = ['ok']
) {
    const appels: string[] = [];
    let i = 0;
    let condition: (() => boolean) | undefined;
    const page = {
        url: () => url,
        isClosed: () => false,
        goto: async (u: string) => {
            appels.push(`goto ${u}`);
            return 'réponse du goto';
        },
        reload: async () => {
            appels.push('reload');
            return null;
        },
        goBack: async () => {
            appels.push('goBack');
            return null;
        },
        goForward: async () => {
            appels.push('goForward');
            return null;
        },
        waitForFunction: async (f: () => boolean) => {
            condition = f;
            const r = reponses[Math.min(i++, reponses.length - 1)];
            appels.push(`attente ${r}`);
            if (r === 'detruit') {
                throw new Error(
                    'page.waitForFunction: Execution context was destroyed, most likely because of a navigation'
                );
            }
            if (r === 'delai') {
                throw new Error(
                    'page.waitForFunction: Timeout 30000ms exceeded.'
                );
            }
        },
    };
    return {
        page: page as unknown as Page,
        appels,
        condition: () => condition,
    };
}

/**
 * La condition de l'attente, jouée sur un faux document où seuls les
 * sélecteurs donnés existent (`app-startup-status` porte les siens).
 */
function surUnFauxDocument(
    condition: () => boolean,
    presents: string[]
): boolean {
    const ici = new Set(presents);
    const trouver = (s: string): object | null => (ici.has(s) ? {} : null);
    const statut = { querySelector: trouver };
    const g = globalThis as unknown as { document?: unknown };
    const avant = g.document;
    g.document = {
        querySelector: (s: string) =>
            s === 'app-startup-status' && ici.has(s) ? statut : trouver(s),
    };
    try {
        return condition();
    } finally {
        g.document = avant;
    }
}

function infos(): TestInfo & {
    annotations: { type: string; description?: string }[];
} {
    return {
        project: { use: { baseURL: 'http://localhost:4230' } },
        annotations: [],
    } as unknown as TestInfo & {
        annotations: { type: string; description?: string }[];
    };
}

test('chaque navigation vers l’app attend ensuite son démarrage, et rend la réponse', async () => {
    const { page, appels } = faussePage();
    attendreApresNavigation(page, infos());
    assert.equal(await page.goto('/workspace'), 'réponse du goto');
    await page.reload();
    await page.goBack();
    await page.goForward();
    assert.deepEqual(appels, [
        'goto /workspace',
        'attente ok',
        'reload',
        'attente ok',
        'goBack',
        'attente ok',
        'goForward',
        'attente ok',
    ]);
});

test('une autre adresse que l’app (le faux serveur), ou un essai retiré : aucune attente', async () => {
    const ailleurs = faussePage('http://localhost:3251/player_api.php');
    attendreApresNavigation(ailleurs.page, infos());
    await ailleurs.page.goto('http://localhost:3251/player_api.php');
    assert.deepEqual(ailleurs.appels, [
        'goto http://localhost:3251/player_api.php',
    ]);

    const retire = faussePage();
    sansAttenteDuDemarrage(retire.page);
    attendreApresNavigation(retire.page, infos());
    await retire.page.reload();
    assert.deepEqual(retire.appels, ['reload']);
});

test('une redirection de l’app pendant l’attente : elle reprend sur la page neuve', async () => {
    const { page, appels } = faussePage(undefined, ['detruit', 'ok']);
    const info = infos();
    await attendreLeDemarrage(page, info);
    assert.deepEqual(appels, ['attente detruit', 'attente ok']);
    assert.deepEqual(info.annotations, []);
});

test('un démarrage trop long ne fait pas tomber l’essai : une annotation, et il continue', async () => {
    const { page, appels } = faussePage(undefined, ['delai']);
    const info = infos();
    await attendreLeDemarrage(page, info, 50);
    assert.deepEqual(appels, ['attente delai']);
    assert.equal(info.annotations.length, 1);
    assert.equal(info.annotations[0].type, 'demarrage-long');
    assert.match(
        info.annotations[0].description ?? '',
        /après 0\.05 s : http:\/\/localhost:4230\/workspace/
    );
});

test('la condition : l’app démarrée (prête ou en échec), ou une page qui n’est pas l’app', async () => {
    const { page, condition } = faussePage();
    await attendreLeDemarrage(page, infos());
    const demarree = condition();
    assert.ok(demarree, 'waitForFunction a reçu la condition');
    const essayer = (presents: string[]) =>
        surUnFauxDocument(demarree, presents);
    // L'app pas encore démarrée : app-root seul (Angular pas encore là).
    assert.equal(essayer(['app-root']), false);
    // « Préparation de la bibliothèque » : la section role="status".
    assert.equal(
        essayer(['app-root', 'app-startup-status', 'section[role="status"]']),
        false
    );
    // Prête : l'écran rendu, sans section.
    assert.equal(essayer(['app-root', 'app-startup-status']), true);
    // En échec : role="alert" seul, rien à attendre.
    assert.equal(
        essayer(['app-root', 'app-startup-status', 'section[role="alert"]']),
        true
    );
    // Pas l'app (pas d'app-root) : rien à attendre.
    assert.equal(essayer([]), true);
});
