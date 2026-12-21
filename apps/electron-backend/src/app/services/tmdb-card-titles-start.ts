const CARD_TITLES_START_DELAY_MS = 60_000;

/**
 * When the renderer's first TMDB card-title pass may ask TMDB: a minute
 * after the start, out of the way of the catalog's first reads;
 * `AURORA_TMDB_CARD_TITLES_START_MS` (the e2e) says otherwise. The later
 * passes come every hour. The Electron e2e runs leave it off (-1), as the
 * French-sound listening's: a pass in the middle of another test would rename
 * the cards it reads.
 *
 * R3 (the launch ratchet, 30 Nov 2026): the preload reads it in its own
 * environment and hands it as a value (`tmdbCardTitlesStartMs`), so nothing
 * is asked over IPC before the first card. No import here: the sandboxed
 * preload bundles it as is.
 */
export function tmdbCardTitlesStartDelayMs(
    env: NodeJS.ProcessEnv = process.env
): number {
    const delay = Number(
        env['AURORA_TMDB_CARD_TITLES_START_MS']?.trim() || NaN
    );
    if (Number.isFinite(delay) && delay >= 0) return delay;
    return env['IPTVNATOR_E2E_DATA_DIR']?.trim()
        ? -1
        : CARD_TITLES_START_DELAY_MS;
}
