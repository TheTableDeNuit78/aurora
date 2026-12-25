// JETABLE (window 4, 25 Dec 2026): never on master. The « at rest » probe, played whole at a tenth of its waits in the app of the e2e: does it read the
// processor and the memory of every process, does it reduce the window, does it see its two witnesses.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';

const SONDE = join(__dirname, '../../../tools/aurora-speed/at-rest.cjs');
const PORT = '9561';

test('@electron @xtream the « at rest » probe reads the app', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(400_000);
    await resetMockServers(request, ['xtream']);
    const first = await launchElectronApp(dataDir);
    try {
        await addXtreamPortal(first.mainWindow);
        await waitForXtreamWorkspaceReady(first.mainWindow);
    } finally {
        await closeElectronAppAndConfirmExit(first);
    }
    // Started again alone, as on the PC: a page Playwright launched is pinned visible (electron-unautomated-launch.ts), reduced or not.
    const app = spawn(
        join(workspaceRoot, 'node_modules/electron/dist/electron.exe'),
        buildElectronLaunchArgs([`--remote-debugging-port=${PORT}`]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(dataDir),
            stdio: 'ignore',
        }
    );
    try {
        const sortie = test.info().outputPath('at-rest.json');
        const lance = spawn(process.execPath, [SONDE, PORT, sortie], {
            env: {
                ...process.env,
                BUREAU: 'Default',
                MONTRER: '1',
                SANS_PROFIL: '1',
                TOURS: '3',
                VITE: '0.1',
            },
            stdio: 'inherit',
        });
        const [code] = await once(lance, 'exit');
        const lu = JSON.parse(readFileSync(sortie, 'utf8'));
        expect(lu.rates).toEqual([]);
        expect(lu.reduire).toMatch(/reduites 1$/);
        expect(lu.temoinProcesseur.juste).toBe(true);
        expect(lu.temoinMemoire.juste).toBe(true);
        expect(code).toBe(0);
    } finally {
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
});
