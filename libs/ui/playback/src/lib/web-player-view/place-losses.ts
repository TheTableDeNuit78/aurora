import {
    AURORA_PLAYING_STOPPED_MS,
    onSameAccount,
    type AuroraElsewhereStop,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1 (23 Dec 2026): the places the provider
 * took back from Hugo's streams a moment ago — this app's, his phone's, his
 * downloads'. It keeps the newest connection of an account and cuts the older
 * one (measured on 30 Nov and 22 Dec 2026): what it counts there from then on
 * is whoever took that place, none of his stops from before. Still counted as
 * his, a film closed three minutes before the cut hid that person: « Compte
 * plein » said nothing, and the next start cut them.
 */
export class PlaceLosses {
    private losses: readonly AuroraElsewhereStop[] = [];

    /** `false`: known already (the phone and the downloads say theirs again). */
    note(loss: AuroraElsewhereStop): boolean {
        if (
            this.losses.some(({ url, at }) => url === loss.url && at >= loss.at)
        )
            return false;
        this.losses = [
            ...this.losses.filter(
                ({ at }) => loss.at - at < AURORA_PLAYING_STOPPED_MS
            ),
            loss,
        ];
        return true;
    }

    /** Those of the last `withinMs`, oldest first: what the PC tells its phone. */
    within(withinMs: number, nowMs: number): AuroraElsewhereStop[] {
        return this.losses.filter(({ at }) => nowMs - at < withinMs);
    }

    /** Whether the provider may still count this stop. */
    mayCount(stop: AuroraElsewhereStop): boolean {
        return !this.losses.some(
            (loss) => loss.at >= stop.at && onSameAccount(loss.url, stop.url)
        );
    }
}
