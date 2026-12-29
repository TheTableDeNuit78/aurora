import { inject, Injectable, Injector, signal } from '@angular/core';
import {
    phoneApp,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { MiniPlayerService } from '@iptvnator/ui/playback';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
} from '../account-full/account-full-check.service';

/**
 * « Lire dans un autre lecteur » on a film's and a series' sheet (Hugo,
 * 29 Dec 2026 at 16:27): the title goes to the player chosen in Settings, or
 * to the one he picks in Android's own list when none is. The phone app finds
 * the players installed by itself (`ExternalPlayer.java`).
 */
@Injectable({ providedIn: 'root' })
export class OtherPlayerService {
    /** Asked for at the press alone: a sheet that never opens one pays nothing. */
    private readonly injector = inject(Injector);

    /** Whether this app can hand a title over: the phone's, for now. */
    get available(): boolean {
        return phoneApp() !== null;
    }

    /** From the press until the title left, or did not. */
    readonly opening = signal(false);

    /**
     * Hands the title over, from its `startTime` on. The other player takes a
     * place of the account as ours would: « Compte plein » is asked the same
     * way, then what plays here lets its own go.
     *
     * @returns whether the title left for the other player.
     */
    async open(
        playlist: AccountFullPlaylist | null | undefined,
        playback: Pick<
            ResolvedPortalPlayback,
            'streamUrl' | 'title' | 'startTime'
        >,
        still: () => boolean
    ): Promise<boolean> {
        if (!this.available || this.opening()) return false;
        this.opening.set(true);
        try {
            const place = this.injector
                .get(AccountFullCheckService)
                .beforeStart(playlist, playback.streamUrl, { still });
            if (place !== true && !(await place)) return false;
            // The answer was a round-trip: he may have left the sheet.
            if (!still()) return false;
            this.injector.get(MiniPlayerService).close();
            phoneApp()?.tell(
                'openExternal',
                playback.streamUrl,
                playback.title ?? '',
                playback.startTime ?? 0
            );
            return true;
        } finally {
            this.opening.set(false);
        }
    }
}
