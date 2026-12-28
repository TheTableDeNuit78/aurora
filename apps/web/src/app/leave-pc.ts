import type { SyncRuntime } from '../qr-pairing';
import { activityEnabled } from './services/activity-consent';
import { favoritesEnabled } from './services/favorites-consent';
import { historyEnabled } from './services/history-consent';

/** In the order of `syncLoaders`. */
const STILL_ON = [favoritesEnabled, historyEnabled, activityEnabled];

/**
 * The mobile app, 4.52: it no longer reaches its PC, so each sync left on is
 * stopped its own way, which keeps on the phone what the sync held. One that
 * fails is stopped at the next opening: until then the app still reads what
 * the sync held, and nothing is missing.
 */
export async function leavePc(
    loaders: readonly (() => Promise<SyncRuntime>)[],
    on: readonly (() => boolean)[] = STILL_ON
): Promise<void> {
    for (const [at, load] of loaders.entries()) {
        if (!on[at]?.()) continue;
        try {
            await (await load()).setEnabled(false);
        } catch {
            /* At the next opening. */
        }
    }
}
