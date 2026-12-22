/**
 * What becomes of one launch of the Direct speed lock
 * (aurora-live-list-speed.e2e.ts), once measured.
 *
 * - « deja-vu »: the fixture tile already showed its programme when the probe
 *   was armed, before the category click. The root view (« all channels », the
 *   same grid) asks the guide for its tiles as soon as it renders, and on a
 *   loaded machine its answer can land before `page.evaluate(armProbe)`: the
 *   witness then measures nothing — a return of the 300 ms wait would not
 *   show. At 6 workers (13 Dec 2026) one « reduit » launch of twelve did so,
 *   the app right (3R-E2E-TROIS-INSTABLES-A-6-F4). The launch is redone in a
 *   new app, twice at most; a third keeps it, and the test fails on it (the
 *   guard stays).
 * - « jeu »: Hugo played through it (his rule of 26 Nov 2026 at 01:00): redone
 *   twice at most; a third is kept as « garder-pendant-jeu », never judged.
 * - « garder »: measured, kept.
 */
export const MAX_LAUNCH_REDOS = 2;

export type LaunchFate = 'deja-vu' | 'jeu' | 'garder' | 'garder-pendant-jeu';

export function launchFate(
    launch: { dejaVu: boolean },
    redone: { dejaVu: number; jeu: number },
    hugoPlays: () => boolean
): LaunchFate {
    if (launch.dejaVu && redone.dejaVu < MAX_LAUNCH_REDOS) {
        return 'deja-vu';
    }
    if (!hugoPlays()) {
        return 'garder';
    }
    return redone.jeu < MAX_LAUNCH_REDOS ? 'jeu' : 'garder-pendant-jeu';
}
