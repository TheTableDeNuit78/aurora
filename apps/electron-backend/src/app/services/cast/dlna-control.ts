import { request } from 'node:http';
import { DLNA_TS_FEATURES } from '../audio-relay/audio-relay-ts';

/**
 * The commands a DLNA TV understands (UPnP AVTransport:1), for the TVs that
 * have no Cast — Hugo's Edenwood « TV Chambre » (C273 a; Hugo, 1 Dec. 2026
 * at 14:33: « Fais le go pour le DLNA »).
 *
 * Tried on that TV with Hugo in front of it (14:45-14:50,
 * `notes/fenetre-1-1dec/tele-cast/dlna-essai*.cjs`): a Stop first, then
 * SetAVTransportURI and Play, plays the relay's stream with its sound; Pause
 * and Play hold and resume it; its remote's pause shows the DIDL title. It
 * gives the time played (RelTime) but never the length (TrackDuration 0:00).
 * In the relay's MP4 a Seek left the picture where it was; in its MPEG-TS
 * with a length (`audio-relay-ts.ts`), the TV jumps by itself (16:01, 16:19).
 */

/** The relay's MPEG-TS with its announced length (`audio-relay-ts.ts`). */
export interface DlnaTransportStream {
    readonly sizeBytes: number;
}

export interface DlnaMeta {
    readonly title: string;
    /** « S1 · É5 · Le titre » for an episode. */
    readonly subtitle?: string | null;
    readonly poster?: string | null;
    readonly episode: boolean;
    /**
     * What is left of the film from where this stream starts: the TV never
     * learns it from the relay's stream (TrackDuration 0, 1 Dec. 2026).
     */
    readonly durationSeconds?: number | null;
    /** Set when `url` is the relay's MPEG-TS: its type and its size. */
    readonly transportStream?: DlnaTransportStream | null;
}

/** « 0:09:00 », the AVTransport Seek `REL_TIME` target. */
export function seekTarget(seconds: number): string {
    return didlDuration(seconds).slice(0, -'.000'.length);
}

/** « 1:05:09.000 », the DIDL-Lite `res@duration` form. */
export function didlDuration(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds));
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    const two = (n: number) => String(n).padStart(2, '0');
    return `${h}:${two(m)}:${two(s)}.000`;
}

export interface DlnaControl {
    /** Stops what plays, then plays `url` with that title. */
    load(url: string, meta: DlnaMeta): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    stop(): Promise<void>;
    /**
     * Jumps to that second of the stream. Taken only once the TV plays and
     * its clock moves: given right after Play, or at its first PLAYING, the
     * Edenwood answered 200 and played from 0:00 (16:11 and 16:17).
     */
    seek(seconds: number): Promise<void>;
    /** `PLAYING`, `PAUSED_PLAYBACK`, `TRANSITIONING`, `STOPPED`… */
    transportState(): Promise<string>;
    /** The seconds played since the stream began, null when unknown. */
    position(): Promise<number | null>;
}

export interface SoapAnswer {
    readonly status: number;
    readonly text: string;
}

export type SoapPost = (
    controlUrl: string,
    action: string,
    body: string,
    timeoutMs: number
) => Promise<SoapAnswer>;

const SERVICE = 'urn:schemas-upnp-org:service:AVTransport:1';
export const DLNA_TIMEOUT_MS = 5000;
/** The Stop before a new film: its answer is not needed to go on. */
export const DLNA_STOP_WAIT_MS = 1500;

export function escapeXml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function soapEnvelope(action: string, inner: string): string {
    return (
        '<?xml version="1.0" encoding="utf-8"?>' +
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
        's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
        `<u:${action} xmlns:u="${SERVICE}">${inner}</u:${action}>` +
        '</s:Body></s:Envelope>'
    );
}

/**
 * What the TV shows of the film: its remote's pause shows `dc:title` alone,
 * so an episode carries its « S1 · É5 · title » there, after the series.
 */
export function didlLite(url: string, meta: DlnaMeta): string {
    const title = meta.subtitle ? `${meta.title} · ${meta.subtitle}` : meta.title;
    const kind = meta.episode
        ? 'object.item.videoItem'
        : 'object.item.videoItem.movie';
    return (
        '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
        'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
        '<item id="0" parentID="-1" restricted="1">' +
        `<dc:title>${escapeXml(title)}</dc:title>` +
        `<upnp:class>${kind}</upnp:class>` +
        (meta.poster
            ? `<upnp:albumArtURI>${escapeXml(meta.poster)}</upnp:albumArtURI>`
            : '') +
        (meta.transportStream
            ? `<res protocolInfo="http-get:*:video/mpeg:${DLNA_TS_FEATURES}"` +
              ` size="${meta.transportStream.sizeBytes}"`
            : `<res protocolInfo="http-get:*:video/mp4:*"`) +
        (meta.durationSeconds && meta.durationSeconds > 0
            ? ` duration="${didlDuration(meta.durationSeconds)}"`
            : '') +
        `>${escapeXml(url)}</res>` +
        '</item></DIDL-Lite>'
    );
}

/** `01:02:03` → 3723; null for `NOT_IMPLEMENTED` or anything else. */
export function parseClock(text: string): number | null {
    const match = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/.exec(text.trim());
    if (!match) return null;
    const [, h, m, s] = match.map(Number);
    return h * 3600 + m * 60 + s;
}

export function xmlField(text: string, name: string): string | null {
    const match = new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`).exec(
        text
    );
    return match ? match[1] : null;
}

export const httpSoapPost: SoapPost = (controlUrl, action, body, timeoutMs) =>
    new Promise((resolve, reject) => {
        const req = request(
            controlUrl,
            {
                method: 'POST',
                timeout: timeoutMs,
                headers: {
                    'Content-Type': 'text/xml; charset="utf-8"',
                    SOAPACTION: `"${SERVICE}#${action}"`,
                    'Content-Length': Buffer.byteLength(body),
                },
            },
            (res) => {
                let text = '';
                res.setEncoding('utf8');
                res.on('data', (chunk: string) => (text += chunk));
                res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
                res.on('error', reject);
            }
        );
        req.on('timeout', () => req.destroy(new Error('dlna-timeout')));
        req.on('error', reject);
        req.end(body);
    });

export function createDlnaControl(
    controlUrl: string,
    post: SoapPost = httpSoapPost,
    timeoutMs = DLNA_TIMEOUT_MS
): DlnaControl {
    const call = async (action: string, args = '', ms = timeoutMs): Promise<string> => {
        const answer = await post(
            controlUrl,
            action,
            soapEnvelope(action, `<InstanceID>0</InstanceID>${args}`),
            ms
        );
        if (answer.status !== 200) {
            throw new Error(`dlna-${action}-${answer.status}`);
        }
        return answer.text;
    };
    const play = async () => {
        await call('Play', '<Speed>1</Speed>');
    };
    return {
        async load(url, meta) {
            // After an error on its screen, the Edenwood stayed STOPPED at the
            // next URI until a Stop came first (14:23). A TV that never answers
            // it delays the film by DLNA_STOP_WAIT_MS at most, not 5 s.
            await call('Stop', '', Math.min(DLNA_STOP_WAIT_MS, timeoutMs)).catch(
                () => undefined
            );
            await call(
                'SetAVTransportURI',
                `<CurrentURI>${escapeXml(url)}</CurrentURI>` +
                    `<CurrentURIMetaData>${escapeXml(didlLite(url, meta))}</CurrentURIMetaData>`
            );
            await play();
        },
        play,
        async pause() {
            await call('Pause');
        },
        async stop() {
            await call('Stop');
        },
        async seek(seconds) {
            await call(
                'Seek',
                `<Unit>REL_TIME</Unit><Target>${seekTarget(seconds)}</Target>`
            );
        },
        async transportState() {
            return xmlField(await call('GetTransportInfo'), 'CurrentTransportState') ?? '';
        },
        async position() {
            const time = xmlField(await call('GetPositionInfo'), 'RelTime');
            return time === null ? null : parseClock(time);
        },
    };
}
