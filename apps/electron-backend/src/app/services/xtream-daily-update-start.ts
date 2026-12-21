/**
 * When the renderer starts the day's update (R5, C207 b: at the launch, after
 * the first image): 30 s, past the first screens, and before the series
 * backdrop fill (60 s), which then finds the updated accounts filled and asks
 * for no second series list. -1 in the Electron e2e runs and the speed benches
 * (IPTVNATOR_E2E_DATA_DIR), as that fill and the TMDB names, unless one sets
 * the delay (the update's own e2e does).
 *
 * The preload reads it from its own environment, as it reads the trace flags
 * (`debug-trace.ts`), and hands the bridge a number: no IPC is asked for it
 * before the first card (the launch ratchet, `renderer.ipcCallsToFirstCard`,
 * counted 19 instead of 18 while the renderer asked the main for it). This
 * module imports nothing, so the sandboxed preload can take it.
 */
export function xtreamDailyUpdateStartDelayMs(
    env: NodeJS.ProcessEnv = process.env
): number {
    const delay = Number(
        env['AURORA_XTREAM_DAILY_UPDATE_START_MS']?.trim() || NaN
    );
    if (Number.isFinite(delay) && delay >= 0) return delay;
    return env['IPTVNATOR_E2E_DATA_DIR']?.trim() ? -1 : 30_000;
}
