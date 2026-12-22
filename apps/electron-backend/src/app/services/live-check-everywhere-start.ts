/**
 * 3R-T1 (C230 a′, Hugo, 30 Nov 2026 at 17:50: « comme ca 1 seul verifie »):
 * when the app's one channel checker starts asking his accounts' channels of
 * his country, wherever he is — 20 s after the launch, past the first
 * screens. -1 in the Electron e2e runs and the speed benches
 * (IPTVNATOR_E2E_DATA_DIR), as the day's update: a test that counts what goes
 * to the provider would see it, unless one sets the delay (the checker's own
 * e2e does).
 *
 * The preload reads it from its own environment and hands the bridge a
 * number: no IPC is asked for it before the first card. This module imports
 * nothing, so the sandboxed preload can take it.
 */
export function liveCheckEverywhereDelayMs(
    env: NodeJS.ProcessEnv = process.env
): number {
    const delay = Number(env['AURORA_LIVE_CHECK_EVERYWHERE_MS']?.trim() || NaN);
    if (Number.isFinite(delay) && delay >= 0) return delay;
    return env['IPTVNATOR_E2E_DATA_DIR']?.trim() ? -1 : 20_000;
}
