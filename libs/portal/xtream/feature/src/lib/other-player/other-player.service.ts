import { inject, Injectable, Injector, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    type OtherPlayer,
    phoneApp,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { DIALOG_CLOSES_AT_ONCE } from '@iptvnator/ui/components/dialog-size';
import { MiniPlayerService } from '@iptvnator/ui/playback';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
} from '../account-full/account-full-check.service';

/**
 * « Lire dans un autre lecteur » on a film's and a series' sheet (Hugo,
 * 29 Dec 2026 at 16:27). On the phone, the title goes to the player chosen in
 * Settings, or to the one he picks in Android's own list when none is; the
 * phone app finds them by itself (`ExternalPlayer.java`). On his PC, Windows
 * says which ones are installed: the only one opens, several are offered.
 */
@Injectable({ providedIn: 'root' })
export class OtherPlayerService {
    /** Asked for at the press alone: a sheet that never opens one pays nothing. */
    private readonly injector = inject(Injector);

    /** Whether this app can hand a title over: the phone's, and the PC's. */
    get available(): boolean {
        return phoneApp() !== null || pcPlayers() !== null;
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
            const pc = phoneApp() ? null : pcPlayers();
            // Before the account is asked: with no player, nothing stops here.
            const player = pc && (await this.choose(pc));
            if (pc && !(player && still())) return false;
            const place = this.injector
                .get(AccountFullCheckService)
                .beforeStart(playlist, playback.streamUrl, { still });
            if (place !== true && !(await place)) return false;
            // The answer was a round-trip: he may have left the sheet.
            if (!still()) return false;
            this.injector.get(MiniPlayerService).close();
            if (pc && player) {
                const { success } = await pc
                    .openInOtherPlayer({
                        playerId: player.id,
                        url: playback.streamUrl,
                        title: playback.title ?? '',
                        startTime: playback.startTime ?? 0,
                    })
                    .catch(() => ({ success: false }));
                if (!success) this.say('OTHER_PLAYER_FAILED');
                return success;
            }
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

    /** The player of this PC to open; `null` when there is none, or no choice. */
    private async choose(pc: PcPlayers): Promise<OtherPlayer | null> {
        const players = await pc.listOtherPlayers().catch(() => null);
        if (!players?.length) {
            this.say(players ? 'OTHER_PLAYER_NONE' : 'OTHER_PLAYER_FAILED');
            return null;
        }
        if (players.length === 1) return players[0];
        const { OtherPlayerChoiceComponent } =
            await import('./other-player-choice.component');
        const chosen = this.injector
            .get(MatDialog)
            .open<unknown, readonly OtherPlayer[], OtherPlayer>(
                OtherPlayerChoiceComponent,
                { ...DIALOG_CLOSES_AT_ONCE, data: players }
            )
            .afterClosed();
        return (await firstValueFrom(chosen)) ?? null;
    }

    private say(key: 'OTHER_PLAYER_NONE' | 'OTHER_PLAYER_FAILED'): void {
        const text = this.injector
            .get(TranslateService)
            .instant(`PORTALS.DETAIL.${key}`);
        this.injector
            .get(MatSnackBar)
            .open(text, undefined, { duration: 4000 });
    }
}

type PcPlayers = Required<
    Pick<Window['electron'], 'listOtherPlayers' | 'openInOtherPlayer'>
>;

/** What opens the players of his PC: the app on Windows, and it alone. */
function pcPlayers(): PcPlayers | null {
    const { platform, listOtherPlayers, openInOtherPlayer } =
        window.electron ?? {};
    return platform === 'win32' && listOtherPlayers && openInOtherPlayer
        ? { listOtherPlayers, openInOtherPlayer }
        : null;
}
