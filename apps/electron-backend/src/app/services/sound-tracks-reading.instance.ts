import { HEARD_FRENCH_CHANGED_EVENT } from '@iptvnator/shared/interfaces';
import { ipcMain } from 'electron';
import App from '../app';
import type { SoundTracksAccount } from '../database/operations/sound-tracks.operations';
import { hasDownloadsUnderWay } from '../events/database/download-runtime';
import { resolveBundledFfmpeg } from './audio-relay/audio-relay-binary';
import { databaseWorkerClient } from './database-worker-client';
import { askAWorkerOfItsOwn } from './database-worker-of-its-own';
import { readSheet } from './french-audio-listening.instance';
import { getFrenchContentOnlySetting } from './french-content-only-setting';
import { followGames, gameSeen } from './game/game-mode';
import { readSoundTracks, remoteSoundTracksFile } from './sound-tracks-file';
import { SoundTracksReading } from './sound-tracks-reading.service';

/** The app's reading of the sound tracks: its worker, network and window. */
let reading: SoundTracksReading | null = null;

function soundTracksReading(): SoundTracksReading {
    if (reading) return reading;
    const ffmpeg = resolveBundledFfmpeg();
    reading = new SoundTracksReading({
        // Asked while nothing plays, so while he looks for a film: every
        // verdict is weighed, out of the way of his clicks.
        toRead: (limit, except) =>
            askAWorkerOfItsOwn<SoundTracksAccount[]>(
                'DB_SOUND_TRACKS_TO_READ',
                { limit, except }
            ),
        readSheet,
        tracksOf: (url, userAgent, signal) =>
            readSoundTracks(
                remoteSoundTracksFile(url, userAgent, ffmpeg ?? ''),
                signal
            ),
        note: (heard) =>
            databaseWorkerClient.request<boolean>('DB_NOTE_SOUND_TRACKS', {
                heard,
            }),
        mayRead: () =>
            ffmpeg !== null &&
            getFrenchContentOnlySetting() &&
            !hasDownloadsUnderWay() &&
            !gameSeen(),
        notifyChanged: () => {
            const window = App.mainWindow;
            if (window && !window.isDestroyed())
                window.webContents.send(HEARD_FRENCH_CHANGED_EVENT);
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    return reading;
}

/** The page says when: once nothing plays, and until something does. */
export function registerSoundTracksReading(): void {
    ipcMain.handle('SOUND_TRACKS_READ', () => soundTracksReading().run());
    ipcMain.handle('SOUND_TRACKS_STOP', () => stopSoundTracksReading());
    // Idea 148: a game starts, the file being read is let go.
    followGames((gameRuns) => {
        if (gameRuns) stopSoundTracksReading();
    });
}

export function stopSoundTracksReading(): void {
    reading?.stop();
}
