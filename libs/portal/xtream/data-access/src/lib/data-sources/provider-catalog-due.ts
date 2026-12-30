import { DestroyRef, effect, untracked, type Injector } from '@angular/core';
import { PHONE_CALM } from '@iptvnator/services';
import {
    normalizePhoneUpdatePeriod,
    phoneApp,
    XTREAM_UPDATE_PERIOD_MS,
} from '@iptvnator/shared/interfaces';

/**
 * When the phone app asks the provider for its lists again (the mobile app,
 * 4.43; Hugo, 23 Dec 2026 at 23:30: « je valide »): his choice in
 * « Nouveautés », once a day until he makes one — 83 MB each time —, and
 * never on a phone hot or short of battery (C641). His finger and his film:
 * `provider-catalog-quiet`; his network: `heavyWaits`.
 */

/** The settings' own signal (`SettingsStore`). */
export interface PeriodSettings {
    readonly phoneUpdatePeriod?: () => unknown;
}

const periodOf = (settings: PeriodSettings): number =>
    XTREAM_UPDATE_PERIOD_MS[
        normalizePhoneUpdatePeriod(settings.phoneUpdatePeriod?.())
    ];

/** A clock set back never leaves lists « of tomorrow » for good. */
export const isAged = (settings: PeriodSettings, since: number): boolean =>
    phoneApp()?.calm !== true &&
    Math.abs(Date.now() - since) >= periodOf(settings);

/**
 * At night (6.4), from half his period on: lists that came at 2 are not a day
 * old at half past 1, and the morning would ask what the night left. Neither
 * the heat nor the battery is looked at: the page may know them no more.
 */
export const isAgedByNight = (
    settings: PeriodSettings,
    since: number
): boolean => Math.abs(Date.now() - since) >= periodOf(settings) / 2;

/** Due, but his network or his phone makes them wait: looked at again then. */
export const HELD_BACK_MS = 30 * 60 * 1000;

/**
 * An app left open: `ask` runs when the oldest list (`oldest`, null: none)
 * comes of age, when he chooses another period — or his choice is read, a
 * moment after the start —, and when the phone has cooled down. One timer, set
 * for that moment: nothing wakes the phone in between. Hidden, it asks
 * nothing: the way back does.
 *
 * Answers what sets the timer again, once lists were asked or added.
 */
export function followPeriod(
    injector: Injector,
    settings: PeriodSettings,
    oldest: () => number | null,
    ask: () => void
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const askSeen = () => {
        if (!document.hidden) ask();
    };
    const calm = injector.get(PHONE_CALM);
    effect(
        () => {
            periodOf(settings);
            if (!calm()) untracked(askSeen);
        },
        { injector }
    );
    injector.get(DestroyRef).onDestroy(() => {
        gone = true;
        clearTimeout(timer);
    });
    return () => {
        clearTimeout(timer);
        const since = oldest();
        if (gone || since === null) return;
        const period = periodOf(settings);
        const left = since + period - Date.now();
        timer = setTimeout(
            askSeen,
            left > 0 ? Math.min(left, period) : HELD_BACK_MS
        );
    };
}
