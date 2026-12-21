import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
    AURORA_PROFILE_NAME,
    isOldAuroraData,
    legacyProfileRoot,
    resolveAuroraProfile,
} from './aurora-profile';
import { auroraUserDataPath } from './aurora-profile-name';
import { resolveCompileCacheDirectory } from './compile-cache';

describe('Aurora keeps data of its own', () => {
    let root: string;
    let appData: string;
    let home: string;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'aurora-profile-test-'));
        appData = join(root, 'Roaming');
        home = join(root, 'home');
        mkdirSync(appData, { recursive: true });
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('uses its own folders, apart from an installed IPTVnator and the old Aurora', () => {
        const profile = resolveAuroraProfile(appData, {}, home);
        expect(profile).toEqual({
            userData: join(appData, AURORA_PROFILE_NAME),
            dataRoot: join(home, `.${AURORA_PROFILE_NAME}`),
        });
        for (const path of Object.values(profile)) {
            expect(isOldAuroraData(appData, path)).toBe(false);
            expect(path.toLowerCase()).not.toContain('iptvnator');
        }
    });

    it('keeps the V8 compile cache inside the profile it later sets as userData', () => {
        const fromEntry = resolveCompileCacheDirectory({}, () =>
            auroraUserDataPath(appData)
        );
        expect(fromEntry).toBe(
            join(resolveAuroraProfile(appData, {}, home).userData, 'v8-compile-cache')
        );
        expect(fromEntry.toLowerCase()).not.toContain('iptvnator');

        const e2e = { IPTVNATOR_E2E_DATA_DIR: join(root, 'e2e') };
        expect(
            resolveCompileCacheDirectory(e2e, () => auroraUserDataPath(appData))
        ).toBe(
            join(resolveAuroraProfile(appData, e2e, home).userData, 'v8-compile-cache')
        );
    });

    it('never adopts an IPTVnator v0.19 profile found in the real app data', () => {
        mkdirSync(
            join(appData, 'electron-backend', 'IndexedDB', 'file__0.indexeddb.leveldb'),
            { recursive: true }
        );
        expect(resolveAuroraProfile(appData, {}, home).userData).toBe(
            join(appData, AURORA_PROFILE_NAME)
        );
        expect(legacyProfileRoot({})).toBeNull();
    });

    it('keeps the E2E data dir first, with its legacy fixtures, as IPTVnator does', () => {
        const e2e = join(root, 'e2e');
        const env = { IPTVNATOR_E2E_DATA_DIR: ` ${e2e} `, IPTVNATOR_DATA_DIR: join(root, 'ops') };
        expect(resolveAuroraProfile(appData, env, home)).toEqual({
            userData: join(e2e, 'user-data'),
            dataRoot: e2e,
        });
        const legacy = join(e2e, 'electron-backend');
        mkdirSync(join(legacy, 'IndexedDB', 'file__0.indexeddb.leveldb'), {
            recursive: true,
        });
        expect(resolveAuroraProfile(appData, env, home).userData).toBe(legacy);
        expect(legacyProfileRoot(env)).toBe(e2e);
    });

    it('keeps an operator data dir for the databases', () => {
        const ops = join(root, 'ops');
        expect(
            resolveAuroraProfile(appData, { IPTVNATOR_DATA_DIR: ops }, home)
                .dataRoot
        ).toBe(ops);
    });

    it('refuses the old Aurora data in any case, before any folder is created', () => {
        for (const env of [
            { IPTVNATOR_DATA_DIR: join(appData, 'Aurora', 'databases') },
            { IPTVNATOR_DATA_DIR: join(appData, 'aurora') },
            { IPTVNATOR_E2E_DATA_DIR: join(appData, 'AURORA') },
        ]) {
            expect(() => resolveAuroraProfile(appData, env, home)).toThrow(
                'never uses the old Aurora data folder'
            );
        }
        expect(existsSync(join(appData, 'aurora'))).toBe(false);
    });

    it('tells the old Aurora data from folders with a close name', () => {
        expect(isOldAuroraData(appData, join(appData, 'Aurora'))).toBe(true);
        expect(isOldAuroraData(appData, join(appData, 'aurora', 'IndexedDB'))).toBe(true);
        for (const near of ['nouvelle-aurora', 'aurora-nouvelle', 'auroras', '..aurora']) {
            expect(isOldAuroraData(appData, join(appData, near))).toBe(false);
        }
        expect(isOldAuroraData(appData, appData)).toBe(false);
        expect(isOldAuroraData(appData, join(root, 'aurora'))).toBe(false);
    });
});
