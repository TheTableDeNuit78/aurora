import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * R5 (C207 b): the daily catalog update by difference, against an
 * initialized SQLite database. The scenarios: `testing/xtream-catalog-sync-scenarios.ts`.
 */
describe('Xtream catalog update by difference against initialized SQLite', () => {
    const SCENARIOS = [
        [
            'difference',
            'kept rows keep their ids, favorite, history and resolved columns',
        ],
        ['guards', 'an empty, unknown or shrunken list writes nothing'],
        [
            'accepted',
            '« Appliquer quand même » applies a short list; an empty one stays refused (C221 c)',
        ],
        [
            'categories',
            'new, renamed and gone categories; a hidden choice stays',
        ],
        [
            'returns',
            'a favorite follows its film back; a channel changes in place',
        ],
        [
            'answers',
            "the provider's bytes, read in the worker; a page that is not a list changes nothing",
        ],
        [
            'history',
            'a watched film that leaves keeps its history in the journal, and gets it back with the film',
        ],
        [
            'replaced',
            'a title put back under another number takes his favorite, position and history with it; never a guess (idea 126)',
        ],
        [
            'deleted',
            'an account deleted while its update runs leaves nothing, and only the foreign key stops the update',
        ],
        [
            'apart',
            'an update beside the clicks leaves the base open between short commits, and never runs a first import',
        ],
        [
            'prepares',
            'an update of 1 000 changed films prepares one statement per set of columns, never one per film',
        ],
        [
            'importPrepares',
            "an import and a first import prepare one INSERT for their full chunks, never one per chunk, and write the builder's rows",
        ],
        [
            'same',
            'the phone, comparing in the base, does what the PC does in memory, on lists drawn at random (4.13)',
        ],
    ];
    // How many statements the PC prepares says nothing of the phone, nor does
    // its update beside the clicks: the phone has one worker.
    const PHONE_TOO = SCENARIOS.filter(
        ([scenario]) => !/prepares|same|apart/i.test(scenario)
    );
    it.each([
        ...SCENARIOS.map(([scenario, what]) => [scenario, 'pc', what]),
        ...PHONE_TOO.map(([scenario, what]) => [scenario, 'phone', what]),
    ])(
        '%s, %s: %s',
        (scenario, device) => {
            const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-sync-'));
            try {
                expect(
                    execFileSync(
                        createRequire(__filename)('electron'),
                        [
                            '--import',
                            'tsx',
                            resolve(
                                __dirname,
                                'testing/xtream-catalog-sync-scenarios.ts'
                            ),
                            scenario,
                            device,
                        ],
                        {
                            cwd: process.cwd(),
                            encoding: 'utf8',
                            timeout: 30_000,
                            env: {
                                ...process.env,
                                ELECTRON_RUN_AS_NODE: '1',
                                IPTVNATOR_E2E_DATA_DIR: dataDir,
                                // A few rows make several commits.
                                ...(scenario === 'same' && {
                                    IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION:
                                        '7',
                                }),
                                TSX_TSCONFIG_PATH: resolve(
                                    process.cwd(),
                                    'tsconfig.base.json'
                                ),
                            },
                        }
                    )
                ).toBe('catalog sync verified');
            } finally {
                rmSync(dataDir, { recursive: true, force: true });
            }
        },
        35_000
    );
});
