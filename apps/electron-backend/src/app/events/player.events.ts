import { ipcMain } from 'electron';
import { PLAYBACK_SET_KEEP_AWAKE } from '@iptvnator/shared/interfaces';
import { setPlaybackKeepAwake } from '../services/playback-keep-awake.service';

/**
 * The player's main-process command: keep the display awake while the app's
 * own player plays. MPV and VLC, which Aurora launched outside the window,
 * left with 3R-LECTEURS-P18F-2-3: nothing here opens, tracks or closes an
 * outside player any more.
 */
export default class PlayerEvents {
    static bootstrapPlayerEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

ipcMain.handle(PLAYBACK_SET_KEEP_AWAKE, (event, active: boolean) => {
    setPlaybackKeepAwake(event.sender, active === true);
});
