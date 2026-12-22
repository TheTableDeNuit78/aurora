import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    createDlnaControl,
    didlDuration,
    didlLite,
    DLNA_STOP_WAIT_MS,
    DLNA_TIMEOUT_MS,
    escapeXml,
    httpSoapPost,
    parseClock,
    seekTarget,
    soapEnvelope,
    type SoapPost,
    xmlField,
} from './dlna-control';
import { DLNA_TS_FEATURES } from '../audio-relay/audio-relay-ts';

/**
 * The commands to a DLNA TV (C273 a), tried against a fake TV on this PC —
 * an http server on 127.0.0.1, port 0, or an injected `post` — never Hugo's
 * real TV (Hugo, 30 Nov. 2026 at 18:28: « il faut rien envoye a la tele »).
 */

const SERVICE = 'urn:schemas-upnp-org:service:AVTransport:1';
const RELAY = 'http://127.0.0.1:9/relay/film.mp4?token=a&b=2';
const RELAY_ESCAPED = 'http://127.0.0.1:9/relay/film.mp4?token=a&amp;b=2';
const EDENWOOD_CONTROL = 'http://192.168.1.198:18400/upnp/control/mingusavtr';

interface SeenRequest {
    readonly method: string;
    readonly path: string;
    readonly headers: IncomingHttpHeaders;
    readonly action: string;
    readonly body: string;
}

type TvReply = { readonly status: number; readonly inner?: string } | 'never';

/** What a TV answers to `action`: its SOAP envelope, `inner` inside. */
function soapReply(action: string, inner = ''): string {
    return (
        '<?xml version="1.0"?>' +
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
        `<u:${action}Response xmlns:u="${SERVICE}">${inner}</u:${action}Response>` +
        '</s:Body></s:Envelope>'
    );
}

/** One XML unescape: what the TV reads inside CurrentURIMetaData. */
function unescapeOnce(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
}

/** The text of `<name>…</name>`, null when absent. */
function field(xml: string, name: string): string | null {
    return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;
}

let server: Server | null = null;
let seen: SeenRequest[] = [];

/** A fake TV on 127.0.0.1: keeps each request, answers by its SOAPACTION. */
async function fakeTv(
    reply: (action: string) => TvReply = () => ({ status: 200 })
): Promise<string> {
    seen = [];
    const tv = createServer((req, res) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => (body += chunk));
        req.on('end', () => {
            const soapAction = String(req.headers['soapaction'] ?? '');
            const action = /#(\w+)"?$/.exec(soapAction)?.[1] ?? '';
            seen.push({
                method: req.method ?? '',
                path: req.url ?? '',
                headers: req.headers,
                action,
                body,
            });
            const answer = reply(action);
            if (answer === 'never') return; // a TV that never answers
            res.writeHead(answer.status, { 'Content-Type': 'text/xml; charset="utf-8"' });
            res.end(answer.status === 200 ? soapReply(action, answer.inner) : '<s:Fault/>');
        });
    });
    server = tv;
    await new Promise<void>((resolve) => tv.listen(0, '127.0.0.1', resolve));
    const { port } = tv.address() as AddressInfo;
    return `http://127.0.0.1:${port}/upnp/control/mingusavtr`;
}

afterEach(async () => {
    const tv = server;
    server = null;
    if (!tv) return;
    tv.closeAllConnections();
    await new Promise<void>((resolve) => tv.close(() => resolve()));
});

interface PostCall {
    readonly controlUrl: string;
    readonly action: string;
    readonly body: string;
    readonly timeoutMs: number;
}

/** An injected `post`: answers 200 (or `status[action]`) with `inner[action]`. */
function fakePost(
    inner: Record<string, string> = {},
    status: Record<string, number> = {}
): { post: SoapPost; calls: PostCall[] } {
    const calls: PostCall[] = [];
    const post: SoapPost = (controlUrl, action, body, timeoutMs) => {
        calls.push({ controlUrl, action, body, timeoutMs });
        return Promise.resolve({
            status: status[action] ?? 200,
            text: soapReply(action, inner[action] ?? ''),
        });
    };
    return { post, calls };
}

const actions = () => seen.map((request) => request.action);

describe('dlna-control (C273 a)', () => {
    describe('escapeXml, parseClock, xmlField, soapEnvelope', () => {
        it('escapeXml escapes & first, then <, > and "', () => {
            expect(escapeXml('Tom & Jerry <"Le retour">')).toBe(
                'Tom &amp; Jerry &lt;&quot;Le retour&quot;&gt;'
            );
            // & first: the « &lt; » it writes is not escaped again.
            expect(escapeXml('<')).toBe('&lt;');
            expect(escapeXml('&lt;')).toBe('&amp;lt;');
            expect(escapeXml("L'été")).toBe("L'été");
        });

        it('parseClock reads H:MM:SS and drops the fraction', () => {
            expect(parseClock('0:01:05')).toBe(65);
            expect(parseClock('01:02:03.500')).toBe(3723);
            // A stream that just began is 0 s, not « unknown ».
            expect(parseClock('0:00:00')).toBe(0);
            expect(parseClock(' 0:00:07\n')).toBe(7);
            expect(parseClock('10:00:00')).toBe(36000);
        });

        it('parseClock gives null for NOT_IMPLEMENTED or a clock it cannot read', () => {
            for (const text of ['NOT_IMPLEMENTED', '', '1:05', '0:01:05 PM', 'a:bb:cc', '-0:01:05']) {
                expect(parseClock(text)).toBeNull();
            }
        });

        it('xmlField reads a field with or without a namespace prefix', () => {
            expect(
                xmlField('<a><CurrentTransportState>PLAYING</CurrentTransportState></a>', 'CurrentTransportState')
            ).toBe('PLAYING');
            expect(
                xmlField('<u:CurrentTransportState>STOPPED</u:CurrentTransportState>', 'CurrentTransportState')
            ).toBe('STOPPED');
            expect(
                xmlField('<CurrentTransportStatus>OK</CurrentTransportStatus>', 'CurrentTransportState')
            ).toBeNull();
            expect(xmlField('<RelTime></RelTime>', 'RelTime')).toBe('');
        });

        it('soapEnvelope wraps the action in the AVTransport:1 SOAP envelope', () => {
            expect(soapEnvelope('Play', '<InstanceID>0</InstanceID><Speed>1</Speed>')).toBe(
                '<?xml version="1.0" encoding="utf-8"?>' +
                    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
                    's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
                    '<u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">' +
                    '<InstanceID>0</InstanceID><Speed>1</Speed></u:Play>' +
                    '</s:Body></s:Envelope>'
            );
        });
    });

    describe('didlLite — what the TV shows of the film', () => {
        it('an episode: « Série · S1 · É5 · titre », class object.item.videoItem', () => {
            const didl = didlLite(RELAY, {
                title: 'Malfaisante',
                subtitle: 'S1 · É5 · Le retour',
                episode: true,
            });
            expect(field(didl, 'dc:title')).toBe('Malfaisante · S1 · É5 · Le retour');
            expect(field(didl, 'upnp:class')).toBe('object.item.videoItem');
            expect(didl).toContain(`<res protocolInfo="http-get:*:video/mp4:*">${RELAY_ESCAPED}</res>`);
        });

        it('a film: class object.item.videoItem.movie, its title alone', () => {
            const didl = didlLite(RELAY, { title: 'Dune', subtitle: null, episode: false });
            expect(field(didl, 'dc:title')).toBe('Dune');
            expect(field(didl, 'upnp:class')).toBe('object.item.videoItem.movie');
        });

        it('the poster only when there is one, escaped', () => {
            const withPoster = didlLite(RELAY, {
                title: 'Dune',
                poster: 'http://img.local/p.jpg?w=300&h=450',
                episode: false,
            });
            expect(field(withPoster, 'upnp:albumArtURI')).toBe('http://img.local/p.jpg?w=300&amp;h=450');
            for (const poster of [null, undefined, '']) {
                expect(didlLite(RELAY, { title: 'Dune', poster, episode: false })).not.toContain(
                    'albumArtURI'
                );
            }
        });

        it('the title escaped once inside the DIDL', () => {
            const didl = didlLite(RELAY, { title: 'Tom & Jerry <"Le retour">', episode: false });
            expect(field(didl, 'dc:title')).toBe('Tom &amp; Jerry &lt;&quot;Le retour&quot;&gt;');
        });
    });

    describe('createDlnaControl, against a fake TV on 127.0.0.1', () => {
        it('load: Stop, then SetAVTransportURI, then Play — POST, the SOAP headers, the control address', async () => {
            const url = await fakeTv();
            await createDlnaControl(url).load(RELAY, { title: 'Dune', episode: false });
            expect(actions()).toEqual(['Stop', 'SetAVTransportURI', 'Play']);
            for (const request of seen) {
                expect(request.method).toBe('POST');
                expect(request.path).toBe('/upnp/control/mingusavtr');
                expect(request.headers['soapaction']).toBe(`"${SERVICE}#${request.action}"`);
                expect(request.headers['content-type']).toBe('text/xml; charset="utf-8"');
                expect(request.headers['content-length']).toBe(String(Buffer.byteLength(request.body)));
            }
            expect(seen[0].body).toBe(soapEnvelope('Stop', '<InstanceID>0</InstanceID>'));
            expect(seen[1].body).toContain('<InstanceID>0</InstanceID><CurrentURI>');
            expect(field(seen[1].body, 'CurrentURI')).toBe(RELAY_ESCAPED);
            expect(seen[2].body).toBe(soapEnvelope('Play', '<InstanceID>0</InstanceID><Speed>1</Speed>'));
        });

        it('a Stop the TV refuses (500) does not stop the load', async () => {
            const url = await fakeTv((action) => ({ status: action === 'Stop' ? 500 : 200 }));
            await expect(
                createDlnaControl(url).load(RELAY, { title: 'Dune', episode: false })
            ).resolves.toBeUndefined();
            expect(actions()).toEqual(['Stop', 'SetAVTransportURI', 'Play']);
        });

        it('a SetAVTransportURI refused (500) rejects load, and Play is never sent', async () => {
            const url = await fakeTv((action) => ({
                status: action === 'SetAVTransportURI' ? 500 : 200,
            }));
            await expect(
                createDlnaControl(url).load(RELAY, { title: 'Dune', episode: false })
            ).rejects.toThrow('dlna-SetAVTransportURI-500');
            expect(actions()).toEqual(['Stop', 'SetAVTransportURI']);
        });

        it('the title is escaped twice inside CurrentURIMetaData (the DIDL is itself escaped)', async () => {
            const url = await fakeTv();
            const meta = { title: 'Tom & Jerry <"Le retour">', episode: false };
            await createDlnaControl(url).load(RELAY, meta);
            // Not escaped, the DIDL's own tags would sit in the SOAP body: no text field.
            const raw = field(seen[1].body, 'CurrentURIMetaData');
            expect(raw).not.toBeNull();
            expect(raw).toContain(
                '&lt;dc:title&gt;Tom &amp;amp; Jerry &amp;lt;&amp;quot;Le retour&amp;quot;&amp;gt;&lt;/dc:title&gt;'
            );
            expect(raw).toContain(`&lt;res protocolInfo=&quot;http-get:*:video/mp4:*&quot;&gt;${escapeXml(RELAY_ESCAPED)}`);
            expect(raw).not.toContain('"');
            expect(seen[1].body).not.toContain('<DIDL-Lite');
            // What the TV reads, once unescaped, is the DIDL as built.
            expect(unescapeOnce(raw ?? '')).toBe(didlLite(RELAY, meta));
        });

        it('an episode reaches the TV as « Série · S1 · É5 · titre », class object.item.videoItem, with its poster', async () => {
            const url = await fakeTv();
            await createDlnaControl(url).load(RELAY, {
                title: 'Malfaisante',
                subtitle: 'S1 · É5 · Le retour',
                poster: 'http://img.local/p.jpg?w=300&h=450',
                episode: true,
            });
            const didl = unescapeOnce(field(seen[1].body, 'CurrentURIMetaData') ?? '');
            expect(field(didl, 'dc:title')).toBe('Malfaisante · S1 · É5 · Le retour');
            expect(field(didl, 'upnp:class')).toBe('object.item.videoItem');
            expect(field(didl, 'upnp:albumArtURI')).toBe('http://img.local/p.jpg?w=300&amp;h=450');
            // Content-Length counts bytes: « É » and « · » arrive whole.
            expect(Buffer.byteLength(seen[1].body)).toBeGreaterThan(seen[1].body.length);
            expect(seen[1].headers['content-length']).toBe(String(Buffer.byteLength(seen[1].body)));
        });

        it('play, pause and stop: one command each; a refused one rejects', async () => {
            const url = await fakeTv((action) => ({ status: action === 'Pause' ? 500 : 200 }));
            const control = createDlnaControl(url);
            await control.play();
            await control.stop();
            await expect(control.pause()).rejects.toThrow('dlna-Pause-500');
            expect(actions()).toEqual(['Play', 'Stop', 'Pause']);
            expect(seen[0].body).toBe(soapEnvelope('Play', '<InstanceID>0</InstanceID><Speed>1</Speed>'));
            expect(seen[1].body).toBe(soapEnvelope('Stop', '<InstanceID>0</InstanceID>'));
            expect(seen[2].body).toBe(soapEnvelope('Pause', '<InstanceID>0</InstanceID>'));
        });

        it('transportState and position, read from the TV answers', async () => {
            const url = await fakeTv((action) => ({
                status: 200,
                inner:
                    action === 'GetTransportInfo'
                        ? '<CurrentTransportState>PLAYING</CurrentTransportState>' +
                          '<CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>'
                        : // The Edenwood gives no length (TrackDuration 0:00): RelTime is the one read.
                          '<Track>1</Track><TrackDuration>0:00:00</TrackDuration>' +
                          '<TrackMetaData>NOT_IMPLEMENTED</TrackMetaData>' +
                          `<TrackURI>${RELAY_ESCAPED}</TrackURI><RelTime>0:01:05</RelTime>` +
                          '<AbsTime>0:59:59</AbsTime><RelCount>2147483647</RelCount>',
            }));
            const control = createDlnaControl(url);
            await expect(control.transportState()).resolves.toBe('PLAYING');
            await expect(control.position()).resolves.toBe(65);
            expect(actions()).toEqual(['GetTransportInfo', 'GetPositionInfo']);
            expect(seen[0].body).toBe(soapEnvelope('GetTransportInfo', '<InstanceID>0</InstanceID>'));
            expect(seen[1].body).toBe(soapEnvelope('GetPositionInfo', '<InstanceID>0</InstanceID>'));
        });

        it('a TV that never answers: the command rejects after timeoutMs', async () => {
            const url = await fakeTv(() => 'never');
            const started = Date.now();
            await expect(createDlnaControl(url, httpSoapPost, 80).pause()).rejects.toThrow(
                'dlna-timeout'
            );
            // 80 ms asked, not the 5 s default.
            expect(Date.now() - started).toBeLessThan(2000);
            expect(actions()).toEqual(['Pause']);
        });
    });

    describe('createDlnaControl, with an injected post', () => {
        it('transportState: with or without a namespace prefix, empty when absent', async () => {
            const cases: Array<[string, string]> = [
                ['<CurrentTransportState>PAUSED_PLAYBACK</CurrentTransportState>', 'PAUSED_PLAYBACK'],
                ['<u:CurrentTransportState>TRANSITIONING</u:CurrentTransportState>', 'TRANSITIONING'],
                ['<CurrentTransportStatus>OK</CurrentTransportStatus>', ''],
            ];
            for (const [inner, state] of cases) {
                const { post } = fakePost({ GetTransportInfo: inner });
                await expect(createDlnaControl(EDENWOOD_CONTROL, post).transportState()).resolves.toBe(state);
            }
        });

        it('position: 0:01:05 → 65, 01:02:03.500 → 3723, NOT_IMPLEMENTED → null, no RelTime → null', async () => {
            const cases: Array<[string, number | null]> = [
                ['<RelTime>0:01:05</RelTime>', 65],
                ['<RelTime>01:02:03.500</RelTime>', 3723],
                ['<RelTime>0:00:00</RelTime>', 0],
                ['<RelTime>NOT_IMPLEMENTED</RelTime>', null],
                ['<TrackDuration>0:00:00</TrackDuration>', null],
            ];
            for (const [inner, seconds] of cases) {
                const { post } = fakePost({ GetPositionInfo: inner });
                await expect(createDlnaControl(EDENWOOD_CONTROL, post).position()).resolves.toBe(seconds);
            }
        });

        it('a refused GetPositionInfo rejects: it is not read as « unknown »', async () => {
            const { post } = fakePost({}, { GetPositionInfo: 500 });
            await expect(createDlnaControl(EDENWOOD_CONTROL, post).position()).rejects.toThrow(
                'dlna-GetPositionInfo-500'
            );
        });

        it('passes the control address and timeoutMs to post; 5 s by default', async () => {
            const { post, calls } = fakePost();
            await createDlnaControl(EDENWOOD_CONTROL, post, 1234).stop();
            await createDlnaControl(EDENWOOD_CONTROL, post).stop();
            expect(DLNA_TIMEOUT_MS).toBe(5000);
            expect(calls.map((call) => [call.controlUrl, call.action, call.timeoutMs])).toEqual([
                [EDENWOOD_CONTROL, 'Stop', 1234],
                [EDENWOOD_CONTROL, 'Stop', 5000],
            ]);
            expect(calls[0].body).toBe(soapEnvelope('Stop', '<InstanceID>0</InstanceID>'));
        });

        it('load: the Stop before the film waits 1.5 s at most, the rest the full timeout', async () => {
            const { post, calls } = fakePost();
            await createDlnaControl(EDENWOOD_CONTROL, post).load(RELAY, { title: 'Le film', episode: false });
            expect(DLNA_STOP_WAIT_MS).toBe(1500);
            expect(calls.map((call) => [call.action, call.timeoutMs])).toEqual([
                ['Stop', 1500],
                ['SetAVTransportURI', 5000],
                ['Play', 5000],
            ]);
            // A shorter timeout given is kept for the Stop too.
            calls.length = 0;
            await createDlnaControl(EDENWOOD_CONTROL, post, 800).load(RELAY, { title: 'Le film', episode: false });
            expect(calls.map((call) => call.timeoutMs)).toEqual([800, 800, 800]);
        });
    });

    describe('didlLite — the length, so the TV does not show 0 (1 Dec. 2026)', () => {
        it('res@duration: what is left from the start, H:MM:SS.000; none without a length', () => {
            expect(didlDuration(5400)).toBe('1:30:00.000');
            expect(didlDuration(65.9)).toBe('0:01:05.000');
            expect(didlDuration(-3)).toBe('0:00:00.000');
            expect(didlLite(RELAY, { title: 'F', episode: false, durationSeconds: 3909 })).toContain(
                '<res protocolInfo="http-get:*:video/mp4:*" duration="1:05:09.000">'
            );
            for (const durationSeconds of [undefined, null, 0]) {
                expect(didlLite(RELAY, { title: 'F', episode: false, durationSeconds })).toContain(
                    '<res protocolInfo="http-get:*:video/mp4:*">'
                );
            }
        });
    });

    describe('seek and the MPEG-TS — the remote\'s jumps (Hugo, 1 Dec. 2026 at 15:47)', () => {
        it('seek: an AVTransport Seek, REL_TIME, H:MM:SS without its thousandths (« 0:09:00 » taken at 16:19)', async () => {
            expect(seekTarget(540)).toBe('0:09:00');
            expect(seekTarget(3723.9)).toBe('1:02:03');
            expect(seekTarget(-5)).toBe('0:00:00');
            const { post, calls } = fakePost();
            await createDlnaControl(EDENWOOD_CONTROL, post).seek(540);
            expect(calls.map((call) => call.action)).toEqual(['Seek']);
            expect(calls[0].body).toBe(
                soapEnvelope(
                    'Seek',
                    '<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>0:09:00</Target>'
                )
            );
            const refused = fakePost({}, { Seek: 500 });
            await expect(createDlnaControl(EDENWOOD_CONTROL, refused.post).seek(60)).rejects.toThrow(
                'dlna-Seek-500'
            );
        });

        it('didlLite with a transport stream: video/mpeg, its DLNA.ORG_OP=11 flags and its size, the length kept', () => {
            const didl = didlLite('http://192.168.1.28:5000/audio-relay/t1/film.ts', {
                title: 'F',
                episode: false,
                durationSeconds: 600,
                transportStream: { sizeBytes: 33_390_000 },
            });
            expect(didl).toContain(
                `<res protocolInfo="http-get:*:video/mpeg:${DLNA_TS_FEATURES}" size="33390000" duration="0:10:00.000">`
            );
            expect(didl).not.toContain('video/mp4');
            expect(DLNA_TS_FEATURES).toContain('DLNA.ORG_OP=11');
        });
    });

    describe('httpSoapPost', () => {
        it('gives the status and the text of any answer, a 500 too', async () => {
            const url = await fakeTv(() => ({ status: 500 }));
            await expect(httpSoapPost(url, 'Stop', '<x/>', 1000)).resolves.toEqual({
                status: 500,
                text: '<s:Fault/>',
            });
            expect(seen.map((request) => [request.action, request.body])).toEqual([['Stop', '<x/>']]);
        });
    });
});
