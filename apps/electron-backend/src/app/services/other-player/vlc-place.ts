import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';

/** How often VLC is asked where it is. */
const READ_EVERY_MS = 2000;
/** What the film moves between two places said while it goes on. */
const SAY_EVERY_SECONDS = 30;
/**
 * In pause for this long, its place is given back to his downloads: as a film
 * of our own player (`LONG_PAUSE_MS`, IDEE-160), or VLC left there for the
 * night would keep them waiting until the morning.
 */
export const VLC_LONG_PAUSE_MS = 3 * 60_000;

/** Stopped this near its end, a film was watched to it. */
const END_WITHIN_SECONDS = 30;

/** VLC's own web page, for this PC alone, with a password of the moment. */
export interface VlcDoor {
    readonly port: number;
    readonly password: string;
}

export interface VlcPlace {
    readonly seconds: number;
    /** The file's own length; 0: VLC does not know it. */
    readonly fileSeconds: number;
}

/** `null` when no port is free: the film then opens as it did before. */
export function openVlcDoor(): Promise<VlcDoor | null> {
    return new Promise((resolve) => {
        const server = createServer();
        server.once('error', () => resolve(null));
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as { port: number };
            const password = randomBytes(16).toString('hex');
            server.close(() => resolve({ port, password }));
        });
    });
}

/**
 * Only 127.0.0.1 is listened to: nothing on his network reaches it, and
 * Windows' firewall asks nothing. A window of its own: one already open would
 * take the film and leave this one without a place to say.
 */
export function vlcDoorArgs({ port, password }: VlcDoor): string[] {
    return [
        '--no-one-instance',
        '--extraintf=http',
        '--http-host=127.0.0.1',
        `--http-port=${port}`,
        `--http-password=${password}`,
    ];
}

/**
 * Says where the film is in VLC: once it plays, then as it goes on, and a last
 * time when it is over, closed or left for another file. Said on the way too:
 * Aurora closed before VLC loses half a minute at most.
 *
 * @param say `goesOn`: still there, and already said once.
 * @param reads whether VLC still reads it, at each change: it does from its
 * opening on, until a long pause or its end (`ended`). One that does not
 * answer changes nothing.
 */
export function followVlc(
    door: VlcDoor,
    vlc: ChildProcess,
    say: (place: VlcPlace, goesOn: boolean) => void,
    reads: (now: boolean, ended?: boolean) => void
): void {
    // His film is the first item VLC plays; any other is not his film.
    let film: number | null = null;
    let last: VlcPlace | null = null;
    let said: VlcPlace | null = null;
    let open = true;
    let playedAt = Date.now();
    let reading = true;

    const over = () => {
        if (last) say(last, false);
        last = said = null;
    };
    const timer = setInterval(async () => {
        const now = await askVlc(door);
        // Not there yet, or busy: the next time.
        if (!open || !now) return;
        if (now.item !== null) film ??= now.item;
        const itsFilm = now.item === film;
        if (itsFilm && now.plays) playedAt = Date.now();
        const still = itsFilm && Date.now() - playedAt < VLC_LONG_PAUSE_MS;
        if (still !== reading) reads((reading = still), isAtItsEnd(last));
        if (!itsFilm) return over();
        if (now.seconds <= 0) return;
        last = { seconds: now.seconds, fileSeconds: now.fileSeconds };
        if (said && Math.abs(last.seconds - said.seconds) < SAY_EVERY_SECONDS)
            return;
        say(last, said !== null);
        said = last;
    }, READ_EVERY_MS);
    vlc.once('exit', () => {
        open = false;
        clearInterval(timer);
        over();
    });
}

function isAtItsEnd(place: VlcPlace | null): boolean {
    return (
        !!place?.fileSeconds &&
        place.fileSeconds - place.seconds < END_WITHIN_SECONDS
    );
}

/** `item`: what is on, in VLC's own numbers; null: nothing is. */
async function askVlc({
    port,
    password,
}: VlcDoor): Promise<
    (VlcPlace & { item: number | null; plays: boolean }) | null
> {
    try {
        const answer = await fetch(
            `http://127.0.0.1:${port}/requests/status.json`,
            {
                headers: {
                    Authorization: `Basic ${Buffer.from(`:${password}`).toString('base64')}`,
                },
                signal: AbortSignal.timeout(READ_EVERY_MS - 500),
            }
        );
        if (!answer.ok) return null;
        const { state, currentplid, time, length } =
            (await answer.json()) as Record<string, unknown>;
        return {
            item: state === 'stopped' ? null : Number(currentplid) || 0,
            plays: state === 'playing',
            seconds: Number(time) || 0,
            fileSeconds: Math.max(Number(length) || 0, 0),
        };
    } catch {
        return null;
    }
}
