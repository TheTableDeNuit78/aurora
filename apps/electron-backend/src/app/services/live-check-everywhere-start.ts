/**
 * 3R-T1 (C230 a′, Hugo, 30 Nov 2026 at 17:50: « comme ca 1 seul verifie »):
 * whether the shell hands the app's one channel checker his accounts (≥ 0:
 * on), so a screen that knows an account by its id alone (the Favoris page)
 * is asked too. Since C239 b (19:32, 19:43) nothing is asked off a screen,
 * whatever the number: it no longer delays anything, it only turns the
 * shell's share on. -1 in the Electron e2e runs and the speed benches
 * (IPTVNATOR_E2E_DATA_DIR), as the day's update: a test that counts what goes
 * to the provider would see it, unless one sets it (the checker's own e2e
 * does).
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
