import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
    AURORA_PLAYING_MAX_STOPPED,
    HOSTED_SERVER_PC_STOPS,
    parseAuroraElsewhereStops,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type HostedServerParentMessage,
} from '@iptvnator/shared/interfaces';
import { downloadsCut, noteStops } from './streams-let-go';

interface PcStopsWorker {
    postMessage(message: HostedServerParentMessage): void;
}

/**
 * C407 D, the other way (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): Hugo
 * closes a film on the PC, starts one on his phone within the provider's
 * ~5 min — the phone's « Compte plein » took the PC's kept place for another
 * device's. The PC page's own stops (`{ url, at }`, this machine's clock),
 * for its server to tell its phone: in this process's memory only, the whole
 * list each time. The server takes them once ready, then at each change.
 *
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B, Hugo,
 * 16 Dec 2026 at 16:38: « 5 oui »): with them, what the PC's players read
 * now — the phone's sheet then says « ton PC » rather than « un autre
 * appareil ». Left out of the message when they read nothing.
 */
export function createHostedPcStops() {
    let stops: AuroraElsewhereStop[] = [];
    let playing: string[] = [];
    let worker: PcStopsWorker | undefined;
    const message = (): HostedServerParentMessage =>
        playing.length
            ? { pcStops: stops, pcPlaying: playing }
            : { pcStops: stops };
    return {
        /** From the PC page: its stops now, oldest first, and what it reads. */
        set(value: unknown, reading?: unknown): void {
            stops = parseAuroraElsewhereStops(value);
            noteStops('pc', stops);
            playing = parseAuroraPlayingUrls(reading).slice(
                0,
                AURORA_PLAYING_MAX_STOPPED
            );
            worker?.postMessage(message());
        },
        /** The server is ready: it takes them at once. */
        attach(process: PcStopsWorker): void {
            worker = process;
            if (stops.length || playing.length) process.postMessage(message());
        },
        /** The server exited: the next one takes them when ready. */
        detach(process: PcStopsWorker): void {
            if (worker === process) worker = undefined;
        },
    };
}

export const hostedPcStops = createHostedPcStops();

/**
 * Only the PC's main page gives its stops (`checkSender`). It hears back the
 * downloads the provider cut (3R-PLACE-PERDUE-ARRETS-D-AVANT-F1).
 */
export function registerHostedPcStops(
    checkSender: (event: IpcMainInvokeEvent) => void
): void {
    ipcMain.handle(
        HOSTED_SERVER_PC_STOPS,
        (event, value: unknown, reading: unknown) => {
            checkSender(event);
            hostedPcStops.set(value, reading);
            return downloadsCut();
        }
    );
}
