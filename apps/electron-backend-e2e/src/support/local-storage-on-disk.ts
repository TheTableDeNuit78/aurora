import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Waits until the profile's Local Storage files hold `text` (a random id: a
 * table is compressed, and only what never repeats stays whole there), and
 * fails when they never do: a kill sent before the write would lose it, and the
 * next launch could not tell why. An app that asks for that write
 * (`flushStorageData()`) is never told when it ends. This cannot tell who
 * asked: Chromium also writes on its own, a second after a change
 * (`electron-profile-bootstrap.ts`). The caller checks the app's own request.
 */
export async function waitForLocalStorageOnDisk(
    dataDir: string,
    text: string,
    limitMs = 15_000
): Promise<void> {
    const base = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    const shapes = [Buffer.from(text, 'latin1'), Buffer.from(text, 'utf16le')];
    const end = Date.now() + limitMs;
    for (;;) {
        let unread: unknown;
        // A full journal (`.log`) moves into a table (`.ldb`) and is deleted,
        // possibly between the listing and the read: the next turn finds it.
        const written = readdirSync(base)
            .filter((name) => /\.(log|ldb)$/.test(name))
            .some((name) => {
                try {
                    const bytes = readFileSync(join(base, name));
                    return shapes.some((shape) => bytes.includes(shape));
                } catch (error) {
                    unread = error;
                    return false;
                }
            });
        if (written) return;
        if (Date.now() >= end)
            throw new Error(
                `Local Storage still lacks "${text}" on disk after ${limitMs} ms`,
                { cause: unread }
            );
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}
