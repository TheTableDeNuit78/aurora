import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { LaunchedElectronApp } from '../electron-test-fixtures';

/**
 * Waits until the profile's Local Storage journal holds `text`. The app asks
 * for that write (`flushStorageData()`), but Electron never says when it ends:
 * on a slow machine, a kill sent right after came first. Past the limit the
 * caller goes on, and the next launch judges what was kept. It cannot tell who
 * asked: Chromium also writes on its own, 5 s after the oldest change still
 * waiting. The caller checks the app's own request.
 */
export async function waitForLocalStorageOnDisk(
    dataDir: string,
    text: string,
    limitMs = 2000
): Promise<boolean> {
    const journal = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    const shapes = [Buffer.from(text, 'latin1'), Buffer.from(text, 'utf16le')];
    const end = Date.now() + limitMs;
    for (;;) {
        const written = readdirSync(journal)
            .filter((name) => name.endsWith('.log'))
            .some((name) => {
                const bytes = readFileSync(join(journal, name));
                return shapes.some((shape) => bytes.includes(shape));
            });
        if (written) return true;
        if (Date.now() >= end) return false;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

/** One short line: LevelDB's own journal without its dates, then its files. */
export function describeLocalStorageOnDisk(dataDir: string): string {
    const base = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    try {
        const names = readdirSync(base).sort();
        const journal = names.includes('LOG')
            ? readFileSync(join(base, 'LOG'), 'utf8')
                  .split('\n')
                  .map((line) =>
                      line
                          .trim()
                          .replace(/^\S+ \S+ /, '')
                          .replace(/[A-Z]:.*leveldb\W?/, '')
                          .slice(0, 45)
                  )
                  .filter(Boolean)
                  .slice(0, 2)
                  .join('; ')
            : 'no LOG';
        const files = names
            .filter((name) => !['LOCK', 'LOG', 'LOG.old'].includes(name))
            .map((name) => `${name}:${statSync(join(base, name)).size}`);
        return `[${journal}] ${files.join(' ')}`;
    } catch (error) {
        return `unreadable: ${(error as NodeJS.ErrnoException).code}`;
    }
}

/**
 * Chromium's own counts for this run, read in `chrome://histograms`: how often
 * it opened, destroyed and recovered the database, as `status x times` (0 ok,
 * 1 not found, 2 corruption, 3 not supported, 4 invalid, 5 read or write error).
 */
export async function describeLocalStorageOpening(
    app: LaunchedElectronApp
): Promise<string> {
    const read = app.electronApp.evaluate(async ({ BrowserWindow }) => {
        const view = new BrowserWindow({ show: false });
        try {
            await view.loadURL('chrome://histograms/#Storage.LocalStorage');
            for (let turn = 0; turn < 40; turn += 1) {
                const rows: [string, string][] =
                    await view.webContents.executeJavaScript(
                        `[...document.querySelectorAll('#histograms .histogram-header-text')].map((head) => {
                            let node = head;
                            while (node.parentElement && node.parentElement.id !== 'histograms') node = node.parentElement;
                            return [head.textContent, node.querySelector('p')?.textContent ?? ''];
                        })`
                    );
                if (rows.length)
                    return rows
                        .filter(([head]) =>
                            /\.(OpenDatabase|DestroyDatabase|Recovery)\./.test(
                                head
                            )
                        )
                        .map(([head, body]) => {
                            const name = /Storage\.LocalStorage\.(\S+)/.exec(
                                head
                            )?.[1];
                            const counts = [
                                ...body.matchAll(/^(\d+)\s.*\((\d+) = /gm),
                            ].map((bucket) => `${bucket[1]}x${bucket[2]}`);
                            return `${name} ${counts.join(',')}`;
                        })
                        .join('; ');
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            return 'no counts';
        } finally {
            view.destroy();
        }
    });
    const late = new Promise<string>((resolve) =>
        setTimeout(() => resolve('counts too late'), 10_000)
    );
    return Promise.race([
        read.catch((error: Error) => `counts: ${error.message.slice(0, 80)}`),
        late,
    ]);
}
