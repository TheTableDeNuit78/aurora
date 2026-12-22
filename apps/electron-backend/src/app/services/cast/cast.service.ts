import { networkInterfaces } from 'node:os';
import type {
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastQueueItem,
    CastStartPayload,
    CastStartResult,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import type { AudioRelayServer } from '../audio-relay/audio-relay.server';
import type { CastChannel } from './cast-channel';
import type { CastDevice } from './cast-discovery';
import { type CastItem, CastSession, type CastStream } from './cast-session';

/**
 * The TV seen from the main process (C228 d): one session at a time, fed by
 * a relay that listens on this PC's address on the TV's network and lets
 * only that TV read it.
 *
 * Positions (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la série
 * ou le film, ça doit bien enregistrer la dernière position ») go to the
 * page while it plays, as MPV's and VLC's do, so the resume points, the
 * « seen » marks and the phone's mirror follow; the last one is also written
 * straight into the database, so it is kept even when the window is gone.
 */

export interface CastServiceDeps {
    readonly discover: () => Promise<CastDevice[]>;
    readonly openChannel: (host: string, port: number) => Promise<CastChannel>;
    /** A relay listening on that address of this PC. */
    readonly relayFor: (address: string) => AudioRelayServer;
    /** This PC's address on the TV's network, null when none is. */
    readonly localAddressFor: (tvHost: string) => string | null;
    /** The stream's address when the main process may fetch it, else null. */
    readonly validateUrl: (raw: string) => Promise<string | null>;
    /** Sends to the page; false when there is no page to receive it. */
    readonly sendToPage: (channel: string, payload: unknown) => boolean;
    readonly saveDirect: (
        playlistId: string,
        data: PlaybackPositionData
    ) => Promise<void>;
    /** A resume point was written: the phone's mirror follows. */
    readonly positionSaved?: () => void;
    /** What the TV does changed: the phone's bar follows (C249 b). */
    readonly statusChanged?: (status: CastPlaybackStatus) => void;
    readonly pollMs?: number;
    readonly positionEveryMs?: number;
}

export const CAST_POSITION_CHANNEL = 'playback-position-update';
export const CAST_STATUS_CHANNEL = 'CAST_STATUS_UPDATE';

/** Aurora closing waits this long, at most, for the TV's last second. */
export const CAST_QUIT_WAIT_MS = 3000;

interface QueuedItem extends CastItem {
    readonly key: number;
}

/** `192.168.1.20` with mask `255.255.255.0` holds `192.168.1.167`. */
function sameSubnet(a: string, b: string, mask: string): boolean {
    const parts = (ip: string) => ip.split('.').map(Number);
    const [x, y, m] = [parts(a), parts(b), parts(mask)];
    if (x.length !== 4 || y.length !== 4 || m.length !== 4) return false;
    return x.every((value, i) => (value & m[i]) === (y[i] & m[i]));
}

/**
 * The PC's IPv4 address on the TV's subnet; the loopback for a TV on this
 * PC (the essays' fake one); null when no interface reaches it.
 */
export function localAddressForTv(
    tvHost: string,
    interfaces = networkInterfaces()
): string | null {
    if (tvHost.startsWith('127.')) return '127.0.0.1';
    for (const entries of Object.values(interfaces)) {
        for (const entry of entries ?? []) {
            if (entry.family !== 'IPv4' || entry.internal) continue;
            if (sameSubnet(entry.address, tvHost, entry.netmask)) {
                return entry.address;
            }
        }
    }
    return null;
}

export class CastService {
    private readonly devices = new Map<string, CastDevice>();
    private session: CastSession | null = null;
    private lastStatus: CastPlaybackStatus | null = null;
    private sessionCount = 0;
    private readonly savesInFlight = new Set<Promise<void>>();

    constructor(private readonly deps: CastServiceDeps) {}

    get status(): CastPlaybackStatus | null {
        return this.lastStatus;
    }

    get active(): boolean {
        const state = this.lastStatus?.state;
        return this.session !== null && state !== 'stopped' && state !== 'error';
    }

    async discover(): Promise<CastDeviceInfo[]> {
        const found = await this.deps.discover();
        for (const device of found) this.devices.set(device.id, device);
        return found.map(({ id, name, model }) => ({ id, name, model }));
    }

    async start(payload: CastStartPayload): Promise<CastStartResult> {
        const queue = Array.isArray(payload?.queue) ? payload.queue : [];
        if (queue.length === 0) return { ok: false, reason: 'invalid-url' };
        const items: QueuedItem[] = [];
        for (const [key, entry] of queue.entries()) {
            const url =
                typeof entry?.url === 'string'
                    ? await this.deps.validateUrl(entry.url)
                    : null;
            if (!url) return { ok: false, reason: 'invalid-url' };
            items.push(this.toItem(entry, url, key));
        }

        let device = this.devices.get(payload.deviceId);
        if (!device) {
            await this.discover();
            device = this.devices.get(payload.deviceId);
        }
        if (!device) return { ok: false, reason: 'no-device' };
        const address = this.deps.localAddressFor(device.host);
        if (!address) return { ok: false, reason: 'no-device' };

        await this.stop();
        const relay = this.deps.relayFor(address);
        const first = await relay.inspectDetails(items[0].source);
        if (first.verdict === 'unsupported-video') {
            return { ok: false, reason: 'unsupported-video' };
        }
        const firstToken = await relay.open(items[0].source, 0, {
            allowFrom: device.host,
        });
        if (!firstToken) return { ok: false, reason: 'unavailable' };

        let channel: CastChannel;
        try {
            channel = await this.deps.openChannel(device.host, device.port);
        } catch {
            relay.close(firstToken.token);
            return { ok: false, reason: 'no-device' };
        }

        const tvHost = device.host;
        let opened: { key: number; token: string; url: string } = {
            key: items[0].key,
            token: firstToken.token,
            url: firstToken.url,
        };
        let firstDuration: number | null = first.durationSeconds;
        const sessionId = `cast-${++this.sessionCount}`;

        const openStream = async (
            item: CastItem,
            startSeconds: number
        ): Promise<CastStream> => {
            const queued = item as QueuedItem;
            let durationSeconds: number | null = null;
            if (queued.key === items[0].key && firstDuration !== null) {
                durationSeconds = firstDuration;
            }
            if (opened.key !== queued.key) {
                relay.close(opened.token);
                const inspection = await relay.inspectDetails(queued.source);
                if (inspection.verdict === 'unsupported-video') {
                    throw new Error('unsupported-video');
                }
                durationSeconds = inspection.durationSeconds;
                const next = await relay.open(queued.source, 0, {
                    allowFrom: tvHost,
                });
                if (!next) throw new Error('unavailable');
                opened = { key: queued.key, token: next.token, url: next.url };
                firstDuration = null;
            }
            const start = Math.max(0, Math.floor(startSeconds));
            return {
                url: start > 0 ? `${opened.url}?start=${start}` : opened.url,
                durationSeconds,
            };
        };

        const session = new CastSession({
            channel,
            deviceName: device.name,
            pollMs: this.deps.pollMs,
            positionEveryMs: this.deps.positionEveryMs,
            openStream,
            closeStream: () => relay.close(opened.token),
            onStatus: (status) => {
                if (this.session !== session) return;
                this.lastStatus = status;
                this.deps.sendToPage(CAST_STATUS_CHANNEL, status);
                this.deps.statusChanged?.(status);
            },
            onPosition: (item, position, duration, final) =>
                this.savePosition(sessionId, item, position, duration, final),
        });
        this.session = session;
        void session.start(items);
        return { ok: true };
    }

    async control(command: CastControl): Promise<void> {
        const session = this.session;
        if (!session || !command) return;
        switch (command.type) {
            case 'play':
                session.play();
                return;
            case 'pause':
                session.pause();
                return;
            case 'seek-by':
                if (Number.isFinite(command.seconds)) {
                    await session.seekBy(command.seconds);
                }
                return;
            case 'seek-to':
                if (Number.isFinite(command.seconds)) {
                    await session.seekTo(command.seconds);
                }
                return;
            case 'next':
                await session.next();
                return;
            case 'stop':
                await this.stop();
                return;
        }
    }

    /** Stops the TV and waits until its last position is written. */
    async stop(waitMs?: number): Promise<void> {
        const session = this.session;
        if (session) await session.stop(waitMs);
        await this.flushSaves();
    }

    /**
     * Aurora is closing: null when nothing plays on the TV, else what the
     * quit waits for (the last second asked, then written; 3 s at most for
     * the TV's answer).
     */
    stopBeforeQuit(): Promise<void> | null {
        if (!this.active) return null;
        return this.stop(CAST_QUIT_WAIT_MS);
    }

    private toItem(entry: CastQueueItem, url: string, key: number): QueuedItem {
        const text = (value: unknown) =>
            typeof value === 'string' ? value : null;
        const start = Number(entry.startSeconds);
        const duration = Number(entry.durationSeconds);
        return {
            key,
            source: {
                url,
                userAgent: text(entry.userAgent),
                referer: text(entry.referer),
                origin: text(entry.origin),
            },
            title: text(entry.title) ?? '',
            subtitle: text(entry.subtitle),
            poster: text(entry.poster),
            startSeconds: Number.isFinite(start) && start > 0 ? start : 0,
            durationSeconds:
                Number.isFinite(duration) && duration > 0 ? duration : null,
            contentInfo: entry.contentInfo ?? null,
        };
    }

    private savePosition(
        sessionId: string,
        item: CastItem,
        positionSeconds: number,
        durationSeconds: number | null,
        final: boolean
    ): void {
        const info = item.contentInfo;
        if (!info?.playlistId) return;
        const { playlistId, ...content } = info;
        const position = Math.max(0, Math.floor(positionSeconds));
        const duration =
            durationSeconds !== null && durationSeconds > 0
                ? Math.round(durationSeconds)
                : undefined;
        const data: PlaybackPositionData = {
            ...content,
            positionSeconds: position,
            ...(duration !== undefined ? { durationSeconds: duration } : {}),
        } as PlaybackPositionData;
        const sent = this.deps.sendToPage(CAST_POSITION_CHANNEL, {
            sessionId,
            playlistId,
            ...data,
        });
        if (sent && !final) return;
        // The last second (or no page to write it): straight to the database.
        const save = this.deps
            .saveDirect(playlistId, data)
            .then(() => this.deps.positionSaved?.())
            .catch(() => undefined)
            .finally(() => this.savesInFlight.delete(save));
        this.savesInFlight.add(save);
    }

    private async flushSaves(): Promise<void> {
        while (this.savesInFlight.size > 0) {
            await Promise.all([...this.savesInFlight]);
        }
    }
}
