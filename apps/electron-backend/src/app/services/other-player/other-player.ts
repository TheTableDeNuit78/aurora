import type {
    OtherPlayer,
    OtherPlayerPlace,
    OtherPlayerReads,
    OtherPlayerRequest,
} from '@iptvnator/shared/interfaces';
import { type ChildProcess, spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { followVlc, openVlcDoor, vlcDoorArgs } from './vlc-place';
import { type AppPathOf, openAppPaths } from './windows-app-paths';

interface KnownPlayer extends OtherPlayer {
    /** Its names under Windows' « App Paths », the best one first. */
    readonly programs: readonly string[];
    /** What starts it on an address, from a second on, under a title. */
    args(url: string, startSeconds: number, title: string): string[];
}

/**
 * The players whose way of starting at a given second is sure. Another one is
 * not offered: it would start his film from its beginning without a word.
 */
const KNOWN_PLAYERS: readonly KnownPlayer[] = [
    {
        id: 'vlc',
        name: 'VLC',
        programs: ['vlc.exe'],
        args: (url, start, title) => [
            url,
            ...(start ? [`:start-time=${start}`] : []),
            ...(title ? [`:meta-title=${title}`] : []),
        ],
    },
    {
        id: 'mpv',
        name: 'mpv',
        programs: ['mpv.exe'],
        args: (url, start, title) => [
            ...(start ? [`--start=${start}`] : []),
            ...(title ? [`--force-media-title=${title}`] : []),
            '--',
            url,
        ],
    },
    {
        id: 'potplayer',
        name: 'PotPlayer',
        programs: ['PotPlayerMini64.exe', 'PotPlayerMini.exe'],
        args: (url, start) => [url, ...(start ? [`/seek=${start}`] : [])],
    },
];

interface InstalledPlayer extends KnownPlayer {
    readonly path: string;
}

/** Read again each time: a player installed meanwhile shows at once. */
export async function installedPlayers(): Promise<InstalledPlayer[]> {
    if (process.platform !== 'win32') return [];
    const pathOf = await openAppPaths();
    const found = await Promise.all(
        KNOWN_PLAYERS.map((player) => locate(player, pathOf))
    );
    return found.filter((player) => player !== null);
}

async function locate(
    player: KnownPlayer,
    pathOf: AppPathOf
): Promise<InstalledPlayer | null> {
    for (const program of player.programs) {
        const path = pathOf(program);
        if (!path) continue;
        // A player removed by hand leaves its name behind.
        const there = await access(path).then(
            () => true,
            () => false
        );
        if (there) return { ...player, path };
    }
    return null;
}

/** The windows opened from here and still there, each on its film. */
const windows = new Map<ChildProcess, { url: string; reads: boolean }>();

function whatIsRead(left?: string): OtherPlayerReads {
    const urls = (read: boolean) =>
        [...windows.values()]
            .filter(({ reads }) => reads === read)
            .map(({ url }) => url);
    return { playing: urls(true), resting: urls(false), left };
}

/**
 * Opens an address in one of the players found. The page names the player,
 * never its path, and only a web address goes: no file, no option.
 *
 * @param say where the film is over there, for the page to write. VLC alone
 * tells it; the others open as they always did.
 * @param tell what is read over there, at each change. The others say nothing
 * of a pause: they read until they are closed.
 * @returns whether the player started.
 */
export async function openInOtherPlayer(
    request: OtherPlayerRequest,
    say: (place: OtherPlayerPlace) => void,
    tell: (reads: OtherPlayerReads) => void
): Promise<boolean> {
    const { film, url } = request;
    if (!isWebAddress(url)) return false;
    const player = (await installedPlayers()).find(
        ({ id }) => id === request.playerId
    );
    if (!player) return false;
    const start = Math.floor(Number(request.startTime));
    const door = film && player.id === 'vlc' ? await openVlcDoor() : null;
    const args = [
        ...(door ? vlcDoorArgs(door) : []),
        ...player.args(
            url,
            start > 0 && Number.isFinite(start) ? start : 0,
            String(request.title ?? '').trim()
        ),
    ];
    return new Promise((resolve) => {
        const child = spawn(player.path, args, {
            detached: true,
            stdio: 'ignore',
        });
        child.once('error', () => resolve(false));
        child.once('spawn', () => {
            // It goes on when Aurora is closed.
            child.unref();
            const reads = (now: boolean, ended = false) => {
                windows.set(child, { url, reads: now });
                tell(whatIsRead(ended ? url : undefined));
            };
            reads(true);
            if (film && door) {
                const since = Date.now();
                followVlc(
                    door,
                    child,
                    (place, goesOn) =>
                        say({ film, ...place, since, at: Date.now(), goesOn }),
                    reads
                );
            }
            child.once('exit', () => {
                const read = windows.get(child)?.reads;
                windows.delete(child);
                tell(whatIsRead(read ? url : undefined));
            });
            resolve(true);
        });
    });
}

function isWebAddress(url: unknown): url is string {
    return (
        typeof url === 'string' &&
        /^https?:\/\/[^\s"]+$/i.test(url) &&
        URL.canParse(url)
    );
}
