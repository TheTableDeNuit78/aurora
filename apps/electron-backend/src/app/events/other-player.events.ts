import {
    OTHER_PLAYER_LIST,
    OTHER_PLAYER_OPEN,
    OTHER_PLAYER_PLACE,
    OTHER_PLAYER_READS,
    type OtherPlayer,
    type OtherPlayerRequest,
} from '@iptvnator/shared/interfaces';
import { ipcMain, type WebContents } from 'electron';
import {
    installedPlayers,
    openInOtherPlayer,
} from '../services/other-player/other-player';
import { noteReading } from '../services/streams-let-go';

/**
 * « Lire dans un autre lecteur » (Hugo, 29 Dec 2026 at 16:27 and 16:32): the
 * players this PC has, found by themselves, and one of them opened on a film,
 * whose place there comes back to the page that asked (19:31).
 *
 * DEFAUT-PC-VLC-PERD-LA-PLACE-F5: on an account of one place, his downloads
 * went on 20 s after VLC had opened, and cut it. What is read over there is
 * told to them (`download-place.ts`), and to the page, which pauses them.
 */
export function registerOtherPlayerHandlers(): void {
    ipcMain.handle(OTHER_PLAYER_LIST, async (): Promise<OtherPlayer[]> =>
        (await installedPlayers()).map(({ id, name }) => ({ id, name }))
    );
    ipcMain.handle(
        OTHER_PLAYER_OPEN,
        async ({ sender }, request: OtherPlayerRequest) => ({
            success: await openInOtherPlayer(
                request,
                (place) => tell(sender, OTHER_PLAYER_PLACE, place),
                (reads) => {
                    noteReading('otherPlayer', reads.playing);
                    tell(sender, OTHER_PLAYER_READS, reads);
                }
            ),
        })
    );
}

/** VLC may be closed long after Aurora's window. */
function tell(page: WebContents, channel: string, what: unknown): void {
    if (!page.isDestroyed()) page.send(channel, what);
}
