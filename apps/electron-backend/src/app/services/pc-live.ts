import {
    liveEnded,
    type LiveHeard,
    type LiveSaid,
} from '@iptvnator/shared/firebase-backup';
import type { PhoneAppFilm } from '@iptvnator/shared/interfaces';
import type { BackupLivePort } from './firebase-backup/backup-live';
import { NOTHING_ELSEWHERE, type Elsewhere } from './hosted-playing-relay';

/** Never what keeps Aurora from closing: unsaid, it runs out by itself. */
const LEAVE_MS = 2_000;

/** What the PC's page says of itself, and when it changes. */
export interface PcSaid {
    readonly said: () => Omit<LiveSaid, 'pc'>;
    readonly onChange: (listener: () => void) => void;
    /** `BackupLivePort.take`. */
    readonly take: () => Promise<PhoneAppFilm | null>;
}

const NOTHING_SAID: Omit<LiveSaid, 'pc'> = {
    playing: [],
    without: [],
    stopped: [],
    losses: [],
    seen: [],
    film: null,
};

const all = <T>(
    devices: readonly LiveHeard[],
    of: (device: LiveHeard) => readonly T[]
): T[] => devices.flatMap((device) => [...of(device)]);

/**
 * Between the PC's page and his backup (the mobile app, 5.1): what the page
 * already says to the PC's own server goes to his phone by Firebase too, the
 * server off or his phone out of the house; what his phone said comes back to
 * the page the same way as the server's (`hosted-playing-relay.ts`).
 *
 * It names neither: the backup loads without the server's settings, and the
 * server gives it the page (`hosted-server.service.ts`).
 */
export function createPcLive() {
    let page: PcSaid | null = null;
    let listener: ((now: boolean) => Promise<void> | void) | null = null;
    let elsewhere = NOTHING_ELSEWHERE;
    let onHeard: () => void = () => undefined;
    let leftAt: number | null = null;
    const port: BackupLivePort = {
        said: () => {
            const said: LiveSaid = {
                pc: true,
                ...(page?.said() ?? NOTHING_SAID),
            };
            return leftAt === null ? said : liveEnded(said, leftAt);
        },
        onSaid: (next) => {
            listener = next;
            // Aurora opened again before its quit ended: it plays again.
            leftAt = null;
            return () => {
                if (listener === next) listener = null;
            };
        },
        heard: (devices) => {
            if (devices.length === 0 && elsewhere === NOTHING_ELSEWHERE) return;
            const phones = devices.filter(({ pc }) => !pc);
            elsewhere =
                devices.length === 0
                    ? NOTHING_ELSEWHERE
                    : {
                          urls: all(phones, ({ playing }) => playing),
                          lost: all(phones, ({ without }) => without),
                          stops: all(devices, ({ stopped }) => stopped),
                          seen: all(devices, ({ seen }) => seen),
                          // Taken back from a phone by the server alone.
                          film: null,
                      };
            onHeard();
        },
        take: async () => (await page?.take()) ?? null,
    };
    return {
        port,
        /** The page, once. */
        follow(next: PcSaid): void {
            page = next;
            next.onChange(() => void listener?.(false));
        },
        /** For the page, beside what its server says of his phones. */
        elsewhere: (): Elsewhere => elsewhere,
        onHeard(next: () => void): void {
            onHeard = next;
        },
        /**
         * The app closes: what it played is let go now, said before the
         * process ends. Never rejects.
         */
        async leave(): Promise<void> {
            leftAt = Date.now();
            await Promise.race([
                listener?.(true),
                new Promise((resolve) => setTimeout(resolve, LEAVE_MS)),
            ]);
        },
    };
}

export const pcLive = createPcLive();
