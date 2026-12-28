/**
 * Le démarrage bloqué (startup-stuck.ts), sans navigateur : une fausse page,
 * un faux document et une fausse base.
 *   node --import tsx --test apps/web-e2e/src/startup-stuck.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { Page, Request, TestInfo } from '@playwright/test';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { direLeDemarrageBloque, suivreLesScripts } from './startup-stuck';

const ECRAN = 'http://localhost:4210/chunk-ABCD1234.js';
const AUTRE = 'http://localhost:4210/chunk-EFGH5678.js';

type Base = 'lue' | 'vide' | 'refusée' | 'muette';
/** L'horloge d'un essai, avancée à la main. */
type Horloge = typeof mock.timers;

/** Une base qui répond comme dit ; « muette » ne répond jamais. */
function fausseBase(reponse: Base): { open: (nom: string) => unknown } {
    return {
        open: (nom) => {
            assert.equal(nom, 'ngStorage');
            const lecture: { onsuccess?: () => void } = {};
            const demande = {
                error: { name: 'UnknownError' },
                onsuccess: undefined as (() => void) | undefined,
                onerror: undefined as (() => void) | undefined,
                result: {
                    close: () => undefined,
                    objectStoreNames: {
                        item: () =>
                            reponse === 'vide' ? null : 'localStorage',
                    },
                    transaction: () => ({
                        objectStore: () => ({
                            count: () => {
                                setTimeout(() => lecture.onsuccess?.(), 0);
                                return lecture;
                            },
                        }),
                    }),
                },
            };
            if (reponse !== 'muette') {
                setTimeout(
                    () =>
                        reponse === 'refusée'
                            ? demande.onerror?.()
                            : demande.onsuccess?.(),
                    0
                );
            }
            return demande;
        },
    };
}

/**
 * Une page dont l'écran de démarrage tourne encore (ou non), avec les requêtes
 * qu'elle a faites ; `evaluate` joue la vraie fonction sur le faux document.
 */
function faussePage({
    demarree = false,
    figee = false,
    base = 'lue' as Base,
} = {}) {
    const suivis = new Map<string, (requete: Request) => void>();
    const page = {
        on: (nom: string, suite: (requete: Request) => void) =>
            suivis.set(nom, suite),
        isClosed: () => false,
        evaluate: async (
            lire: (donnees: unknown) => Promise<unknown>,
            donnees: object
        ) => {
            if (figee) {
                return new Promise(() => undefined);
            }
            const g = globalThis as unknown as Record<string, unknown>;
            g['document'] = {
                querySelector: () =>
                    demarree
                        ? null
                        : {
                              querySelectorAll: () => [
                                  { textContent: ' Tes réglages ' },
                              ],
                          },
            };
            g['indexedDB'] = fausseBase(base);
            try {
                return await lire(donnees);
            } finally {
                delete g['document'];
                delete g['indexedDB'];
            }
        },
    };
    const requete = (url: string, type = 'script') =>
        ({ url: () => url, resourceType: () => type }) as unknown as Request;
    return {
        page: page as unknown as Page,
        requete,
        jouer: (nom: string, r: Request) => suivis.get(nom)?.(r),
    };
}

/** Les annotations et les lignes qu'une fin d'essai laisse. */
async function finir(
    page: Page,
    scripts: (depuisMs?: number) => string[],
    status = 'timedOut'
): Promise<{ annotations: unknown[]; lignes: unknown[] }> {
    const infos = {
        status,
        expectedStatus: 'passed',
        annotations: [] as unknown[],
    };
    const avertir = mock.method(console, 'warn', () => undefined);
    try {
        await direLeDemarrageBloque(
            page,
            infos as unknown as TestInfo,
            scripts
        );
        return {
            annotations: infos.annotations,
            lignes: avertir.mock.calls.map((appel) => appel.arguments[0]),
        };
    } finally {
        avertir.mock.restore();
    }
}

/** Un script en route depuis 1 s, filtré par son âge comme le vrai suivi. */
function unScriptRecent(depuisMs = 0): string[] {
    return depuisMs <= 1_000 ? [`${ECRAN} (1.0 s)`] : [];
}

/**
 * Ce que dit une page bloquée, sa base répondant comme donné. Le délai de la
 * base ne court pas pour de vrai : sur une machine chargée, 50 ms passaient
 * avant la réponse (5-ESSAI-DEMARRAGE-BLOQUE-190-INSTABLE-F5).
 */
async function bloquee(
    horloge: Horloge,
    base: Base,
    scripts: string[] = []
): Promise<unknown> {
    const { page } = faussePage({ base });
    const fin = finir(page, () => scripts);
    // La base répond aussitôt ; muette, elle laisse passer son délai.
    horloge.tick(1);
    horloge.tick(2_000);
    // Pas encore finie : au délai de la page, l'essai tombe au lieu d'attendre sans fin.
    await new Promise((suite) => setImmediate(suite));
    horloge.tick(5_000);
    const { annotations, lignes } = await fin;
    const [annotation] = annotations as { type: string; description: string }[];
    assert.equal(annotations.length, 1);
    assert.equal(annotation.type, 'demarrage-bloque');
    assert.deepEqual(lignes, [`DÉMARRAGE BLOQUÉ : ${annotation.description}`]);
    return annotation.description;
}

test('seuls les scripts de l’app restés sans réponse se disent, avec leur âge', () => {
    const { page, requete, jouer } = faussePage();
    const scripts = suivreLesScripts(page);
    const [arrive, refuse] = [requete(AUTRE), requete(AUTRE)];
    for (const r of [
        requete(ECRAN),
        arrive,
        refuse,
        requete('http://localhost:4210/api', 'fetch'),
        requete('https://www.youtube-nocookie.com/s/player.js'),
    ]) {
        jouer('request', r);
    }
    jouer('requestfinished', arrive);
    jouer('requestfailed', refuse);
    const dits = scripts();
    assert.equal(dits.length, 1);
    assert.match(
        dits[0],
        /^http:\/\/localhost:4210\/chunk-ABCD1234\.js \(0\.\d s\)$/
    );
});

test('le code de l’écran ne répond pas : le fichier se dit, la base a répondu', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    assert.equal(
        await bloquee(t.mock.timers, 'lue', [`${ECRAN} (28.4 s)`]),
        `« Tes réglages » tourne encore ; scripts sans réponse : ${ECRAN} (28.4 s) ; base des réglages lue`
    );
});

test('aucun script attendu : la base muette, refusée ou vide se dit', async (t) => {
    const horloge = t.mock.timers;
    horloge.enable({ apis: ['setTimeout'] });
    const debut = '« Tes réglages » tourne encore ; aucun script attendu ; ';
    assert.equal(
        await bloquee(horloge, 'muette'),
        `${debut}base des réglages sans réponse après 2 s`
    );
    assert.equal(
        await bloquee(horloge, 'refusée'),
        `${debut}base des réglages refusée (UnknownError)`
    );
    assert.equal(
        await bloquee(horloge, 'vide'),
        `${debut}base des réglages vide`
    );
});

test('une page qui ne répond plus à rien : l’essai finit, et le dit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { page } = faussePage({ figee: true });
    const fin = finir(page, () => [`${ECRAN} (30.0 s)`]);
    t.mock.timers.tick(5_000);
    assert.deepEqual((await fin).annotations, [
        {
            type: 'demarrage-bloque',
            description: `la page ne répond plus ; scripts sans réponse : ${ECRAN} (30.0 s)`,
        },
    ]);
});

test('un essai vert, ou tombé l’app démarrée sans script en retard : rien', async () => {
    const rien = { annotations: [], lignes: [] };
    assert.deepEqual(
        await finir(faussePage().page, unScriptRecent, 'passed'),
        rien
    );
    assert.deepEqual(
        await finir(faussePage({ demarree: true }).page, unScriptRecent),
        rien
    );
});

test('R33 — l’app démarrée, seul le script en retard de plus de 10 s se dit', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    const { page, requete, jouer } = faussePage({ demarree: true });
    const scripts = suivreLesScripts(page);
    jouer('request', requete(ECRAN));
    t.mock.timers.tick(25_000);
    jouer('request', requete(AUTRE));
    t.mock.timers.tick(1_000);
    assert.deepEqual(scripts(10_000), [`${ECRAN} (26.0 s)`]);
    const description = `l'app démarrée, scripts sans réponse depuis plus de 10 s : ${ECRAN} (26.0 s)`;
    assert.deepEqual(await finir(page, scripts), {
        annotations: [{ type: 'code-sans-reponse', description }],
        lignes: [`CODE SANS RÉPONSE : ${description}`],
    });
    // Un essai vert : rien, même en retard.
    assert.deepEqual(await finir(page, scripts, 'passed'), {
        annotations: [],
        lignes: [],
    });
});
