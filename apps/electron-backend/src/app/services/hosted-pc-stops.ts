import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
    AURORA_PLAYING_MAX_STOPPED,
    HOSTED_SERVER_PC_STOPS,
    parseAuroraElsewhereStops,
    parseAuroraOthersSeen,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
    type HostedServerParentMessage,
} from '@iptvnator/shared/interfaces';
import { downloadsCut, downloadsEnded, noteReading } from './streams-let-go';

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
 *
 * 3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1: and the places it knows lost, its
 * phone's stops from before hiding whoever took them; left out without any.
 *
 * DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT (24 Dec 2026): with the page's
 * stops, the downloads that ended: a film started on the phone just after one
 * said « un autre appareil ». The page says its list again at each end.
 *
 * DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): and who the page saw on an
 * account this evening, or the phone's next start could cut them.
 */
export function createHostedPcStops() {
    let stops: AuroraElsewhereStop[] = [];
    let playing: string[] = [];
    let lost: AuroraElsewhereStop[] = [];
    let seen: AuroraOthersSeen[] = [];
    let worker: PcStopsWorker | undefined;
    let changed: () => void = () => undefined;
    const message = () =>
        ({
            pcStops: [...stops, ...downloadsEnded()]
                .sort((a, b) => a.at - b.at)
                .slice(-AURORA_PLAYING_MAX_STOPPED),
            ...(playing.length ? { pcPlaying: playing } : {}),
            ...(lost.length ? { pcLost: lost } : {}),
            ...(seen.length ? { pcSeen: seen } : {}),
        }) satisfies HostedServerParentMessage;
    return {
        /**
         * From the PC page: its stops now, oldest first, what it reads and
         * lost; `players`, its players alone, said while a download runs too;
         * `saw`, whom it saw on an account this evening.
         */
        set(
            value: unknown,
            reading?: unknown,
            losses?: unknown,
            players?: unknown,
            saw?: unknown
        ): void {
            stops = parseAuroraElsewhereStops(value);
            lost = parseAuroraElsewhereStops(losses);
            seen = parseAuroraOthersSeen(saw);
            playing = parseAuroraPlayingUrls(reading).slice(
                0,
                AURORA_PLAYING_MAX_STOPPED
            );
            noteReading(
                'pc',
                players === undefined
                    ? playing
                    : parseAuroraPlayingUrls(players)
            );
            worker?.postMessage(message());
            changed();
        },
        /** The same for his other devices, by his backup (`pc-live.ts`). */
        now: message,
        onChange(listener: () => void): void {
            changed = listener;
        },
        /** The server is ready: it takes them at once. */
        attach(process: PcStopsWorker): void {
            worker = process;
            const now = message();
            if (
                now.pcStops.length ||
                playing.length ||
                lost.length ||
                seen.length
            )
                process.postMessage(now);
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
        (
            event,
            value: unknown,
            reading: unknown,
            losses: unknown,
            players: unknown,
            saw: unknown
        ) => {
            checkSender(event);
            hostedPcStops.set(value, reading, losses, players, saw);
            return downloadsCut();
        }
    );
}
