import { homedir } from 'os';
import { isAbsolute, join, relative, resolve, sep } from 'path';
import {
    IPTVNATOR_DATA_DIR_ENV,
    IPTVNATOR_E2E_DATA_DIR_ENV,
} from '@iptvnator/shared/database/path-utils';
import { selectLegacyProfile } from './legacy-profile';
import { AURORA_PROFILE_NAME, auroraUserDataPath } from './aurora-profile-name';

/**
 * Aurora keeps data of its own (Hugo, 16 Nov 2026): under the `iptvnator` name
 * it would share an installed IPTVnator's profile (`%APPDATA%\IPTVnator`,
 * `~/.iptvnator`) and could migrate its database; under `Aurora` it would open
 * the old Aurora app's real data, since Windows ignores case in
 * `%APPDATA%\aurora`. The name lives in `aurora-profile-name.ts`, which the
 * process entry can load before the compile cache.
 */
export { AURORA_PROFILE_NAME } from './aurora-profile-name';

/** The old Aurora app's real data: never read, written nor created. */
const OLD_AURORA_DATA = 'aurora';

export interface AuroraProfile {
    /** Chromium and electron-conf persistence. */
    userData: string;
    /** SQLite databases and server profiles (`getIptvnatorDataRoot`). */
    dataRoot: string;
}

/** True for the old Aurora's data folder or anything inside it, in any case. */
export function isOldAuroraData(appData: string, candidate: string): boolean {
    const path = relative(
        resolve(appData, OLD_AURORA_DATA).toLowerCase(),
        resolve(candidate).toLowerCase()
    );
    return !(path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path));
}

function refuseOldAuroraData(
    appData: string,
    paths: (string | null)[]
): void {
    const found = paths.find(
        (path): path is string => !!path && isOldAuroraData(appData, path)
    );
    if (found)
        throw new Error(
            `Aurora never uses the old Aurora data folder: ${found}`
        );
}

/**
 * Chooses Aurora's own folders before anything creates one. An E2E data dir
 * still wins, as in IPTVnator; IPTVnator v0.19 profiles (`electron-backend`)
 * are not Aurora's, so only E2E fixtures can provide one.
 */
export function resolveAuroraProfile(
    appData: string,
    env: NodeJS.ProcessEnv = process.env,
    home: string = homedir()
): AuroraProfile {
    const e2e = env[IPTVNATOR_E2E_DATA_DIR_ENV]?.trim() || null;
    const dataDir = env[IPTVNATOR_DATA_DIR_ENV]?.trim() || null;
    refuseOldAuroraData(appData, [e2e, dataDir]);
    const current = e2e
        ? join(e2e, 'user-data')
        : auroraUserDataPath(appData);
    const userData = (e2e && selectLegacyProfile(e2e, current)) || current;
    const dataRoot = e2e ?? dataDir ?? join(home, `.${AURORA_PROFILE_NAME}`);
    refuseOldAuroraData(appData, [userData, dataRoot]);
    return { userData, dataRoot };
}

/** Aurora looks for an IPTVnator v0.19 profile only in E2E fixtures. */
export function legacyProfileRoot(
    env: NodeJS.ProcessEnv = process.env
): string | null {
    return env[IPTVNATOR_E2E_DATA_DIR_ENV]?.trim() || null;
}
