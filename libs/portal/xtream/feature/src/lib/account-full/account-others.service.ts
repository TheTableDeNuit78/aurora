import { DestroyRef, inject, Injectable } from '@angular/core';
import {
    isXtreamAccountStreamUrl,
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { StreamAccount } from '@iptvnator/shared/interfaces';
import {
    DownloadsJustEndedService,
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { readAccountUserInfo } from './account-user-info';
import { OthersSeenService } from './others-seen.service';

/**
 * A doubt is asked about again this long after the cut: the provider has
 * forgotten his own dead connection by then (305 to 307 s, see
 * `account-connections.ts`), and still counts a parent who took the place.
 */
export const DOUBT_ASKED_AGAIN_MS = 5.5 * 60_000;

type AccountAnswer = Awaited<ReturnType<typeof readAccountUserInfo>>;

/**
 * What the provider's answers say of who else is on an account, told to
 * {@link OthersSeenService}. A doubt goes with the first answer that counts
 * nobody. When he left the film cut, no panel asks any more: one read — no
 * place taken — settles it, or he would be asked for three hours about nobody.
 * That read leaves out what is his ({@link his}): « Réessayer » asks nothing,
 * so the one place counted is most often his film, playing again. Somebody
 * still there is sure, and said to his other devices.
 */
@Injectable({ providedIn: 'root' })
export class AccountOthersService {
    private readonly api = inject(XtreamApiService);
    private readonly seen = inject(OthersSeenService);
    private readonly streams = inject(PlayingStreamsService);
    private readonly anywhere = inject(PlayingAnywhereService);
    private readonly downloads = inject(DownloadsService);
    private readonly downloadEnds = inject(DownloadsJustEndedService);
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

    constructor() {
        inject(DestroyRef).onDestroy(() =>
            this.timers.forEach((timer) => clearTimeout(timer))
        );
    }

    /** Somebody else is counted there; `cut`: said of a film just cut. */
    note(account: StreamAccount, cut = false): void {
        const since = this.seen.note(account, cut);
        if (since === null) return;
        const delay = since + DOUBT_ASKED_AGAIN_MS - Date.now();
        // Still counted that long after the cut: not his dead connection.
        if (delay <= 0) return this.seen.somebody(account);
        const { username } = account;
        // Cut again since: the wait starts over.
        clearTimeout(this.timers.get(username));
        this.timers.set(
            username,
            setTimeout(async () => {
                this.timers.delete(username);
                if (!this.seen.inDoubt(account)) return;
                const [userInfo] = await Promise.all([
                    readAccountUserInfo(this.api, account),
                    // On the phone: what its PC reads there, and stopped.
                    this.anywhere.refreshElsewhereStops(),
                ]);
                const count = counted(userInfo);
                if (count === null) return;
                if (count > this.his(account).length)
                    this.seen.somebody(account);
                else this.seen.nobody(account);
            }, delay)
        );
    }

    /** An answer of the provider: does it count nobody at all? */
    read(account: StreamAccount, userInfo: AccountAnswer): void {
        if (counted(userInfo) === 0) this.seen.nobody(account);
    }

    /**
     * What the provider may count there that is his — what this app, his phone
     * and his PC read, download, or let go of a moment ago. A parent whose
     * place he took back meanwhile (« Lancer quand même ») goes with the
     * doubt: when they come back they cut his film, and are seen again.
     */
    private his(account: StreamAccount): string[] {
        const nowMs = Date.now();
        return [
            ...this.streams.placesHeld(),
            ...this.streams.stoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs),
            ...this.downloads
                .downloads()
                .filter(({ status }) => status === 'downloading')
                .map(({ url }) => url),
            ...this.downloadEnds
                .within(RELEASED_STREAM_GRACE_MS, nowMs)
                .filter((end) => this.streams.losses.mayCount(end))
                .map(({ url }) => url),
            ...this.anywhere.elsewhereHeldNow(),
            ...this.anywhere.pcReadingNow(),
            ...this.anywhere.elsewhereStoppedWithin(
                RELEASED_STREAM_GRACE_MS,
                nowMs
            ),
        ].filter((url) => isXtreamAccountStreamUrl(url, account));
    }
}

/** The places it counts; `null`: not said, which reads as zero elsewhere. */
function counted(userInfo: AccountAnswer): number | null {
    const said = String(userInfo?.active_cons ?? '').trim();
    return /^\d+$/.test(said) ? Number(said) : null;
}
