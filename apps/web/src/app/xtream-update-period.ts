import { XTREAM_DAILY_UPDATE_MS } from '@iptvnator/services/xtream-daily-refresh';
import {
    normalizeXtreamUpdatePeriod,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';

const HOUR_MS = 60 * 60 * 1000;

const CHOSEN_MS: Readonly<Record<XtreamUpdatePeriod, number>> = {
    '1h': HOUR_MS,
    '6h': 6 * HOUR_MS,
    '12h': 12 * HOUR_MS,
    '24h': 24 * HOUR_MS,
};

/**
 * How long an account read in full waits before the next update
 * (3R-NOUVEAUTES-REGLAGE, C369 1 d; Hugo, 7 Dec 2026 at 02:20: « 1 heure,
 * 6 heures, 12 heures ou 24 heures »): his choice in « Nouveautés » — the
 * hour when none, or one this app does not know — while he uses the app
 * (`inUse`: it opened, he clicked or typed in it, or opened a screen within
 * the last hour). Left alone, never more often than every 6 h
 * (`XTREAM_DAILY_UPDATE_MS`): his provider never says a list did not change,
 * so each update downloads it whole. The hour chosen keeps exactly what ran
 * before the setting (C369 c); 12 h and 24 h hold all the time.
 */
export function periodFor(choice: unknown, inUse: boolean): number {
    const chosen = CHOSEN_MS[normalizeXtreamUpdatePeriod(choice)];
    return inUse ? chosen : Math.max(chosen, XTREAM_DAILY_UPDATE_MS);
}
