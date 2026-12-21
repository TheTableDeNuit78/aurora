/**
 * Main-process copy of "Show French content only" (Hugo, 17 Nov 2026 at
 * 03:51: « Français seul, coché d'office »): on unless he turned it off.
 *
 * The settings events restore it from the store at startup and update it on
 * every SETTINGS_UPDATE that carries it. The database worker client seeds a
 * (re)started worker with it through `workerData`, and pushes each change to
 * the running one, so no read is ever answered with a stale value.
 */
let frenchContentOnly = true;

const listeners = new Set<(active: boolean) => void>();

export function getFrenchContentOnlySetting(): boolean {
    return frenchContentOnly;
}

export function setFrenchContentOnlySetting(active: boolean): void {
    const next = active !== false;
    if (next === frenchContentOnly) return;
    frenchContentOnly = next;
    for (const listener of listeners) listener(next);
}

/** Called on each change, never for a repeated value. */
export function onFrenchContentOnlySettingChange(
    listener: (active: boolean) => void
): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
