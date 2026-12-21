import { existsSync } from 'node:fs';
import { sep } from 'node:path';

/**
 * Where the bundled ffmpeg lives, or null when this build has none.
 *
 * `ffmpeg-static` names the binary next to its own `index.js`. Packaged, that
 * folder sits inside `app.asar`, which Windows cannot execute from; the
 * builder unpacks it (`asarUnpack`), so the same path under
 * `app.asar.unpacked` is the real one. Checked once: a missing binary is
 * answered by the player keeping the stream as it is, never by an ENOENT.
 */
export function resolveBundledFfmpeg(
    load: () => unknown = () => require('ffmpeg-static'),
    exists: (path: string) => boolean = existsSync
): string | null {
    let path: unknown;
    try {
        path = load();
    } catch {
        return null;
    }
    if (typeof path !== 'string' || !path) return null;
    const unpacked = path.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`);
    return exists(unpacked) ? unpacked : null;
}
