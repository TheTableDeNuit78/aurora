// JETABLE (window 4, 25 Dec 2026): never on master. The « at rest » probe, played whole at a tenth of its waits in the app of the e2e: does it read the
// processor and the memory of every process, does it reduce the window, does it see its two witnesses.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const SONDE = join(__dirname, '../../../tools/aurora-speed/at-rest.cjs');

test('@electron @xtream the « at rest » probe reads the app', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(400_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        await addXtreamPortal(app.mainWindow);
        await waitForXtreamWorkspaceReady(app.mainWindow);
        const [port] = readFileSync(
            join(dataDir, 'user-data', 'DevToolsActivePort'),
            'utf8'
        ).split('\n');
        const sortie = test.info().outputPath('at-rest.json');
        const lance = spawn(process.execPath, [SONDE, port.trim(), sortie], {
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
        await closeElectronApp(app).catch(() => undefined);
    }
});
