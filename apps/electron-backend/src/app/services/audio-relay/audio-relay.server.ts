import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Readable } from 'node:stream';
import {
    type AudioRelaySource,
    buildAudioRelayArgs,
    buildAudioRelayProbeArgs,
    normalizeRelayStart,
} from './audio-relay-args';
import {
    type AudioRelayVerdict,
    audioRelayVerdict,
    parseAudioRelayDuration,
    parseAudioRelayProbe,
} from './audio-relay-probe';

/** What the track listing found: the verdict, and the film's length. */
export interface AudioRelayInspection {
    readonly verdict: AudioRelayVerdict;
    readonly durationSeconds: number | null;
}

/** What the server needs of a spawned ffmpeg; `ChildProcess` fits it. */
export interface RelayProcess {
    readonly stdout: Readable | null;
    readonly stderr: Readable | null;
    kill(): boolean;
    once(event: 'close', listener: (code: number | null) => void): unknown;
    once(event: 'error', listener: (error: Error) => void): unknown;
}

export type SpawnRelayProcess = (
    binary: string,
    args: string[]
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
     * The address the server listens on: the loopback for the player (the
     * default), this PC's private address for a film sent to the TV (C228 d),
     * which reads it over the home network.
     */
    readonly host?: string;
}

export interface AudioRelayOpenOptions {
    /** Only this address may read the session (the TV), when set. */
    readonly allowFrom?: string | null;
}

export interface AudioRelayOpened {
    readonly token: string;
    /** `http://<host>:<port>/audio-relay/<token>`; add `?start=<s>`. */
    readonly url: string;
}

interface RelaySession {
    readonly source: AudioRelaySource;
    readonly owner: number;
    readonly allowFrom: string | null;
    process: RelayProcess | null;
}

/** `::ffff:192.168.1.167` and `192.168.1.167` are the same IPv4 reader. */
function plainAddress(address: string | undefined): string {
    return (address ?? '').replace(/^::ffff:/i, '');
}

const PATH_PREFIX = '/audio-relay/';

const defaultSpawn: SpawnRelayProcess = (binary, args) =>
    spawn(binary, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

/**
 * A loopback HTTP server that streams one ffmpeg per playback.
 *
 * The <video> element reads `…/audio-relay/<token>?start=<s>`; each request
 * starts ffmpeg at that second, and a newer request for the same token (the
 * user jumped) stops the older one first — a panel allowing one connection
 * per account would otherwise refuse the jump. The token is 144 random bits,
 * and only http(s) sources the caller validated ever reach ffmpeg.
 */
export class AudioRelayServer {
    private server: Server | null = null;
    private port: Promise<number> | null = null;
    private readonly sessions = new Map<string, RelaySession>();
    /** Track listings still running: killed at quit like the relays. */
    private readonly probes = new Set<RelayProcess>();
    private readonly spawnProcess: SpawnRelayProcess;
    private readonly maxSessions: number;

    constructor(private readonly deps: AudioRelayServerDeps) {
        this.spawnProcess = deps.spawnProcess ?? defaultSpawn;
        this.maxSessions = deps.maxSessions ?? 4;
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
    inspectDetails(source: AudioRelaySource): Promise<AudioRelayInspection> {
        const binary = this.deps.binary();
        if (!binary) {
            return Promise.resolve({
                verdict: 'unknown',
                durationSeconds: null,
            });
        }
        return new Promise((resolve) => {
            let stderr = '';
            let settled = false;
            const finish = (verdict: AudioRelayVerdict) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve({
                    verdict,
                    durationSeconds:
                        verdict === 'unknown'
                            ? null
                            : parseAudioRelayDuration(stderr),
                });
            };
            let child: RelayProcess;
            try {
                child = this.spawnProcess(
                    binary,
                    buildAudioRelayProbeArgs(source)
                );
            } catch {
                resolve({ verdict: 'unknown', durationSeconds: null });
                return;
            }
            this.probes.add(child);
            const timer = setTimeout(() => {
                child.kill();
                finish('unknown');
            }, this.deps.probeTimeoutMs ?? 8000);
            child.stderr?.on('data', (chunk: Buffer) => {
                // The track list comes first; what follows is not needed.
                if (stderr.length < 64_000) stderr += chunk.toString();
            });
            child.once('error', () => {
                this.probes.delete(child);
                finish('unknown');
            });
            child.once('close', () => {
                this.probes.delete(child);
                finish(audioRelayVerdict(parseAudioRelayProbe(stderr)));
            });
        });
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
        this.sessions.set(token, {
            source,
            owner,
            allowFrom: options.allowFrom
                ? plainAddress(options.allowFrom)
                : null,
            process: null,
        });
        return {
            token,
            url: `http://${this.host}:${port}${PATH_PREFIX}${token}`,
        };
    }

    private get host(): string {
        return this.deps.host ?? '127.0.0.1';
    }

    close(token: string): void {
        const session = this.sessions.get(token);
        if (!session) return;
        this.sessions.delete(token);
        session.process?.kill();
        session.process = null;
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
        for (const probe of [...this.probes]) probe.kill();
        this.probes.clear();
        this.server?.close();
        this.server = null;
        this.port = null;
    }

    get openSessions(): number {
        return this.sessions.size;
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
                resolve((server.address() as AddressInfo).port);
            });
            this.server = server;
        });
        return this.port;
    }

    private handle(request: IncomingMessage, response: ServerResponse): void {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        const token = url.pathname.startsWith(PATH_PREFIX)
            ? url.pathname.slice(PATH_PREFIX.length)
            : '';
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
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return;
        }
        // The stream is written as it is read: no length, no byte ranges.
        const headers = {
            'Content-Type': 'video/mp4',
            'Cache-Control': 'no-store',
            'Accept-Ranges': 'none',
        };
        if (request.method === 'HEAD') {
            response.writeHead(200, headers).end();
            return;
        }
        const binary = this.deps.binary();
        if (!binary) {
            response.writeHead(503).end();
            return;
        }

        session.process?.kill();
        const start = normalizeRelayStart(url.searchParams.get('start'));
        const child = this.spawnProcess(
            binary,
            buildAudioRelayArgs(session.source, start)
        );
        session.process = child;

        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
            stderr = (stderr + chunk.toString()).slice(-2000);
        });
        // No status before ffmpeg's first byte: a 200 that then ends empty
        // left the element waiting at 0:00 forever, without an error; a 502
        // raises one, and the player gives the film back as it was.
        const fail = () => {
            if (response.destroyed) return;
            if (!response.headersSent) response.writeHead(502);
            response.end();
        };
        child.once('error', (error) => {
            this.deps.warn?.(
                `Audio relay could not start ffmpeg: ${error.message}`
            );
            fail();
        });
        child.once('close', (code) => {
            if (session.process === child) session.process = null;
            if (code && !response.destroyed) {
                this.deps.warn?.(
                    `Audio relay ffmpeg stopped (${code}): ${stderr.trim()}`
                );
            }
            fail();
        });
        response.once('close', () => {
            // The element let go (a jump, a new film, the player closed).
            if (session.process === child) session.process = null;
            child.kill();
        });

        child.stdout?.once('data', (first: Buffer) => {
            if (response.destroyed) return;
            response.writeHead(200, headers);
            response.write(first);
            child.stdout?.pipe(response);
        });
    }
}
