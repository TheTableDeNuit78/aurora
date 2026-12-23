import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    XTREAM_SCENARIO_ID,
    expectedXtreamWorkerRequestInventory,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import {
    XTREAM_SCENARIO_DATABASE_REQUEST_COUNT,
    XTREAM_SYNTHETIC_CREDENTIALS,
    prepareXtreamScenario,
} from './xtream-scenario-driver';
import {
    installXtreamCancellationObserver,
    isXtreamCancellationProgress,
    xtreamCancellationThreshold,
} from './xtream-scenario-cancellation-observer';
import { FakeXtreamScenarioPage as FakePage } from './xtream-scenario-driver.fake-page';

const SOURCE_TITLE = 'Synthetic Xtream performance portal';
const SERVER_URL = 'http://127.0.0.1:43123';
/**
 * The click on the add dialog's door with no account yet (openAddPlaylist):
 * the welcome's « or a file on this PC » link on Sources, shown by its
 * « M3U playlist » kind, since the command palette and its « Add new
 * source » left the app (3R-PALETTE-CTRL-K-SUPPRIMER-F1). Never its
 * « A Stalker portal? » link, which 3R-STALKER-REGLAGE-D-F1 hides.
 */
function addSourceDoorIndex(log: readonly string[]): number {
    return clickedAt(log, '[data-test-id="welcome-m3u-file"]');
}

function clickedAt(log: readonly string[], selector: string): number {
    return log.findIndex(
        (entry) => entry.startsWith('click:') && entry.includes(selector)
    );
}

describe('Xtream Playwright scenario driver', () => {
    it('pins local synthetic credentials and exact database request counts', () => {
        assert.deepEqual(XTREAM_SYNTHETIC_CREDENTIALS, {
            password: 'performance',
            username: 'performance',
        });
        assert.deepEqual(XTREAM_SCENARIO_DATABASE_REQUEST_COUNT, {
            // Aurora's import (real smoke, 30 Nov 2026) and R5's update in
            // place (C216 a, real smoke s24): no delete, no re-import. The
            // delete is one worker invocation (IPTVnator #1593, smoke s30).
            // The background update adds the reads of Aurora's gestures —
            // Films, a category, Home, the search (R5-e2e-banc-fond, s46).
            // Each of the three updates marks its start and its end here and is
            // written by a worker of its own, not counted
            // (5-BANC-XTREAM-MISE-A-JOUR-A-PART-F3).
            'xtream-background-ui': 31,
            'xtream-cancel-import': 35,
            'xtream-delete-large': 1,
            'xtream-initial-import-large': 45,
            'xtream-refresh-large': 14,
        });

        for (const scenarioId of Object.values(XTREAM_SCENARIO_ID)) {
            const inventoryCount = expectedXtreamWorkerRequestInventory(
                scenarioId
            ).reduce((sum, entry) => sum + entry.count, 0);
            assert.equal(
                XTREAM_SCENARIO_DATABASE_REQUEST_COUNT[scenarioId],
                inventoryCount
            );
        }
    });

    it('accepts only the first qualifying live save-content progress event', () => {
        assert.equal(xtreamCancellationThreshold(999), 100);
        assert.equal(xtreamCancellationThreshold(10_000), 1_000);
        assert.equal(
            isXtreamCancellationProgress({
                current: 999,
                operation: 'save-content',
                status: 'progress',
                total: 10_000,
            }),
            false
        );
        assert.equal(
            isXtreamCancellationProgress({
                current: 1_000,
                operation: 'save-content',
                operationId: 'save-content-1',
                status: 'progress',
                total: 10_000,
            }),
            true
        );
        assert.equal(
            isXtreamCancellationProgress({
                current: 10_000,
                operation: 'delete-xtream-content',
                status: 'progress',
                total: 10_000,
            }),
            false
        );
        assert.equal(
            isXtreamCancellationProgress({
                current: 10_000,
                operation: 'save-content',
                status: 'completed',
                total: 10_000,
            }),
            false
        );
    });

    it('retains exact cancellation click identity and rejects anonymous evidence', async () => {
        const fake = new FakePage();
        const observer = await installXtreamCancellationObserver(fake.asPage());

        assert.deepEqual(await observer.waitForClick(), {
            armedEpochMs: 100,
            clickEpochMs: 201,
            current: 1_000,
            operationId: 'save-content-1',
            progressEpochMs: 200,
            threshold: 1_000,
            total: 10_000,
        });

        const anonymous = new FakePage();
        anonymous.cancellationSnapshot = {
            ...anonymous.cancellationSnapshot,
            operationId: null,
        };
        const anonymousObserver = await installXtreamCancellationObserver(
            anonymous.asPage()
        );
        await assert.rejects(
            () => anonymousObserver.waitForClick(),
            /cancellation-evidence-invalid/
        );
    });

    it('prepares initial import without clicking the final Add trigger', async () => {
        const fake = new FakePage();
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE)
        );

        // Aurora's import (real smoke, 30 Nov 2026): see the first test.
        assert.equal(prepared.expectedDatabaseRequestCount, 45);
        assert.equal(prepared.backgroundOperation, null);
        assert.equal(fake.clicksMatching('name=Add;exact=true'), 0);
        assert.ok(
            fake.log.includes('fill:#title:Synthetic Xtream performance portal')
        );
        assert.ok(fake.log.includes('fill:#serverUrl:http://127.0.0.1:43123'));
        assert.ok(fake.log.includes('fill:#username:performance'));
        assert.ok(fake.log.includes('fill:#password:performance'));
        const dashboardReadyIndex = fake.log.indexOf(
            'waitForFunction:empty-dashboard-ready'
        );
        const openDialogIndex = addSourceDoorIndex(fake.log);
        // No account yet: Aurora hides « Accounts » and greys the bar
        // (3B-BIENVENUE-MAQUETTE), so the driver goes to Sources by its route.
        const openSourcesIndex = fake.log.indexOf(
            'evaluate:route:/workspace/sources'
        );
        assert.equal(fake.clicksMatching('name=Sources;exact=true'), 0);
        assert.ok(dashboardReadyIndex >= 0);
        assert.ok(openSourcesIndex > dashboardReadyIndex);
        // The welcome's link opens the dialog once the loading cover has
        // gone, and only once; no key is pressed for it any more.
        const coverGoneIndex = fake.log.indexOf(
            'waitFor:.workspace-loading-overlay, .aurora-loading-placeholder, [data-test-id="aurora-loading-screen"]:detached'
        );
        assert.ok(coverGoneIndex > openSourcesIndex);
        // The « M3U playlist » kind first: it shows the file link.
        const m3uKindIndex = clickedAt(
            fake.log,
            '[data-test-id="welcome-kind-m3u"]'
        );
        assert.ok(m3uKindIndex > coverGoneIndex);
        assert.ok(openDialogIndex > m3uKindIndex);
        assert.equal(fake.clicksMatching('welcome-m3u-file'), 1);
        assert.equal(fake.clicksMatching('welcome-stalker'), 0);
        assert.equal(
            fake.log.filter((entry) => entry.startsWith('press:')).length,
            0
        );
        // The link opens the dialog on « M3U file »: « M3U URL » is chosen
        // again, as the palette opened it, before the driver picks Xtream.
        const dialogShownIndex = fake.log.indexOf(
            'waitFor:mat-dialog-container app-add-playlist:visible'
        );
        assert.ok(dialogShownIndex > openDialogIndex);
        const m3uUrlIndex = fake.log.findIndex(
            (entry) =>
                entry.startsWith('click:') &&
                entry.includes('role(radio;name=/^\\s*(M3U URL|URL M3U)\\s*$/')
        );
        assert.ok(m3uUrlIndex > dialogShownIndex);
        assert.ok(
            fake.log.indexOf(
                'fill:#title:Synthetic Xtream performance portal'
            ) > m3uUrlIndex
        );
        assert.equal(fake.clicksMatching('Add playlist'), 0);
        assert.ok(fake.log.includes('waitFor:app-workspace-sources:visible'));

        const evidence = await prepared.trigger();
        assert.ok(Number.isFinite(evidence.triggerEpochMs));
        assert.equal(fake.clicksMatching('name=Add;exact=true'), 1);
        await assert.rejects(() => prepared.trigger(), /already-triggered/);
    });

    it('does not require a misleading portal-status badge before refresh or delete', async () => {
        // Since R5 (C216 a) the refresh starts in place with its own click,
        // no confirmation box: preparation clicks nothing and the trigger
        // clicks once. The delete's row menu opens during preparation;
        // Remove and the Undo toast's commit wait for the trigger.
        for (const [scenarioId, preparedClick, triggerClicks] of [
            [XTREAM_SCENARIO_ID.REFRESH_LARGE, null, ['.source-row__refresh']],
            [
                XTREAM_SCENARIO_ID.DELETE_LARGE,
                '.source-row__more',
                ['filter(Remove playlist)', '.source-removal-toast__close'],
            ],
        ] as const) {
            const fake = new FakePage();
            const prepared = await prepareXtreamScenario(
                fake.asPage(),
                scenarioOptions(scenarioId)
            );

            if (preparedClick) {
                assert.equal(fake.clicksMatching(preparedClick), 1);
            }
            for (const click of triggerClicks) {
                assert.equal(fake.clicksMatching(click), 0, click);
            }
            assert.equal(
                fake.log.findIndex((entry) =>
                    entry.includes(
                        '[aria-label="Portal status: active"]:visible'
                    )
                ),
                -1
            );
            await prepared.trigger();
            for (const click of triggerClicks) {
                assert.equal(fake.clicksMatching(click), 1, click);
            }
        }
    });

    it('drives the account poster Aurora shows instead of a row (C184)', async () => {
        for (const [scenarioId, triggerClicks] of [
            [
                XTREAM_SCENARIO_ID.REFRESH_LARGE,
                ['[data-test-id="account-prepare"]'],
            ],
            [
                XTREAM_SCENARIO_ID.DELETE_LARGE,
                [
                    '[data-test-id="account-delete"]',
                    '.source-removal-toast__close',
                ],
            ],
        ] as const) {
            // Another account is open: the sought one's card is clicked.
            const fake = new FakePage();
            fake.posterMode = true;
            fake.posterTitle = 'Another account';
            const prepared = await prepareXtreamScenario(
                fake.asPage(),
                scenarioOptions(scenarioId)
            );

            assert.equal(
                fake.clicksMatching('[data-test-id="account-card"]'),
                1
            );
            assert.equal(fake.clicksMatching('.source-row__'), 0);
            // The poster's own catalogue count ends before any capture.
            assert.ok(
                fake.log.some(
                    (entry) =>
                        entry.startsWith('waitFor:') &&
                        entry.includes('account-catalogue') &&
                        entry.includes(';not=') &&
                        entry.endsWith(':visible')
                )
            );
            for (const click of triggerClicks) {
                assert.equal(fake.clicksMatching(click), 0, click);
            }
            await prepared.trigger();
            for (const click of triggerClicks) {
                assert.equal(fake.clicksMatching(click), 1, click);
            }
        }

        // Already open on the sought account: no card is clicked.
        const open = new FakePage();
        open.posterMode = true;
        open.posterTitle = SOURCE_TITLE;
        await prepareXtreamScenario(
            open.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.REFRESH_LARGE)
        );
        assert.equal(open.clicksMatching('[data-test-id="account-card"]'), 0);
    });

    it('arms the playlist delete before its commit click and ends on its completion', async () => {
        const fake = new FakePage();
        const completed = {
            active: false,
            operation: 'delete-playlist',
            operationId: 'delete-playlist-1',
            playlistId: 'playlist-1',
            startedEpochMs: 100,
            terminalEpochMs: 150,
            terminalStatus: 'completed',
        };
        fake.operationSnapshot = completed;
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.DELETE_LARGE)
        );
        // Preparation stops at the open menu: Remove would start the Undo
        // window, which commits on its own before a slow capture setup ends.
        assert.equal(fake.clicksMatching('filter(Remove playlist)'), 0);
        await prepared.trigger();
        assert.equal(fake.clicksMatching('filter(Remove playlist)'), 1);
        const armIndex = fake.log.indexOf('evaluate:install-operation');
        const clickIndex = fake.log.findIndex(
            (entry) =>
                entry.startsWith('click:') &&
                entry.includes('.source-removal-toast__close')
        );
        assert.ok(armIndex >= 0, 'the delete window is armed');
        assert.ok(armIndex < clickIndex, 'before the commit click');

        await prepared.waitForTerminal();
        assert.ok(
            fake.log.indexOf('waitForFunction:operation-terminal') > clickIndex
        );

        const failed = new FakePage();
        failed.operationSnapshot = { ...completed, terminalStatus: 'error' };
        const failing = await prepareXtreamScenario(
            failed.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.DELETE_LARGE)
        );
        await failing.trigger();
        await assert.rejects(
            () => failing.waitForTerminal(),
            /xtream-delete-did-not-complete/
        );
    });

    it('arms cancellation after preparation and immediately before the final Add trigger', async () => {
        const fake = new FakePage();
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.CANCEL_IMPORT)
        );
        const openIndex = addSourceDoorIndex(fake.log);
        assert.ok(openIndex >= 0);

        assert.equal(
            fake.log.indexOf('evaluate:install-cancellation'),
            -1,
            'the renderer probe must be able to subscribe before cancellation'
        );
        await prepared.trigger();
        const installIndex = fake.log.indexOf('evaluate:install-cancellation');
        const triggerIndex = fake.log.findIndex(
            (entry) =>
                entry.startsWith('click:') &&
                entry.includes('name=Add;exact=true')
        );
        assert.ok(installIndex > openIndex);
        assert.ok(triggerIndex > installIndex);
        assert.equal(prepared.expectedDatabaseRequestCount, 35);
    });

    it('runs the background probe inside the update in place, armed before preparation', async () => {
        // Since R5 (C216 a) nothing is emptied first: the background window
        // is the update itself, from the source busy to « … is up to date. ».
        const fake = new FakePage();
        fake.updateSnapshot = ACTIVE_UPDATE;
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.BACKGROUND_UI)
        );
        const installIndex = fake.log.indexOf('evaluate:install-update');
        assert.ok(installIndex >= 0, 'the update window is armed');
        assert.ok(
            installIndex <
                fake.log.findIndex((entry) => entry.startsWith('click:')),
            'before any click'
        );
        await prepared.trigger();
        const calls: string[] = [];
        const evidence = await prepared.runBackgroundProbe(
            async ({ operation, page, sourceTitle }) => {
                calls.push('movies');
                calls.push('movies-category');
                calls.push('dashboard');
                calls.push('global-search');
                assert.equal(operation, 'xtream-update');
                assert.equal(page, fake.asPageReference);
                assert.equal(sourceTitle, SOURCE_TITLE);
                return { samples: 4 };
            }
        );

        assert.deepEqual(calls, [
            'movies',
            'movies-category',
            'dashboard',
            'global-search',
        ]);
        assert.equal(evidence.operation, 'xtream-update');
        assert.deepEqual(evidence.result, { samples: 4 });
        assert.ok(
            fake.log.some((entry) => entry === 'waitForFunction:update-active')
        );
    });

    it('arms the measured refresh window before its click and ends on it', async () => {
        const fake = new FakePage();
        fake.updateSnapshot = {
            ...ACTIVE_UPDATE,
            active: false,
            terminalEpochMs: 150,
            terminalStatus: 'completed',
        };
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.REFRESH_LARGE)
        );
        assert.equal(fake.log.indexOf('evaluate:install-update'), -1);
        await prepared.trigger();
        const installIndex = fake.log.indexOf('evaluate:install-update');
        const clickIndex = fake.log.findIndex(
            (entry) =>
                entry.startsWith('click:') &&
                entry.includes('.source-row__refresh')
        );
        assert.ok(installIndex >= 0 && installIndex < clickIndex);

        await prepared.waitForTerminal();
        assert.ok(
            fake.log.indexOf('waitForFunction:update-terminal') > clickIndex
        );
    });

    it('rejects non-loopback origins before touching the page', async () => {
        const fake = new FakePage();

        await assert.rejects(
            () =>
                prepareXtreamScenario(fake.asPage(), {
                    ...scenarioOptions(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE),
                    serverUrl: 'https://provider.example',
                }),
            /loopback mock origin/
        );
        assert.deepEqual(fake.log, []);
    });

    it('fails closed when the update ends before the probe does', async () => {
        const fake = new FakePage();
        fake.updateSnapshots.push(ACTIVE_UPDATE, ACTIVE_UPDATE, {
            ...ACTIVE_UPDATE,
            active: false,
            terminalEpochMs: 150,
            terminalStatus: 'completed',
        });
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.BACKGROUND_UI)
        );
        await prepared.trigger();
        let probeCalls = 0;

        await assert.rejects(
            () =>
                prepared.runBackgroundProbe(async () => {
                    probeCalls += 1;
                    return null;
                }),
            /xtream-background-action-outside-update-window/
        );
        assert.equal(probeCalls, 1);
    });

    it('fails closed before the probe when the update window is invalid', async () => {
        const fake = new FakePage();
        fake.updateSnapshot = { ...ACTIVE_UPDATE, startedEpochMs: 0 };
        const prepared = await prepareXtreamScenario(
            fake.asPage(),
            scenarioOptions(XTREAM_SCENARIO_ID.BACKGROUND_UI)
        );
        await prepared.trigger();
        let probeCalls = 0;

        await assert.rejects(
            () =>
                prepared.runBackgroundProbe(async () => {
                    probeCalls += 1;
                }),
            /xtream-update-window-invalid/
        );
        assert.equal(probeCalls, 0);
    });
});

const ACTIVE_UPDATE = Object.freeze({
    active: true,
    operation: 'xtream-update',
    startedEpochMs: 100,
    terminalEpochMs: null,
    terminalStatus: null,
});

function scenarioOptions(scenarioId: XtreamScenarioId) {
    return {
        scenarioId,
        serverUrl: SERVER_URL,
        sourceTitle: SOURCE_TITLE,
    };
}
