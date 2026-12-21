import { effect, signal, untracked, type Signal } from '@angular/core';

/**
 * "Show French content only" changed, and the desktop database worker has
 * applied it (Hugo, 17 Nov 2026: « Français seul, coché d'office »): the
 * catalog rows a store keeps in memory were read under the other value, so
 * they are read again. The settings save announces it once the main process
 * answered, never before: an earlier reload could still be answered under
 * the old value.
 */
const eventName = 'aurora-content-language-changed';
const revision = signal(0);

/**
 * How many times the option changed since the app started. Every screen
 * that keeps catalog rows or title matches reads it in an effect (or in a
 * load key), so ticking or unticking the option reloads it at once,
 * wherever it is (Hugo, 17 Nov 2026 at 20:30: « je veux que ca se met a jour
 * direct donc totu les trucs etrangers se cache direct pareil dans la
 * vitrine » ; « partout »).
 */
export const contentLanguageRevision: Signal<number> = revision.asReadonly();

export function announceContentLanguageChange(): void {
    revision.update((value) => value + 1);
    window.dispatchEvent(new Event(eventName));
}
export function observeContentLanguageChanges(refresh: () => void): () => void {
    window.addEventListener(eventName, refresh);
    return () => window.removeEventListener(eventName, refresh);
}

type HeardFrenchBridge = {
    onHeardFrenchChanged?: (callback: () => void) => () => void;
};
let heardFrenchBridge: HeardFrenchBridge | null = null;

/**
 * The desktop's background listening showed a film or series it heard in
 * French, or hid one again (C142 a): the screens reload as when the option
 * is ticked. Listened to once per bridge, from this module's first load.
 */
export function listenToHeardFrenchChanges(
    bridge: HeardFrenchBridge | undefined = typeof window === 'undefined'
        ? undefined
        : (window as { electron?: HeardFrenchBridge }).electron
): void {
    if (!bridge?.onHeardFrenchChanged || bridge === heardFrenchBridge) return;
    heardFrenchBridge = bridge;
    bridge.onHeardFrenchChanged(announceContentLanguageChange);
}

listenToHeardFrenchChanges();

/**
 * Runs `refresh`, untracked, each time the option changes after this call —
 * never at the start, when the screen loads under the current value anyway.
 * The effect ends with the injection context it is called from (a component
 * left, a service destroyed).
 */
export function onContentLanguageChange(refresh: () => void): void {
    let seen = untracked(contentLanguageRevision);
    effect(() => {
        const value = contentLanguageRevision();
        if (value === seen) {
            return;
        }
        seen = value;
        untracked(refresh);
    });
}
