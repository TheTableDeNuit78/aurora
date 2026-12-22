import type { Locator, Page } from '@playwright/test';
import { getXtreamContentRoute } from '@iptvnator/shared/interfaces';
import {
    defaultXtreamPortalName,
    goToDashboard,
} from '../electron-test-fixtures';
import {
    JOURNEY_CLICK_QUIET_MS,
    waitForJourneyClickQuiet,
    waitForJourneyMockQuiet,
} from '../performance/journey-click-settle';
import {
    detachJourneyMainIpcCapture,
    installJourneyMainIpcCapture,
    JOURNEY_MAIN_IPC_STATE_KEY,
    JOURNEY_RENDERER_API_TRACE_CHANNEL,
    readJourneyMainIpcCapture,
} from '../performance/journey-main-ipc-capture';
import type { JourneyMockRequestLedger } from '../performance/journey-mock-request-ledger';
import {
    onJourneyRendererClock,
    readJourneyRendererClock,
} from '../performance/journey-renderer-clock';
import {
    armJourneyRendererProbe,
    createOpenSourceJourneyProbeOptions,
    waitForJourneyRendererProbe,
    withJourneyDiagnosis,
    type JourneyRendererProbeState,
} from '../performance/journey-renderer-probe';
import type { OpenSourceJourneyMeasurement } from '../performance/open-source-journey-record';
import { chooseAccount } from '../support/open-active-account';
import type { LaunchJourneySession } from './launch-journey-app';

/**
 * J2 "Open a source": runs inside a process that J1 has just launched, after
 * J1's counters are final. The app is first allowed to settle (no DOM
 * mutation, bridge call or mock request for `JOURNEY_CLICK_QUIET_MS`), so
 * leftovers of the startup are not attributed to the click. On the
 * dashboard where J1 ends, the Xtream portal is made the active account on
 * « Comptes », then the dashboard comes back (not measured, before the
 * settle wait; the bar's switcher did it until R3); then the bar tab of its first
 * section is clicked and the probe, the IPC capture and the mock request
 * ledger measure until the category list and the first page of items are
 * painted.
 *
 * Until S2-6 (cfb651429, C167 b, 29 Nov 2026) the click was the portal's row
 * on Sources. « Comptes » with an account is the mock-up's poster alone now,
 * no row under it: the account is made active there (by its card since R3),
 * and the bar tab opens it. The tab is the one of the section the row used to
 * open (`getXtreamContentRoute`, its first enabled one), so the journey ends
 * on the same page as before.
 */
export const OPEN_SOURCE_JOURNEY_MAIN_IPC_STATE_KEY =
    '__iptvnatorJourneyOpenSourceMainIpcCapture';
const ERROR_PREFIX = 'open-source-journey';
/**
 * After the mock settled, the ledger is watched this much longer before it
 * is read, so requests that arrive after the accepted quiet sample show up
 * in `httpRequestsAfterSettledByRoute` instead of vanishing unseen.
 */
const LATE_REQUEST_OBSERVATION_MS = JOURNEY_CLICK_QUIET_MS;

/**
 * `spawnLedgerMark` is the ledger position taken before the process was
 * spawned, so the launch's own mock traffic is kept as evidence.
 */
export async function measureOpenSourceJourney(
    session: LaunchJourneySession,
    ledger: JourneyMockRequestLedger,
    spawnLedgerMark: number,
    timeoutMs: number
): Promise<OpenSourceJourneyMeasurement> {
    const { electronApp, mainWindow } = session;
    const probeOptions = withJourneyDiagnosis(
        createOpenSourceJourneyProbeOptions()
    );
    const startClick = probeOptions.startClick;
    if (!startClick) {
        throw new Error('open-source-journey-probe-without-start');
    }
    // Before the J2 capture and the probe: the account's choice and what it
    // reads belong to neither, and the settle wait below lets them finish
    // before the click.
    const card = await chooseOpenSourcePortal(mainWindow, timeoutMs);
    await installJourneyMainIpcCapture(electronApp, {
        channel: JOURNEY_RENDERER_API_TRACE_CHANNEL,
        sentinelId: probeOptions.sentinelId,
        sentinelMethod: probeOptions.sentinelMethod,
        startSentinelId: startClick.sentinelId,
        stateKey: OPEN_SOURCE_JOURNEY_MAIN_IPC_STATE_KEY,
    });
    await armJourneyRendererProbe(mainWindow, probeOptions);
    // The switcher sat in the bar's "More" panel, which gave the focus back
    // to its button when it closed; the click's mousedown then blurred that
    // button (Material's FocusMonitor drops its cdk-focused classes) after
    // the app had settled, and every iteration was rejected as activity
    // before the click (R1, 18 Nov 2026). Since R3 the dashboard's link,
    // clicked just before, can hold it the same way. Like the hover below, the focus leaves
    // first, before the settle wait.
    await mainWindow.evaluate(() =>
        (document.activeElement as HTMLElement | null)?.blur()
    );
    // Hover first so hover effects (and anything they trigger) happen
    // before the app settles, not inside the measured window.
    await card.hover({ timeout: timeoutMs });
    // The boundary for late requests is the ledger position the accepted
    // quiet sample read, like its DOM and IPC counts; a fresh mark taken
    // here would skip a request that arrived while that sample was still
    // reading the IPC capture. Requests from that position on but before
    // the renderer's click stamp arrived after the app settled, and the
    // record rejects such an iteration.
    const { ledgerMark: settledLedgerMark, settle } =
        await waitForJourneyClickQuiet(electronApp, mainWindow, ledger, {
            errorPrefix: ERROR_PREFIX,
            ipcCaptureStateKey: OPEN_SOURCE_JOURNEY_MAIN_IPC_STATE_KEY,
            probeStateKey: probeOptions.stateKey,
        });
    // J1's capture was only needed to see pending launch calls while
    // settling; detached, it no longer runs for every J2 bridge call.
    await detachJourneyMainIpcCapture(electronApp, JOURNEY_MAIN_IPC_STATE_KEY);
    await card.click({ timeout: timeoutMs });
    const renderer: JourneyRendererProbeState =
        await waitForJourneyRendererProbe(
            mainWindow,
            probeOptions.stateKey,
            timeoutMs
        );
    // Every counter is final at the terminal: reading the clock moves none.
    const rendererClock = await readJourneyRendererClock(() =>
        mainWindow.evaluate(() => performance.timeOrigin + performance.now())
    );
    const ipc = await readJourneyMainIpcCapture(
        electronApp,
        OPEN_SOURCE_JOURNEY_MAIN_IPC_STATE_KEY,
        10_000
    );
    const settledAfterLedgerMark = await waitForJourneyMockQuiet(
        ledger,
        ERROR_PREFIX
    );
    await new Promise((resolve) =>
        setTimeout(resolve, LATE_REQUEST_OBSERVATION_MS)
    );
    // The journey starts at the renderer's click stamp, not when Playwright
    // began its actionability checks, so a request that arrives in between
    // stays before the click like it does for every other J2 counter. The
    // ledger's clock is this process's and the stamp is the renderer's, so
    // the arrivals are told on the renderer's.
    const clickEpochMs = renderer.start?.epochMs;
    if (clickEpochMs === undefined) {
        throw new Error('open-source-journey-click-not-started');
    }
    const sinceSpawn = onJourneyRendererClock(
        ledger.since(spawnLedgerMark),
        rendererClock
    );
    const beforeClick = sinceSpawn.filter(
        (entry) => entry.epochMs < clickEpochMs
    );
    const afterClick = sinceSpawn.filter(
        (entry) => entry.epochMs >= clickEpochMs
    );
    return {
        http: {
            afterSettleBeforeClick: beforeClick.filter(
                (entry) => entry.sequence >= settledLedgerMark
            ).length,
            afterSettled: afterClick.filter(
                (entry) => entry.sequence >= settledAfterLedgerMark
            ),
            beforeClick,
            rendererClock,
            requests: afterClick.filter(
                (entry) => entry.sequence < settledAfterLedgerMark
            ),
        },
        ipc,
        pid: session.launch.pid,
        renderer,
        settle,
    };
}

/**
 * Makes the Xtream portal the active account, as Hugo does, and returns the
 * bar tab of its first section: J2's click. Since R3 (C206 a, Hugo, 29 Nov
 * 2026 at 20:15) the switcher is gone: the account is chosen on « Comptes »
 * (`chooseAccount`), then the journey goes back to the dashboard where J1
 * ended, so the measured click leaves the same page as before. Neither
 * belongs to the measure: the settle wait lets them finish first. "More" is
 * closed here if it is open, so the click is the same on both sides of a
 * comparison (it closed with a choice since 95a7857a5; before, the measured
 * click would have closed it first, a light dismiss).
 */
async function chooseOpenSourcePortal(
    page: Page,
    timeoutMs: number
): Promise<Locator> {
    await chooseAccount(page, defaultXtreamPortalName);
    await goToDashboard(page);
    const more = page.locator('#rail-more-panel');
    if (await more.isVisible()) {
        await page
            .locator('[data-test-id="rail-more"]')
            .click({ timeout: timeoutMs });
        await more.waitFor({ state: 'hidden', timeout: timeoutMs });
    }
    const types = await page.evaluate(
        async (name) =>
            (await window.electron.dbGetAppPlaylists()).find(
                (row) => row.title === name
            )?.xtreamContentTypes,
        defaultXtreamPortalName
    );
    const section = getXtreamContentRoute(types);
    const key = section === 'live' || section === 'series' ? section : 'movies';
    const tab = page.locator(
        `nav.rail-scroller a.bar-tab[data-test-id="bar-tab-${key}"]`
    );
    await tab.waitFor({ state: 'visible', timeout: timeoutMs });
    return tab;
}
