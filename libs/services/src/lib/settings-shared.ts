import { SHARED_APP_SETTINGS, Settings } from '@iptvnator/shared/interfaces';

/** What the settings store gives this file: its settings, and its save. */
export interface SharedSettingsStore {
    getSettings(): Settings;
    updateSettings(settings: Partial<Settings>): Promise<void>;
}

/**
 * C426 B, 3R-FIREBASE-TITRES-ETRANGERS-F5 (Hugo, 9 Dec 2026 at 02:30: « les
 * titres etrangers ne sont pas envoye vers l'autre pc »): from settings read
 * back — the base's at the window's start, the other PC's when heard — the
 * ones both PCs share (`SHARED_APP_SETTINGS`) that differ from this window's,
 * with the same type: the patch to take; null when none. Loaded only then
 * (`import()`), out of the app's start.
 */
export function sharedSettingsPatch(
    current: Settings,
    restored: unknown
): Partial<Settings> | null {
    if (typeof restored !== 'object' || restored === null) return null;
    const theirs = restored as Record<string, unknown>;
    const mine = current as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    let found = false;
    for (const name of SHARED_APP_SETTINGS) {
        const value = theirs[name];
        if (typeof value !== typeof mine[name]) continue;
        if (JSON.stringify(value) === JSON.stringify(mine[name])) continue;
        patch[name] = value;
        found = true;
    }
    return found ? (patch as Partial<Settings>) : null;
}

/**
 * Takes them: saved here like a form save, and handed to the main process —
 * the patch alone (the whole settings would restart the remote control's
 * server, `settings.events.ts`). True when something was taken.
 */
export async function takeSharedSettings(
    store: SharedSettingsStore,
    restored: unknown
): Promise<boolean> {
    const patch = sharedSettingsPatch(store.getSettings(), restored);
    if (patch === null) return false;
    await store.updateSettings(patch);
    await window.electron?.updateSettings?.(patch)?.catch(() => undefined);
    return true;
}
