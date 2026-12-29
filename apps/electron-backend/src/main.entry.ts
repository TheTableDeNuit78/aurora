/**
 * Process entry of the Electron main process. It becomes
 * `dist/apps/electron-backend/main.js`: the file Electron, `nx serve`, the E2E
 * fixtures and the packaged app launch.
 *
 * It enables the V8 compile cache and only then requires the application
 * bundle, `main.app.js` (built from `main.ts`). V8 writes a code cache for
 * the script being compiled, so a call inside the bundle would leave the
 * bundle itself uncached; only this small file pays the uncached compile.
 * Keep it free of imports beyond `electron`, Node built-ins, the guard
 * helper and the profile name: anything imported here is compiled before the
 * cache is on.
 */
import { app } from 'electron';
import * as nodeModule from 'node:module';
import {
    enableStartupCompileCache,
    publishCompileCacheOutcome,
    type CompileCacheModule,
} from './app/services/compile-cache';
import { auroraUserDataPath } from './app/services/aurora-profile-name';

declare const __non_webpack_require__: NodeJS.Require;

publishCompileCacheOutcome(
    enableStartupCompileCache({
        module: nodeModule as CompileCacheModule,
        // Aurora's own profile, the folder electron-profile-bootstrap.ts sets
        // as userData later. Never app.getPath('userData') here: before that
        // it is the folder named after the package — %APPDATA%\IPTVnator once
        // packaged (an installed IPTVnator's), electron-backend unpackaged
        // (an IPTVnator v0.19 profile). E2E runs are redirected inside
        // resolveCompileCacheDirectory().
        userDataPath: () => auroraUserDataPath(app.getPath('appData')),
    })
);

// Resolved next to this file at run time; webpack must not inline it.
__non_webpack_require__('./main.app.js');
