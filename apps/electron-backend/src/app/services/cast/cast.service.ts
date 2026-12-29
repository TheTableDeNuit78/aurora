import type {
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastQueueItem,
    CastStartPayload,
    CastStartResult,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    RELAY_TS_PATH,
    type RelayTsPlan,
    relayTsPlan,
} from '../audio-relay/audio-relay-ts';
import type {
    AudioRelayInspection,
    AudioRelayServer,
} from '../audio-relay/audio-relay.server';
import type { CastChannel } from './cast-channel';
import type { CastDevice } from './cast-discovery';
import { type CastItem, CastSession } from './cast-session';
import type { DlnaControl } from './dlna-control';
import type { DlnaDevice } from './dlna-discovery';
import { DlnaSession, type DlnaStream } from './dlna-session';
import type { TvSession } from './tv-session';

export { localAddressForTv } from './tv-address';

type TvDevice = CastDevice | DlnaDevice;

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
    /** The DLNA TVs (C273 a: the Edenwood has no Cast). */
    readonly discoverDlna?: () => Promise<DlnaDevice[]>;
    readonly dlnaControl?: (controlUrl: string) => DlnaControl;
    readonly openChannel: (host: string, port: number) => Promise<CastChannel>;
    /** A relay listening on that address of this PC. */
    readonly relayFor: (address: string) => AudioRelayServer;
    /** This PC's address on the TV's network, null when none is. */
    readonly localAddressFor: (
        tvHost: string
    ) => string | null | Promise<string | null>;
    /** The stream's address when the main process may fetch it, else null. */
    readonly validateUrl: (raw: string) => Promise<string | null>;
    /** Where a poster is now: its site may have moved (idea 55). */
    readonly pictureAddress?: (url: string) => string;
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

export class CastService {
    private readonly devices = new Map<string, TvDevice>();
    private session: TvSession | null = null;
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

    /**
     * The Cast and DLNA TVs, asked at once. A TV that has both (a Cast TV
     * often is a DLNA renderer too) is shown once, as Cast: its bar does more.
     */
    async discover(): Promise<CastDeviceInfo[]> {
        const [cast, dlna] = await Promise.all([
            this.deps.discover(),
            this.deps.dlnaControl && this.deps.discoverDlna
                ? this.deps.discoverDlna().catch((): DlnaDevice[] => [])
                : Promise.resolve([] as DlnaDevice[]),
        ]);
        const castHosts = new Set(cast.map((device) => device.host));
        const found: TvDevice[] = [
            ...cast,
            ...dlna.filter((device) => !castHosts.has(device.host)),
        ];
        for (const device of found) this.devices.set(device.id, device);
        return found.map(({ id, name, model }) => ({ id, name, model }));
    }

    async start(payload: CastStartPayload): Promise<CastStartResult> {
        const queue = Array.isArray(payload?.queue) ? payload.queue : [];
        if (queue.length === 0) return { ok: false, reason: 'invalid-url' };
        const wanted = Number(payload.index ?? 0);
        const index =
            Number.isInteger(wanted) && wanted >= 0 && wanted < queue.length
                ? wanted
                : 0;
        // All checked at once: a whole series goes (C272 a), one by one
        // would hold the start for each address.
        const urls = await Promise.all(
            queue.map((entry) =>
                typeof entry?.url === 'string'
                    ? this.deps.validateUrl(entry.url)
                    : Promise.resolve(null)
            )
        );
        if (urls.some((url) => !url)) return { ok: false, reason: 'invalid-url' };
        const items: QueuedItem[] = queue.map((entry, key) =>
            this.toItem(entry, urls[key] as string, key)
        );

        let device = this.devices.get(payload.deviceId);
        if (!device) {
            await this.discover();
            device = this.devices.get(payload.deviceId);
        }
        if (!device) return { ok: false, reason: 'no-device' };
        const address = await this.deps.localAddressFor(device.host);
        if (!address) return { ok: false, reason: 'no-device' };

        await this.stop();
        const relay = this.deps.relayFor(address);
        const firstItem = items[index];
        const tvHost = device.host;
        // A DLNA TV is told by plain requests: no channel to open.
        const dlna = 'controlUrl' in device ? device : null;
        // A DLNA TV also gets the film as MPEG-TS with a length, which it
        // jumps in by itself (`audio-relay-ts.ts`), when it can be made.
        const planOf = (details: AudioRelayInspection) =>
            dlna
                ? relayTsPlan({
                      durationSeconds: details.durationSeconds,
                      bitRateKbps: details.bitRateKbps ?? null,
                      video: details.video ?? null,
                  })
                : null;
        // A Cast TV also gets the whole film as an HLS list, which shows its
        // length and seeks in it (C275 b), when that length is known.
        const hlsOf = (details: AudioRelayInspection) =>
            dlna ? null : details.durationSeconds;
        // The film is looked at while the TV is reached and its player opens
        // (Hugo, 1 Dec. 2026 at 13:38: « Faudrait faire en sorte que le film
        // ou la série se démarre vite »): one after the other, they added up.
        const prepared = (async () => {
            const details = await relay.inspectDetails(firstItem.source);
            if (details.verdict === 'unsupported-video') {
                return { reason: 'unsupported-video' as const };
            }
            const plan = planOf(details);
            const token = await relay.open(firstItem.source, 0, {
                allowFrom: tvHost,
                transportStream: plan,
                hlsDurationSeconds: hlsOf(details),
            });
            if (!token) return { reason: 'unavailable' as const };
            return { details, token, plan };
        })();
        const control = dlna ? this.deps.dlnaControl?.(dlna.controlUrl) : undefined;
        const channel =
            dlna || !('port' in device)
                ? null
                : await this.deps
                      .openChannel(device.host, device.port)
                      .catch((): CastChannel | null => null);
        if (!channel && !control) {
            const ready = await prepared;
            if ('reason' in ready) return { ok: false, reason: ready.reason };
            relay.close(ready.token.token);
            return { ok: false, reason: 'no-device' };
        }

        // Set once the film is ready, before the session plays anything.
        let opened = {
            key: -1,
            token: '',
            url: '',
            hlsUrl: null as string | null,
            plan: null as RelayTsPlan | null,
        };
        let firstDuration: number | null = null;
        const sessionId = `cast-${++this.sessionCount}`;

        const openStream = async (
            item: CastItem,
            startSeconds: number
        ): Promise<DlnaStream> => {
            const queued = item as QueuedItem;
            let durationSeconds: number | null = null;
            if (queued.key === firstItem.key && firstDuration !== null) {
                durationSeconds = firstDuration;
            }
            if (opened.key !== queued.key) {
                relay.close(opened.token);
                const inspection = await relay.inspectDetails(queued.source);
                if (inspection.verdict === 'unsupported-video') {
                    throw new Error('unsupported-video');
                }
                durationSeconds = inspection.durationSeconds;
                const plan = planOf(inspection);
                const next = await relay.open(queued.source, 0, {
                    allowFrom: tvHost,
                    transportStream: plan,
                    hlsDurationSeconds: hlsOf(inspection),
                });
                if (!next) throw new Error('unavailable');
                opened = {
                    key: queued.key,
                    token: next.token,
                    url: next.url,
                    hlsUrl: next.hlsUrl ?? null,
                    plan,
                };
                firstDuration = null;
            }
            const start = Math.max(0, Math.floor(startSeconds));
            return {
                url: start > 0 ? `${opened.url}?start=${start}` : opened.url,
                hlsUrl: opened.hlsUrl,
                durationSeconds,
                ...(opened.plan
                    ? {
                          transportStream: {
                              url: `${opened.url}/${RELAY_TS_PATH}`,
                              sizeBytes: opened.plan.sizeBytes,
                          },
                      }
                    : {}),
            };
        };

        const common = {
            deviceName: device.name,
            pollMs: this.deps.pollMs,
            positionEveryMs: this.deps.positionEveryMs,
            openStream,
            closeStream: () => {
                if (opened.token) relay.close(opened.token);
            },
            onStatus: (status: CastPlaybackStatus) => {
                if (this.session !== session) return;
                this.lastStatus = status;
                this.deps.sendToPage(CAST_STATUS_CHANNEL, status);
                this.deps.statusChanged?.(status);
            },
            onPosition: (
                item: CastItem,
                position: number,
                duration: number | null,
                final: boolean
            ) => this.savePosition(sessionId, item, position, duration, final),
        };
        const session: TvSession = channel
            ? new CastSession({ ...common, channel })
            : new DlnaSession({ ...common, control: control as DlnaControl });
        void session.prepare();
        const ready = await prepared;
        if ('reason' in ready) {
            // The page hears it at once; the player opened on the TV closes behind.
            void session.abandon();
            return { ok: false, reason: ready.reason };
        }
        opened = {
            key: firstItem.key,
            token: ready.token.token,
            url: ready.token.url,
            hlsUrl: ready.token.hlsUrl ?? null,
            plan: ready.plan,
        };
        firstDuration = ready.details.durationSeconds;
        this.session = session;
        void session.start(items, index);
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
            case 'episode':
                await session.playEpisode(Number(command.index));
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
        const poster = text(entry.poster);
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
            poster: poster && (this.deps.pictureAddress?.(poster) ?? poster),
            startSeconds: Number.isFinite(start) && start > 0 ? start : 0,
            durationSeconds:
                Number.isFinite(duration) && duration > 0 ? duration : null,
            contentInfo: entry.contentInfo ?? null,
            seen: entry.seen === true,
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
