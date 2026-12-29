import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import type {
    AudioRelaySubtitlesUpdate,
    AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';
import { type AudioRelaySource, normalizeRelayStart } from './audio-relay-args';
import {
    MP4_HEADERS,
    type RelayElementRunner,
    serveRelayElement,
} from './audio-relay-element';
import { type AudioRelayFilms, RelayFilmMemory } from './audio-relay-films';
import { AudioRelayHls } from './audio-relay-hls';
import type { KeptRelayRun } from './audio-relay-kept';
import { serveRelayLive } from './audio-relay-live';
import {
    type AudioRelayInspection,
    listRelaySource,
} from './audio-relay-listing';
import type { RelayReach } from './audio-relay-reach';
import {
    keepsSourceEnds,
    RELAY_SOURCE_PREFIX,
    type RelayRead,
    type RelaySources,
    type RelayWay,
} from './audio-relay-source';
import type { AudioRelayVerdict } from './audio-relay-probe';
import { AudioRelaySessionSubtitles } from './audio-relay-subtitles';
import { serveSubtitlePicture } from './audio-relay-picture-serve';
import { relaySounds } from './audio-relay-track-listing';
import { RELAY_TS_PATH, type RelayTsPlan } from './audio-relay-ts';
import { type RelayRunner, serveRelayTs } from './audio-relay-ts-serve';

export type { AudioRelayInspection } from './audio-relay-listing';

/** What the server needs of a spawned ffmpeg; `ChildProcess` fits it. */
export interface RelayProcess {
    readonly stdout: Readable | null;
    readonly stderr: Readable | null;
    /** Every pipe; the subtitles' from 3 on (`pipe:3`, `pipe:4`…). */
    readonly stdio?: readonly (Readable | Writable | null | undefined)[];
    kill(): boolean;
    once(event: 'close', listener: (code: number | null) => void): unknown;
    once(event: 'error', listener: (error: Error) => void): unknown;
}

/** `extraPipes`: readable pipes after stderr, one per subtitle track. */
export type SpawnRelayProcess = (
    binary: string,
    args: string[],
    extraPipes?: number
) => RelayProcess;

export interface AudioRelayServerDeps {
    /** The ffmpeg to run, or null when this build has none. */
    readonly binary: () => string | null;
    readonly spawnProcess?: SpawnRelayProcess;
    /** Open sessions kept at most; the oldest is closed beyond it. */
    readonly maxSessions?: number;
    /** How long the track listing may take before the relay is tried. */
    readonly probeTimeoutMs?: number;
    readonly warn?: (message: string) => void;
    /**
     * Every sound track in the MP4 stream (C288), for the PC's player; the
     * TV's server leaves it off and keeps the first track only.
     */
    readonly everyAudioTrack?: boolean;
    /**
     * The film's subtitles written out too (C291 b; the picture ones, idea
     * 17), for the PC's player (`readSubtitles`); the TV's server leaves it
     * off.
     */
    readonly filmSubtitles?: boolean;
    /**
     * The address the server listens on: the loopback for the player (the
     * default), this PC's private address for a film sent to the TV (C228 d),
     * which reads it over the home network.
     */
    readonly host?: string;
    /**
     * 3R-SAUT-BLOQUE-RELAIS-F4: whether the source's server lets a connection
     * in (`reachSource`), asked alongside each ffmpeg of the player. `never`
     * answers the element's request 502 at once — ffmpeg would see a refusal
     * only after 5.5 s under Windows. Left off, nothing changes (the TV's).
     */
    readonly reach?: (url: string) => Promise<RelayReach>;
    /**
     * 5-LECTEUR-GESTES-F5: what ffmpeg converted stays a while, and a jump
     * inside it restarts nothing (`audio-relay-kept.ts`), for the player.
     * Left off, each request starts ffmpeg (the TV's).
     */
    readonly keepConverted?: boolean;
    /**
     * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: a film cut on an account ends
     * its stream, for the player, which asks for the place before it reads
     * on. Left off, ffmpeg connects again by itself (the TV's: nobody there
     * would start its film again).
     */
    readonly endsWhenCut?: boolean;
    /**
     * 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3: ffmpeg reads the film through this
     * server, which keeps its two ends (`audio-relay-source.ts`): no start
     * asks the provider for them again. Left off, straight to it (the TV's).
     */
    readonly sources?: RelaySources;
    /**
     * 5-REPRISE-RELAYEE-PISTES-RELUES-F4: a film's listing and its two ends
     * outlive it on the disk, for its next resume ({@link
     * AudioRelayServer.recall}). Needs `sources`; left off, nothing is written.
     */
    readonly films?: AudioRelayFilms;
}

export interface AudioRelayOpenOptions {
    /** Only this address may read the session (the TV), when set. */
    readonly allowFrom?: string | null;
    /**
     * Its length and announced size: the film is also served as MPEG-TS
     * with byte ranges at `…/<token>/film.ts`, for a DLNA TV.
     */
    readonly transportStream?: RelayTsPlan | null;
    /**
     * Its length, in seconds: the whole film is also served as an HLS VOD
     * list at `…/<token>/hls/index.m3u8`, for a Cast TV (C275 b).
     */
    readonly hlsDurationSeconds?: number | null;
    /**
     * Its subtitle tracks, as the listing at opening read them; null
     * when it could not (the first request lists them, once).
     */
    readonly subtitleTracks?: readonly AudioRelaySubtitleTrack[] | null;
    /** That listing read no subtitle to show, but others. */
    readonly pictureSubtitlesOnly?: true;
    /** A channel, not a film: `serveRelayLive` answers its address. */
    readonly live?: true;
}

export interface AudioRelayOpened {
    readonly token: string;
    /** `http://<host>:<port>/audio-relay/<token>`; add `?start=<s>`. */
    readonly url: string;
    /** The film's HLS list, when it was opened with its length. */
    readonly hlsUrl?: string;
}

interface RelaySession {
    readonly source: AudioRelaySource;
    readonly owner: number;
    readonly allowFrom: string | null;
    readonly transportStream: RelayTsPlan | null;
    readonly hlsDuration: number | null;
    readonly live: boolean;
    /** Null without `filmSubtitles`: then nothing changes. */
    readonly subtitles: AudioRelaySessionSubtitles | null;
    process: RelayProcess | null;
    /** Once its last ffmpeg is over (`processOver`). */
    over: Promise<void>;
    /** Null without `keepConverted`. */
    kept: KeptRelayRun | null;
}

/** One ffmpeg per film: a provider may allow one connection. */
function endRun(session: RelaySession): void {
    session.process?.kill();
    session.process = null;
    session.kept?.stop();
    session.kept = null;
}

/** What follows `…/<token>/` for the film's HLS list and segments. */
export const RELAY_HLS_DIR = 'hls/';

/** A length an HLS list can be made of: finite and over 0. */
function hlsLength(seconds: number | null | undefined): number | null {
    return typeof seconds === 'number' &&
        Number.isFinite(seconds) &&
        seconds > 0
        ? seconds
        : null;
}

/** `::ffff:192.168.1.167` and `192.168.1.167` are the same IPv4 reader. */
function plainAddress(address: string | undefined): string {
    return (address ?? '').replace(/^::ffff:/i, '');
}

const PATH_PREFIX = '/audio-relay/';

const defaultSpawn: SpawnRelayProcess = (binary, args, extraPipes = 0) =>
    spawn(binary, args, {
        windowsHide: true,
        // One more pipe per subtitle track: `pipe:3`, `pipe:4`…
        stdio: ['ignore', 'pipe', 'pipe', ...Array(extraPipes).fill('pipe')],
    });

/**
 * A loopback HTTP server that streams one ffmpeg per playback.
 *
 * The <video> element reads `…/audio-relay/<token>?start=<s>`; each request
 * starts ffmpeg at that second, and a newer request for the same token (the
 * user jumped) stops the older one first — a panel allowing one connection
 * per account would otherwise refuse the jump. With `keepConverted`, a jump
 * inside what is converted is served by the ffmpeg already running, asking
 * the panel for nothing; `&near=1` starts another on the keyframe before the
 * second asked (`serveRelayElement`). The token is 144 random bits,
 * and only http(s) sources the caller validated ever reach ffmpeg.
 */
export class AudioRelayServer {
    private server: Server | null = null;
    private port: Promise<number> | null = null;
    /** The same port, once it listens. */
    private listening: number | null = null;
    private readonly sessions = new Map<string, RelaySession>();
    /** Track listings still running: killed at quit like the relays. */
    private readonly probes = new Set<RelayProcess>();
    private readonly spawnProcess: SpawnRelayProcess;
    private readonly maxSessions: number;
    /** The DLNA TV's MPEG-TS and the Cast TV's HLS list run ffmpeg so. */
    private readonly runner: RelayRunner;
    /** The player's ffmpeg (`serveRelayElement`). */
    private readonly element: RelayElementRunner;
    private readonly hls: AudioRelayHls;
    private readonly memory: RelayFilmMemory;

    constructor(private readonly deps: AudioRelayServerDeps) {
        this.memory = new RelayFilmMemory(deps.films, deps.sources);
        this.spawnProcess = deps.spawnProcess ?? defaultSpawn;
        this.maxSessions = deps.maxSessions ?? 4;
        this.runner = {
            binary: deps.binary,
            spawnProcess: this.spawnProcess,
            warn: deps.warn,
        };
        this.element = {
            ...this.runner,
            reach: deps.reach,
            keepConverted: deps.keepConverted,
            endsWhenCut: deps.endsWhenCut,
            through: (source, lost) => this.way(source, lost),
        };
        this.hls = new AudioRelayHls(this.runner);
    }

    /**
     * Lists the source's tracks: is there a sound to give, and a picture the
     * MP4 can carry? `unknown` when they could not be read in time.
     */
    inspect(source: AudioRelaySource): Promise<AudioRelayVerdict> {
        return this.inspectDetails(source).then(
            (inspection) => inspection.verdict
        );
    }

    /** The same listing, with the film's length when ffmpeg read one. */
    async inspectDetails(
        source: AudioRelaySource
    ): Promise<AudioRelayInspection> {
        // It reads the film's head, which the film's start then finds kept.
        if (this.deps.sources && this.deps.binary())
            await this.listen().catch(() => undefined);
        const way = this.way(source);
        try {
            return await this.list(way ?? { source });
        } finally {
            way?.close();
        }
    }

    /**
     * The listing of a film relayed before, its two ends back in memory: its
     * resume asks the provider for its place alone. Null: to be listed.
     */
    async recall(
        source: AudioRelaySource
    ): Promise<AudioRelayInspection | null> {
        if (!this.deps.binary() || !keepsSourceEnds(source.url)) return null;
        return this.memory.recall(source.url);
    }

    /** A film just opened: its listing and its ends go to the disk. */
    remember(token: string, inspection: AudioRelayInspection): void {
        const url = this.sessions.get(token)?.source.url;
        if (url && inspection.verdict === 'relay')
            this.memory.remember(token, url, inspection);
    }

    /** One ffmpeg's way to the film through here; null: straight to it. */
    private way(source: AudioRelaySource, lost?: () => void): RelayWay | null {
        const { sources } = this.deps;
        if (!sources || !this.listening || !keepsSourceEnds(source.url))
            return null;
        const { path, ...road } = sources.road(source.url, lost);
        const url = `http://${this.host}:${this.listening}${path}`;
        return { ...road, source: { ...source, url } };
    }

    private list(read: RelayRead): Promise<AudioRelayInspection> {
        return listRelaySource(
            {
                binary: this.deps.binary,
                spawnProcess: this.spawnProcess,
                running: this.probes,
                filmSubtitles: this.deps.filmSubtitles === true,
                timeoutMs: this.deps.probeTimeoutMs ?? 8000,
            },
            read
        );
    }

    /** Null when no ffmpeg is bundled: the caller keeps the stream as is. */
    async open(
        source: AudioRelaySource,
        owner: number,
        options: AudioRelayOpenOptions = {}
    ): Promise<AudioRelayOpened | null> {
        if (!this.deps.binary()) return null;
        const port = await this.listen();
        while (this.sessions.size >= this.maxSessions) {
            const oldest = this.sessions.keys().next().value;
            if (oldest === undefined) break;
            this.close(oldest);
        }
        const token = randomBytes(18).toString('base64url');
        const hlsDuration = hlsLength(options.hlsDurationSeconds);
        this.sessions.set(token, {
            source,
            owner,
            allowFrom: options.allowFrom
                ? plainAddress(options.allowFrom)
                : null,
            transportStream: options.transportStream ?? null,
            hlsDuration,
            live: options.live === true,
            subtitles:
                this.deps.filmSubtitles === true
                    ? new AudioRelaySessionSubtitles(
                          options.subtitleTracks,
                          options.pictureSubtitlesOnly
                      )
                    : null,
            process: null,
            over: Promise.resolve(),
            kept: null,
        });
        const url = `http://${this.host}:${port}${PATH_PREFIX}${token}`;
        return {
            token,
            url,
            ...(hlsDuration
                ? { hlsUrl: `${url}/${RELAY_HLS_DIR}index.m3u8` }
                : {}),
        };
    }

    private get host(): string {
        return this.deps.host ?? '127.0.0.1';
    }

    /**
     * With `owner`, only a session it opened (the phone's, C329 a). Closed at
     * once; answered when its ffmpeg is over, the account's place free again.
     */
    async close(token: string, owner?: number): Promise<void> {
        const session = this.sessions.get(token);
        if (!session || (owner ?? session.owner) !== session.owner) return;
        this.sessions.delete(token);
        endRun(session);
        this.memory.close(token);
        this.deps.sources?.forget(session.source.url);
        this.hls.close(token);
        await session.over;
    }

    /** Listed, then not relayed: nothing of the film stays kept. */
    forget(source: AudioRelaySource): void {
        this.deps.sources?.forget(source.url);
        this.memory.forget(source.url);
    }

    /** Every session a closed page left behind. */
    closeOwner(owner: number): void {
        for (const [token, session] of [...this.sessions]) {
            if (session.owner === owner) this.close(token);
        }
    }

    /** At quit: on Windows a child outlives its parent unless it is killed. */
    shutdown(): void {
        for (const token of [...this.sessions.keys()]) this.close(token);
        this.hls.shutdown();
        for (const probe of [...this.probes]) probe.kill();
        this.probes.clear();
        this.deps.sources?.clear();
        this.server?.close();
        this.server = null;
        this.port = null;
        this.listening = null;
    }

    get openSessions(): number {
        return this.sessions.size;
    }

    /**
     * C291 b: the film's subtitle lines read since `after` (the `next` it
     * gave, 0 the first time); null for a token that is not `owner`'s.
     */
    readSubtitles(
        token: string,
        owner: number,
        after: number
    ): AudioRelaySubtitlesUpdate | null {
        const session = this.sessions.get(token);
        if (session?.owner !== owner) return null;
        return session.subtitles?.store.read(after) ?? null;
    }

    private listen(): Promise<number> {
        this.port ??= new Promise<number>((resolve, reject) => {
            const server = createServer((request, response) =>
                this.handle(request, response)
            );
            server.once('error', (error) => {
                this.server = null;
                this.port = null;
                reject(error);
            });
            server.listen(0, this.host, () => {
                this.listening = (server.address() as AddressInfo).port;
                resolve(this.listening);
            });
            this.server = server;
        });
        return this.port;
    }

    private handle(request: IncomingMessage, response: ServerResponse): void {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        const { sources } = this.deps;
        if (sources && url.pathname.startsWith(RELAY_SOURCE_PREFIX)) {
            const path = url.pathname.slice(RELAY_SOURCE_PREFIX.length);
            sources.handle(path, request, response);
            return;
        }
        const rest = url.pathname.startsWith(PATH_PREFIX)
            ? url.pathname.slice(PATH_PREFIX.length)
            : '';
        // `<token>`, or `<token>/<file>`: the DLNA TV's `film.ts`.
        const slash = rest.indexOf('/');
        const token = slash < 0 ? rest : rest.slice(0, slash);
        const file = slash < 0 ? '' : rest.slice(slash + 1);
        const session = token ? this.sessions.get(token) : undefined;
        if (
            !session ||
            (session.allowFrom !== null &&
                plainAddress(request.socket.remoteAddress) !==
                    session.allowFrom)
        ) {
            // Another machine of the network: as if there were no such film.
            response.writeHead(404).end();
            return;
        }
        if (file.startsWith(RELAY_HLS_DIR) && session.hlsDuration) {
            endRun(session);
            this.hls.handle(
                token,
                file.slice(RELAY_HLS_DIR.length),
                session.source,
                session.hlsDuration,
                request,
                response
            );
            return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return;
        }
        if (session.live) {
            serveRelayLive(this.runner, session, request, response);
            return;
        }
        if (file === RELAY_TS_PATH && session.transportStream) {
            const plan = session.transportStream;
            serveRelayTs(this.runner, session, plan, request, response);
            return;
        }
        if (file) {
            // Idea 17: beside the film being played, which goes on.
            serveSubtitlePicture(session.subtitles, file, request, response);
            return;
        }
        const start = normalizeRelayStart(url.searchParams.get('start'));
        // C416 A: the phone asks for one sound track (`?audio=1`).
        const sounds = relaySounds(url.searchParams, this.deps.everyAudioTrack);
        if (request.method === 'HEAD') {
            // A burst of jumps says where it is (`AudioRelayStream.jump`): past
            // what is kept, ffmpeg lets go of the provider at once; kept, the
            // burst hears it (204), from the PC's page too, of another origin.
            const asked = url.searchParams.has('start');
            const kept = asked && session.kept?.holds(start, sounds);
            if (asked && kept === false) endRun(session);
            const headers = {
                ...MP4_HEADERS,
                'Access-Control-Allow-Origin': '*',
            };
            response.writeHead(kept ? 204 : 200, headers).end();
            return;
        }
        const binary = this.deps.binary();
        if (!binary) {
            response.writeHead(503).end();
            return;
        }

        // The TV fell back from the HLS list: its ffmpeg stops first.
        this.hls.close(token);
        if (session.kept?.answerJump(start, sounds, response)) return;
        endRun(session);
        const run = () =>
            serveRelayElement(
                this.element,
                session,
                start,
                sounds,
                binary,
                response,
                url.searchParams.get('near') === '1'
            );
        if (session.subtitles?.tracks !== null) {
            run();
            return;
        }
        // The listing at opening could not read the film: once, now.
        session.subtitles.whenListed(
            () => this.inspectDetails(session.source),
            response,
            () => this.sessions.get(token) === session,
            run
        );
    }
}
