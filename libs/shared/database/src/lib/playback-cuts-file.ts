import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { parsePlaybackCut } from '@iptvnator/shared/interfaces';
import { getIptvnatorDataRoot } from './path-utils';

/** One line per cut, beside the base: the PC's own, and its server's. */
export const PLAYBACK_CUTS_FILE = 'coupures.jsonl';
/** The newest kept: months of cuts, some 60 kB. */
export const PLAYBACK_CUTS_KEPT = 500;

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B): keeps a cut the app's player, or
 * a phone, tells. False when it is not one. A disk that refuses it loses the
 * line, never the film.
 */
export function keepPlaybackCut(value: unknown): boolean {
    const cut = parsePlaybackCut(value);
    if (!cut) return false;
    const line = JSON.stringify({ ...cut, at: new Date(cut.at).toISOString() });
    try {
        const file = join(getIptvnatorDataRoot(), PLAYBACK_CUTS_FILE);
        const kept = existsSync(file)
            ? readFileSync(file, 'utf8').split('\n').filter(Boolean)
            : [];
        writeFileSync(
            file,
            `${[...kept, line].slice(-PLAYBACK_CUTS_KEPT).join('\n')}\n`
        );
    } catch (error) {
        console.warn(
            '[playback-cuts] not kept:',
            (error as NodeJS.ErrnoException).code ?? 'unknown'
        );
    }
    return true;
}
