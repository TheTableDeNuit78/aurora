import { join } from 'node:path';

/**
 * Aurora's profile folder name (Hugo, 16 Nov 2026): neither `iptvnator`, an
 * installed IPTVnator's, nor `Aurora`, the old Aurora app's real data.
 *
 * Kept free of imports beyond Node built-ins: `main.entry.ts` needs it before
 * the V8 compile cache is on, and `aurora-profile.ts` pulls the database
 * library in.
 */
export const AURORA_PROFILE_NAME = 'nouvelle-aurora';

/** Aurora's `userData` outside E2E runs: `<appData>/nouvelle-aurora`. */
export function auroraUserDataPath(appData: string): string {
    return join(appData, AURORA_PROFILE_NAME);
}
