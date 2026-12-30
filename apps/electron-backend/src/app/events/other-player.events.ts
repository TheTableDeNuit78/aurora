import {
    OTHER_PLAYER_LIST,
    OTHER_PLAYER_OPEN,
    type OtherPlayer,
    type OtherPlayerRequest,
} from '@iptvnator/shared/interfaces';
import { ipcMain } from 'electron';
import {
    installedPlayers,
    openInOtherPlayer,
} from '../services/other-player/other-player';

/**
 * « Lire dans un autre lecteur » (Hugo, 29 Dec 2026 at 16:27 and 16:32): the
 * players this PC has, found by themselves, and one of them opened on a film.
 */
export function registerOtherPlayerHandlers(): void {
    ipcMain.handle(OTHER_PLAYER_LIST, async (): Promise<OtherPlayer[]> =>
        (await installedPlayers()).map(({ id, name }) => ({ id, name }))
    );
    ipcMain.handle(
        OTHER_PLAYER_OPEN,
        async (_event, request: OtherPlayerRequest) => ({
            success: await openInOtherPlayer(request),
        })
    );
}
