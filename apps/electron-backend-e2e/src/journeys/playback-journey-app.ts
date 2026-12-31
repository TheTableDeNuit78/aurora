import type { Page } from '@playwright/test';

import { enterAccount } from '../support/open-active-account';
import { configureLiveFormat } from '../xtream-live-format.fixture';
import {
    JOURNEY_CLICK_QUIET_MS,
    waitForJourneyClickQuiet,
} from '../performance/journey-click-settle';
import {
    blockJourneyExternalArtwork,
    readJourneyExternalArtworkCancelled,
} from '../performance/journey-external-artwork';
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
    createPlaybackJourneyProbeOptions,
    waitForJourneyRendererProbe,
    withJourneyDiagnosis,
} from '../performance/journey-renderer-probe';
import {
    PLAYBACK_JOURNEY_AFTER_PLAYING_WINDOW_MS,
    type PlaybackJourneyMeasurement,
} from '../performance/playback-journey-record';
import {
    PLAYBACK_JOURNEY_RIBBON_SCROLLER_SELECTOR,
    PLAYBACK_JOURNEY_RIBBON_SELECTOR,
    playbackJourneyRibbonWidthError,
} from '../performance/playback-journey-ribbon';
import type {
    LaunchJourneySeedOptions,
    LaunchJourneySession,
} from './launch-journey-app';

/**
 * J3 "Playback": runs inside a process that J1 has just launched. The test
 * opens the Xtream portal's live section and its first category (not
 * measured), lets the app settle like J2, then clicks the first live channel
 * and measures until the HTML5 player's video element fires `playing`.
 *
 * The portal is the mock's `journey-live` account (`live-fallback`'s catalog
 * with a guide laid out on the clock, so the guide ribbon under the player
 * renders the same ticks and blocks at any time of day), whose `.ts` live URLs
 * serve a local six-second H.264 baseline + AAC MPEG-TS fixture
 * (`apps/xtream-mock-server/src/fixtures/live.mpegts`). The HTML5 player
 * plays it through mpegts.js and Media Source Extensions, which Electron's
 * Chromium supports on every platform. The marketing accounts' live URLs
 * serve zero-filled bytes that no player can decode, and the other accounts
 * redirect to a public HLS stream. Contract:
 * docs/architecture/performance-journeys.md.
 */
export const PLAYBACK_JOURNEY_MAIN_IPC_STATE_KEY =
    '__iptvnatorJourneyPlaybackMainIpcCapture';
export const PLAYBACK_JOURNEY_PORTAL_NAME = 'Journey live portal';
const ERROR_PREFIX = 'playback-journey';

/** Seeds J2's profile with the local-media portal and the HTML5 player. */
export const PLAYBACK_JOURNEY_SEED: LaunchJourneySeedOptions = {
    // The built-in HTML5 player with the `ts` stream format: live URLs end
    // in `.ts`, which the mock serves from the local fixture.
    configure: (page) => configureLiveFormat(page, 'html5', 'ts'),
    portal: {
        name: PLAYBACK_JOURNEY_PORTAL_NAME,
        password: 'journey-live',
        username: 'journey-live',
    },
};

/**
 * The portal chosen on « Comptes » → its live section → first category,
 * as a user would. Sources had the portal's row to click until
 * S2-6 (cfb651429, C167 b, 29 Nov 2026): « Comptes » with an account is the
 * mock-up's poster alone now, so the row this waited 120 s for is gone: the
 * account is chosen by its card, then its bar tab opens it
 * (`enterAccount`). None of it is measured:
 * the journey starts at the channel click.
 */
async function openLiveCategory(page: Page, timeoutMs: number): Promise<void> {
    await enterAccount(page, {
        title: PLAYBACK_JOURNEY_PORTAL_NAME,
        tab: 'live',
    });
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/live/, {
        timeout: timeoutMs,
    });
    await page
        .locator('app-workspace-context-panel .category-item')
        .first()
        .click({ timeout: timeoutMs });
}

/**
 * `spawnLedgerMark` is the ledger position taken before the process was
 * spawned, so the launch's and the navigation's mock traffic is kept as
 * evidence.
 */
export async function measurePlaybackJourney(
    session: LaunchJourneySession,
    ledger: JourneyMockRequestLedger,
    spawnLedgerMark: number,
    timeoutMs: number
): Promise<PlaybackJourneyMeasurement> {
    const { electronApp, mainWindow } = session;
    const probeOptions = withJourneyDiagnosis(
        createPlaybackJourneyProbeOptions()
    );
    const startClick = probeOptions.startClick;
    if (!startClick) {
        throw new Error('playback-journey-probe-without-start');
    }
    await blockJourneyExternalArtwork(electronApp);
    await openLiveCategory(mainWindow, timeoutMs);
    const channel = mainWindow.locator(startClick.selector).first();
    await channel.waitFor({ state: 'visible', timeout: timeoutMs });
    await installJourneyMainIpcCapture(electronApp, {
        channel: JOURNEY_RENDERER_API_TRACE_CHANNEL,
        sentinelId: probeOptions.sentinelId,
        sentinelMethod: probeOptions.sentinelMethod,
        startSentinelId: startClick.sentinelId,
        stateKey: PLAYBACK_JOURNEY_MAIN_IPC_STATE_KEY,
    });
    await armJourneyRendererProbe(mainWindow, probeOptions);
    // Hover first so hover effects happen before the app settles.
    await channel.hover({ timeout: timeoutMs });
    const { ledgerMark: settledLedgerMark, settle } =
        await waitForJourneyClickQuiet(electronApp, mainWindow, ledger, {
            errorPrefix: ERROR_PREFIX,
            ipcCaptureStateKey: PLAYBACK_JOURNEY_MAIN_IPC_STATE_KEY,
            probeStateKey: probeOptions.stateKey,
        });
    await detachJourneyMainIpcCapture(electronApp, JOURNEY_MAIN_IPC_STATE_KEY);
    await channel.click({ timeout: timeoutMs });
    const renderer = await waitForJourneyRendererProbe(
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
        PLAYBACK_JOURNEY_MAIN_IPC_STATE_KEY,
        10_000
    );
    const clickEpochMs = renderer.start?.epochMs;
    const playingEpochMs = renderer.terminal?.epochMs;
    if (clickEpochMs === undefined || playingEpochMs === undefined) {
        throw new Error('playback-journey-probe-incomplete');
    }
    // A live stream never leaves the mock quiet, so instead of J2's quiet
    // wait the ledger is watched for a fixed window after `playing`.
    const afterPlayingUntilEpochMs =
        playingEpochMs + PLAYBACK_JOURNEY_AFTER_PLAYING_WINDOW_MS;
    const remainingMs =
        afterPlayingUntilEpochMs -
        (performance.timeOrigin + performance.now() + rendererClock.aheadMs);
    if (remainingMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, remainingMs));
    }
    // The guide ribbon's width, read once every counter is taken (layout
    // reads, no DOM write): the journey-live guide keeps the count the same
    // at any hour only for a band of widths.
    const ribbonWidthError = playbackJourneyRibbonWidthError(
        await mainWindow.evaluate(
            ({ hostSelector, scrollerSelector }) => {
                const hosts =
                    document.querySelectorAll<HTMLElement>(hostSelector);
                const host = hosts.length === 1 ? hosts[0] : null;
                const scroller =
                    host?.querySelector<HTMLElement>(scrollerSelector) ?? null;
                return {
                    ribbons: hosts.length,
                    hostPx: host ? host.clientWidth : null,
                    scrollerPx: scroller ? scroller.clientWidth : null,
                };
            },
            {
                hostSelector: PLAYBACK_JOURNEY_RIBBON_SELECTOR,
                scrollerSelector: PLAYBACK_JOURNEY_RIBBON_SCROLLER_SELECTOR,
            }
        )
    );
    if (ribbonWidthError) {
        throw new Error(ribbonWidthError);
    }
    // The ledger stamps arrivals with this process's clock, the probe with
    // the renderer's: the arrivals are told on the renderer's (as in J2). The
    // record keeps the distance of the nearest request to each boundary, so
    // a count that what is left of the difference could flip is visible.
    const sinceSpawn = onJourneyRendererClock(
        ledger.since(spawnLedgerMark),
        rendererClock
    );
    const beforeClick = sinceSpawn.filter(
        (entry) => entry.epochMs < clickEpochMs
    );
    return {
        externalArtworkCancelled:
            await readJourneyExternalArtworkCancelled(electronApp),
        http: {
            afterPlaying: sinceSpawn.filter(
                (entry) =>
                    entry.epochMs >= playingEpochMs &&
                    entry.epochMs < afterPlayingUntilEpochMs
            ),
            afterSettleBeforeClick: beforeClick.filter(
                (entry) => entry.sequence >= settledLedgerMark
            ).length,
            beforeClick,
            toPlaying: sinceSpawn.filter(
                (entry) =>
                    entry.epochMs >= clickEpochMs &&
                    entry.epochMs < playingEpochMs
            ),
            rendererClock,
        },
        ipc,
        pid: session.launch.pid,
        renderer,
        settle,
    };
}
