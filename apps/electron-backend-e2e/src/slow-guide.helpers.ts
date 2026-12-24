import type { LaunchedElectronApp } from './electron-test-fixtures';
import {
    delayIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { letTimePass } from './painted-text.helpers';

/** What the pages ask the PC's guide: who is on, and the channels' logos. */
const GUIDE_QUESTIONS = [
    'GET_CHANNEL_PROGRAMS',
    'GET_CURRENT_PROGRAMS_BATCH',
    'EPG_GET_CHANNEL_METADATA',
];

/** The app, its guide able to answer late (`laterWithASlowGuide`). */
export function launchWithItsGuide(
    dataDir: string
): Promise<LaunchedElectronApp> {
    return launchElectronWithChannelHolds(dataDir, GUIDE_QUESTIONS);
}

/**
 * Six minutes later, and the guide two seconds away: every page asks it
 * again, and shows what it has meanwhile. A test's guide holds one channel
 * and answers before the first picture is painted: what a page shows while a
 * big one looks was never on screen, and the old code passed (run
 * 51509870505).
 */
export async function laterWithASlowGuide(
    app: LaunchedElectronApp
): Promise<void> {
    await letTimePass(app.mainWindow, 6 * 60_000);
    for (const question of GUIDE_QUESTIONS) {
        await delayIpcChannel(app, question, 2_000);
    }
}
