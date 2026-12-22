import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { crashElectronApp } from './support/crash-electron-app';
import {
    describeLocalStorageOnDisk,
    describeLocalStorageOpening,
    waitForLocalStorageOnDisk,
} from './support/local-storage-on-disk';

// SONDE, jamais sur master (3R-E2E-XTREAM-RECOVERY-ACK-209-INSTABLE-F3) : le stockage local perdu en entier après un arrêt brutal
// et une relance. Deux façons de tuer : au calme (l'écriture est sur le disque), et en pleine écriture.
const CYCLES = 14;

/** Le verrou de la base (`LOCK`) : Chromium l'ouvre sans partage ; tant qu'il est tenu, l'ouvrir ici échoue. */
async function lockHeldFor(dataDir: string): Promise<number> {
    const lock = join(dataDir, 'user-data', 'Local Storage', 'leveldb', 'LOCK');
    const start = Date.now();
    while (Date.now() - start < 10_000) {
        try {
            closeSync(openSync(lock, 'r+'));
            return Date.now() - start;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return -1;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    }
    return 10_000;
}

async function sonde(dataDir: string, busy: boolean): Promise<void> {
    test.setTimeout(400_000);
    const losses: string[] = [];
    const held: number[] = [];
    const unwritten: number[] = [];
    let app = await launchElectronApp(dataDir);
    // Les compteurs se lisent-ils ici ? Dit dans le message d'une perte : sinon, leur absence ne voudrait rien dire.
    const counts = await describeLocalStorageOpening(app);
    try {
        await app.mainWindow.evaluate(() =>
            localStorage.setItem('sonde-fond', 'fond-pose')
        );
        await app.electronApp.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].webContents.session.flushStorageData()
        );
        const base = await waitForLocalStorageOnDisk(
            dataDir,
            'fond-pose',
            15_000
        );
        expect(base, 'la 1re écriture est sur le disque').toBe(true);

        for (let cycle = 1; cycle <= CYCLES; cycle += 1) {
            const mark = `marque-${cycle}-fin`;
            await app.mainWindow.evaluate(
                ({ mark, busy }) => {
                    localStorage.setItem('sonde-gros', mark.repeat(2000));
                    localStorage.setItem('sonde', mark);
                    if (busy) {
                        setInterval(() => {
                            localStorage.setItem(
                                `sonde-${Math.floor(Math.random() * 40)}`,
                                String(Math.random()).repeat(300)
                            );
                        }, 1);
                    }
                },
                { mark, busy }
            );
            await app.electronApp.evaluate(({ BrowserWindow }, busy) => {
                const { session } =
                    BrowserWindow.getAllWindows()[0].webContents;
                session.flushStorageData();
                if (busy) setInterval(() => session.flushStorageData(), 5);
            }, busy);
            const written = await waitForLocalStorageOnDisk(dataDir, mark);
            if (!written) unwritten.push(cycle);
            if (busy)
                await new Promise((resolve) =>
                    setTimeout(resolve, 200 + Math.random() * 300)
                );
            await crashElectronApp(app, dataDir);
            const lock = await lockHeldFor(dataDir);
            held.push(lock);
            const before = describeLocalStorageOnDisk(dataDir);
            app = await launchElectronApp(dataDir);
            const seen = await app.mainWindow.evaluate(() => ({
                keys: localStorage.length,
                ground: localStorage.getItem('sonde-fond'),
                mark: localStorage.getItem('sonde'),
            }));
            if (seen.ground === null || (written && seen.mark !== mark)) {
                losses.push(
                    `cycle ${cycle}, écrit ${written}, LOCK ${lock} ms, ${seen.keys} clés, marque ${seen.mark} ; ${await describeLocalStorageOpening(app)} ; APRÈS ${describeLocalStorageOnDisk(dataDir)} ; AVANT ${before}`
                );
                await app.mainWindow.evaluate(() =>
                    localStorage.setItem('sonde-fond', 'fond-pose')
                );
            }
        }
    } finally {
        await closeElectronApp(app);
    }
    const slowest = Math.max(...held);
    // GitHub garde 400 lettres d'un message : la 1re perte en entier, les autres comptées.
    expect(
        losses,
        `${losses.length}/${CYCLES} perdus, LOCK ${slowest} ms au plus, pas écrit : ${unwritten.join(',') || 'aucun'} ; ${losses[0] ?? ''}`
    ).toEqual([]);
    // Sans perte, un verrou tenu longtemps trahirait la course du verrou ; et des compteurs illisibles se disent.
    expect(slowest, `LOCK tenu : ${held.join(',')} ms`).toBeLessThan(500);
    expect(counts, 'les compteurs de Chromium se lisent').toMatch(
        /^OpenDatabase\.OnDisk 0x1/
    );
}

test('sonde du stockage local : calme', ({ dataDir }) => sonde(dataDir, false));

test('sonde du stockage local : en pleine écriture', ({ dataDir }) =>
    sonde(dataDir, true));
