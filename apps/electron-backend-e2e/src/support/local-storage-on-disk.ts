import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Waits until the profile's Local Storage journal holds `text`. The app asks
 * for that write (`flushStorageData()`), but Electron never says when it ends:
 * on a slow machine, a kill sent right after came first. Past the limit the
 * caller goes on, and the next launch judges what was kept. The limit stays
 * well under the 5 s after which Chromium writes on its own, so an app that
 * stops asking is still caught.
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
