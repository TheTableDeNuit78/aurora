import { EventEmitter } from 'node:events';
import type { RemoteInfo, Socket } from 'node:dgram';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CAST_TEST_DEVICES_ENV } from './cast-discovery';
import {
    buildSsdpSearch,
    discoverDlnaDevices,
    DLNA_TEST_DEVICES_ENV,
    dlnaTestDevices,
    parseRendererDescription,
    ssdpRendererLocation,
} from './dlna-discovery';

/**
 * The search for the DLNA TVs (C273 a), tried with a fake socket and an
 * injected `fetchText` — or a description served on 127.0.0.1 — never the
 * home network nor a real TV (Hugo, 30 Nov. 2026 at 18:28).
 */

const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';
const MEDIA_SERVER = 'urn:schemas-upnp-org:device:MediaServer:1';
const EDENWOOD_LOCATION = 'http://192.168.1.198:18400/MediaServer/rendererdevicedesc.xml';
const EDENWOOD_UDN = 'uuid:3c9f0e2a-5b1d-4e7f-9a20-6d8c1b2e4f70';
const EDENWOOD = {
    id: `dlna:${EDENWOOD_UDN}`,
    name: 'TV Chambre',
    model: 'Renderer 1.0',
    host: '192.168.1.198',
    controlUrl: 'http://192.168.1.198:18400/upnp/control/mingusavtr',
};
const SALON_LOCATION = 'http://192.168.1.60:49152/description.xml';
const SALON_UDN = 'uuid:aa11bb22-cc33-dd44-ee55-ff6600778899';
const RINFO: RemoteInfo = { address: '192.168.1.198', family: 'IPv4', port: 1900, size: 0 };

interface RendererOptions {
    readonly name?: string;
    readonly udn?: string;
    readonly deviceType?: string;
    readonly urlBase?: string;
    readonly avTransport?: boolean;
}

/**
 * A description like the Edenwood's (read on 1 Dec. 2026 at 14:18; only
 * these fields count). RenderingControl comes first: the AVTransport is
 * searched, not the first service taken.
 */
function rendererXml(options: RendererOptions = {}): string {
    const {
        name = 'TV Chambre',
        udn = EDENWOOD_UDN,
        deviceType = RENDERER,
        urlBase,
        avTransport = true,
    } = options;
    const service = (type: string, control: string) =>
        '<service>\r\n' +
        `<serviceType>urn:schemas-upnp-org:service:${type}</serviceType>\r\n` +
        `<serviceId>urn:upnp-org:serviceId:${type.split(':')[0]}</serviceId>\r\n` +
        `<controlURL>${control}</controlURL>\r\n` +
        '</service>\r\n';
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
        '<root xmlns="urn:schemas-upnp-org:device-1-0">\r\n' +
        '<specVersion><major>1</major><minor>0</minor></specVersion>\r\n' +
        (urlBase ? `<URLBase>${urlBase}</URLBase>\r\n` : '') +
        '<device>\r\n' +
        `<deviceType>${deviceType}</deviceType>\r\n` +
        `<friendlyName>${name}</friendlyName>\r\n` +
        '<manufacturer>SmartTV</manufacturer>\r\n' +
        '<modelName>Renderer 1.0</modelName>\r\n' +
        `<UDN>${udn}</UDN>\r\n` +
        '<serviceList>\r\n' +
        service('RenderingControl:1', '/upnp/control/mingusrcr') +
        (avTransport ? service('AVTransport:1', '/upnp/control/mingusavtr') : '') +
        '</serviceList>\r\n' +
        '</device>\r\n' +
        '</root>\r\n'
    );
}

/** A TV's answer to the M-SEARCH, its headers as a TV writes them. */
function ssdpAnswer(st: string, location: string): string {
    return [
        'HTTP/1.1 200 OK',
        'CACHE-CONTROL: max-age=1800',
        'EXT:',
        `LOCATION: ${location}`,
        'SERVER: Linux/4.19 UPnP/1.0 DLNADOC/1.50',
        `ST: ${st}`,
        `USN: ${EDENWOOD_UDN}::${st}`,
        '',
        '',
    ].join('\r\n');
}

/**
 * The network answers the question: one packet, at once — so an answer never
 * races the `waitMs` timer, even on a busy machine.
 */
function answer(socket: EventEmitter, text: string): void {
    socket.emit('message', Buffer.from(text), RINFO);
}

/**
 * A fake udp socket (the model: `cast-discovery.spec.ts`): notes each
 * interface set and each packet sent, in order; `onSend` is the network.
 */
function fakeSocket(onSend: (socket: EventEmitter) => void = () => undefined, failInterface = '') {
    const calls: string[] = [];
    const packets: Buffer[] = [];
    const socket = Object.assign(new EventEmitter(), {
        bind: (_port: number, ready: () => void) => setImmediate(ready),
        setMulticastInterface: (address: string) => {
            calls.push(`if ${address}`);
            if (address === failInterface) throw new Error('EADDRNOTAVAIL');
        },
        send: (packet: Buffer, port: number, host: string) => {
            calls.push(`${host}:${port}`);
            packets.push(packet);
            onSend(socket);
        },
        close: jest.fn(),
    });
    return { socket, calls, packets, createSocket: () => socket as unknown as Socket };
}

let descriptionServer: Server | null = null;

afterEach(async () => {
    const tv = descriptionServer;
    descriptionServer = null;
    if (!tv) return;
    tv.closeAllConnections();
    await new Promise<void>((resolve) => tv.close(() => resolve()));
});

describe('dlna-discovery (C273 a)', () => {
    describe('dlnaTestDevices — the fake TVs of an essay', () => {
        it('AURORA_DLNA_TEST_DEVICES: a JSON list of {name, controlUrl} gives its devices', () => {
            expect(DLNA_TEST_DEVICES_ENV).toBe('AURORA_DLNA_TEST_DEVICES');
            const list = [
                { name: 'Fausse télé DLNA', controlUrl: 'http://127.0.0.1:18400/upnp/control/avt' },
                { name: 'Sans adresse' },
                { controlUrl: 'http://127.0.0.1:18401/avt', model: 'Edenwood' },
            ];
            const expected = [
                {
                    id: 'dlna:test-0',
                    name: 'Fausse télé DLNA',
                    model: 'Test',
                    host: '127.0.0.1',
                    controlUrl: 'http://127.0.0.1:18400/upnp/control/avt',
                },
                {
                    id: 'dlna:test-1',
                    name: 'Test DLNA 2',
                    model: 'Edenwood',
                    host: '127.0.0.1',
                    controlUrl: 'http://127.0.0.1:18401/avt',
                },
            ];
            expect(dlnaTestDevices({ [DLNA_TEST_DEVICES_ENV]: JSON.stringify(list) })).toEqual(expected);
            // With the Cast list too, the DLNA list is the one given.
            expect(
                dlnaTestDevices({
                    [DLNA_TEST_DEVICES_ENV]: JSON.stringify(list),
                    [CAST_TEST_DEVICES_ENV]: '[{"name":"Fausse télé","host":"127.0.0.1","port":18009}]',
                })
            ).toEqual(expected);
        });

        it('AURORA_CAST_TEST_DEVICES alone gives [] (a Cast essay never looks for a real DLNA TV)', () => {
            expect(
                dlnaTestDevices({
                    [CAST_TEST_DEVICES_ENV]: '[{"name":"Fausse télé","host":"127.0.0.1","port":18009}]',
                })
            ).toEqual([]);
        });

        it('an entry whose address does not read is skipped: the others stay', () => {
            const list = [
                { name: 'Cassée', controlUrl: 'pas une adresse' },
                { name: 'Bonne', controlUrl: 'http://127.0.0.1:18400/avt' },
            ];
            expect(dlnaTestDevices({ [DLNA_TEST_DEVICES_ENV]: JSON.stringify(list) })).toEqual([
                {
                    id: 'dlna:test-0',
                    name: 'Bonne',
                    model: 'Test',
                    host: '127.0.0.1',
                    controlUrl: 'http://127.0.0.1:18400/avt',
                },
            ]);
        });

        it('a broken list gives []; nothing gives null', () => {
            expect(dlnaTestDevices({ [DLNA_TEST_DEVICES_ENV]: '{oops' })).toEqual([]);
            expect(dlnaTestDevices({ [DLNA_TEST_DEVICES_ENV]: '{"name":"pas une liste"}' })).toEqual([]);
            expect(dlnaTestDevices({})).toBeNull();
            expect(dlnaTestDevices({ [DLNA_TEST_DEVICES_ENV]: '' })).toBeNull();
        });
    });

    describe('the SSDP question and answers', () => {
        it('buildSsdpSearch asks for a MediaRenderer, MX 1', () => {
            expect(buildSsdpSearch().toString('utf8')).toBe(
                'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\n' +
                    'MAN: "ssdp:discover"\r\nMX: 1\r\n' +
                    'ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n'
            );
        });

        it('a MediaRenderer answer gives its LOCATION', () => {
            expect(ssdpRendererLocation(ssdpAnswer(RENDERER, EDENWOOD_LOCATION))).toBe(EDENWOOD_LOCATION);
        });

        it('headers in lower case, with \\r\\n, and spaces around the values', () => {
            const lower = ssdpAnswer(RENDERER, EDENWOOD_LOCATION).replace(/^([A-Z-]+):/gm, (head) =>
                head.toLowerCase()
            );
            expect(lower).toContain('\r\nlocation: http://');
            expect(lower).toContain('\r\nst: urn:');
            expect(ssdpRendererLocation(lower)).toBe(EDENWOOD_LOCATION);
            expect(
                ssdpRendererLocation(
                    `HTTP/1.1 200 OK\r\nST:${RENDERER}\r\nLOCATION:\t${EDENWOOD_LOCATION}  \r\n\r\n`
                )
            ).toBe(EDENWOOD_LOCATION);
        });

        it('a NOTIFY of a MediaRenderer (NT) gives its LOCATION too', () => {
            const notify = [
                'NOTIFY * HTTP/1.1',
                'HOST: 239.255.255.250:1900',
                `NT: ${RENDERER}`,
                'NTS: ssdp:alive',
                `LOCATION: ${EDENWOOD_LOCATION}`,
                '',
                '',
            ].join('\r\n');
            expect(ssdpRendererLocation(notify)).toBe(EDENWOOD_LOCATION);
        });

        it('another type (MediaServer), no LOCATION or one that is not http → null', () => {
            expect(ssdpRendererLocation(ssdpAnswer(MEDIA_SERVER, EDENWOOD_LOCATION))).toBeNull();
            expect(ssdpRendererLocation(ssdpAnswer('upnp:rootdevice', EDENWOOD_LOCATION))).toBeNull();
            expect(ssdpRendererLocation(`HTTP/1.1 200 OK\r\nST: ${RENDERER}\r\n\r\n`)).toBeNull();
            expect(ssdpRendererLocation(ssdpAnswer(RENDERER, '/MediaServer/rendererdevicedesc.xml'))).toBeNull();
        });
    });

    describe('parseRendererDescription — the TV description', () => {
        it('the Edenwood: TV Chambre, its AVTransport control address', () => {
            expect(parseRendererDescription(rendererXml(), EDENWOOD_LOCATION)).toEqual(EDENWOOD);
        });

        it('a URLBase, when present, is the base of the control address', () => {
            expect(
                parseRendererDescription(
                    rendererXml({ urlBase: 'http://192.168.1.198:49200/base/' }),
                    EDENWOOD_LOCATION
                )
            ).toEqual({ ...EDENWOOD, controlUrl: 'http://192.168.1.198:49200/upnp/control/mingusavtr' });
        });

        it('a description without AVTransport → null', () => {
            expect(parseRendererDescription(rendererXml({ avTransport: false }), EDENWOOD_LOCATION)).toBeNull();
        });

        it('a description of another type (MediaServer) → null, even with an AVTransport', () => {
            expect(
                parseRendererDescription(rendererXml({ deviceType: MEDIA_SERVER }), EDENWOOD_LOCATION)
            ).toBeNull();
            expect(parseRendererDescription('<html>404</html>', EDENWOOD_LOCATION)).toBeNull();
        });

        it('&amp; in the name → &, unescaped once', () => {
            expect(
                parseRendererDescription(rendererXml({ name: 'Chambre d&apos;Hugo &amp; Léa' }), EDENWOOD_LOCATION)
                    ?.name
            ).toBe("Chambre d'Hugo & Léa");
            expect(
                parseRendererDescription(rendererXml({ name: 'A &amp;lt; B' }), EDENWOOD_LOCATION)?.name
            ).toBe('A &lt; B');
        });

        it('without UDN nor name, the address stands in', () => {
            expect(parseRendererDescription(rendererXml({ name: '', udn: '' }), EDENWOOD_LOCATION)).toEqual({
                ...EDENWOOD,
                id: 'dlna:192.168.1.198',
                name: '192.168.1.198',
            });
        });
    });

    describe('discoverDlnaDevices', () => {
        it('with test devices — DLNA or Cast — never opens a socket (never a real TV)', async () => {
            // Even if the code changed, a fake socket: the real network is never asked.
            const createSocket = jest.fn(fakeSocket().createSocket);
            const fetchText = jest.fn();
            const deps = { createSocket, interfaces: () => [] as string[], fetchText };
            const fake = { name: 'Fausse télé DLNA', controlUrl: 'http://127.0.0.1:18400/upnp/control/avt' };
            await expect(
                discoverDlnaDevices(20, { [DLNA_TEST_DEVICES_ENV]: JSON.stringify([fake]) }, deps)
            ).resolves.toEqual([
                { id: 'dlna:test-0', name: 'Fausse télé DLNA', model: 'Test', host: '127.0.0.1', controlUrl: fake.controlUrl },
            ]);
            await expect(
                discoverDlnaDevices(
                    20,
                    { [CAST_TEST_DEVICES_ENV]: '[{"name":"Fausse télé","host":"127.0.0.1","port":18009}]' },
                    deps
                )
            ).resolves.toEqual([]);
            await expect(discoverDlnaDevices(20, { [DLNA_TEST_DEVICES_ENV]: '{oops' }, deps)).resolves.toEqual([]);
            expect(createSocket).not.toHaveBeenCalled();
            expect(fetchText).not.toHaveBeenCalled();
        });

        it('asks on each interface, twice, with the M-SEARCH for a MediaRenderer', async () => {
            const fake = fakeSocket();
            const devices = await discoverDlnaDevices(60, {}, {
                createSocket: fake.createSocket,
                interfaces: () => ['192.168.1.20', '10.0.0.5'],
                fetchText: jest.fn(),
            });
            expect(devices).toEqual([]);
            expect(fake.calls).toEqual([
                'if 192.168.1.20',
                '239.255.255.250:1900',
                'if 10.0.0.5',
                '239.255.255.250:1900',
                'if 192.168.1.20',
                '239.255.255.250:1900',
                'if 10.0.0.5',
                '239.255.255.250:1900',
            ]);
            for (const packet of fake.packets) {
                expect(packet.equals(buildSsdpSearch())).toBe(true);
            }
            expect(fake.socket.close).toHaveBeenCalledTimes(1);
        });

        it('an interface that cannot send: the others still ask, nothing thrown', async () => {
            const fake = fakeSocket(() => undefined, '10.0.0.5');
            await expect(
                discoverDlnaDevices(60, {}, {
                    createSocket: fake.createSocket,
                    interfaces: () => ['10.0.0.5', '192.168.1.20'],
                    fetchText: jest.fn(),
                })
            ).resolves.toEqual([]);
            expect(fake.calls).toEqual([
                'if 10.0.0.5',
                'if 192.168.1.20',
                '239.255.255.250:1900',
                'if 10.0.0.5',
                'if 192.168.1.20',
                '239.255.255.250:1900',
            ]);
        });

        it('two answers of the same TV: its description read once, the TV returned once', async () => {
            const fake = fakeSocket((socket) => {
                answer(socket, ssdpAnswer(RENDERER, EDENWOOD_LOCATION));
                answer(socket, ssdpAnswer(RENDERER, EDENWOOD_LOCATION));
                // Another type of device is never read.
                answer(socket, ssdpAnswer(MEDIA_SERVER, 'http://192.168.1.198:18400/MediaServer/serverdesc.xml'));
            });
            const fetchText = jest.fn((url: string) => Promise.resolve(url && rendererXml()));
            const devices = await discoverDlnaDevices(60, {}, {
                createSocket: fake.createSocket,
                interfaces: () => ['192.168.1.20'],
                fetchText,
            });
            expect(fetchText.mock.calls.map(([url]) => url)).toEqual([EDENWOOD_LOCATION]);
            expect(devices).toEqual([EDENWOOD]);
            expect(fake.socket.close).toHaveBeenCalledTimes(1);
        });

        it('the same TV at two addresses (one UDN): returned once', async () => {
            const second = 'http://192.168.1.199:18400/MediaServer/rendererdevicedesc.xml';
            const fake = fakeSocket((socket) => {
                answer(socket, ssdpAnswer(RENDERER, EDENWOOD_LOCATION));
                answer(socket, ssdpAnswer(RENDERER, second));
            });
            const fetchText = jest.fn((url: string) => Promise.resolve(url && rendererXml()));
            const devices = await discoverDlnaDevices(60, {}, {
                createSocket: fake.createSocket,
                interfaces: () => ['192.168.1.20'],
                fetchText,
            });
            expect(new Set(fetchText.mock.calls.map(([url]) => url))).toEqual(new Set([EDENWOOD_LOCATION, second]));
            expect(devices).toHaveLength(1);
            expect(devices[0].id).toBe(EDENWOOD.id);
        });

        it('a description that fails does not stop the others', async () => {
            const broken = 'http://192.168.1.70:8080/desc.xml';
            const fake = fakeSocket((socket) => {
                answer(socket, ssdpAnswer(RENDERER, EDENWOOD_LOCATION));
                answer(socket, ssdpAnswer(RENDERER, SALON_LOCATION));
                answer(socket, ssdpAnswer(RENDERER, broken));
            });
            const fetchText = jest.fn((url: string) => {
                if (url === EDENWOOD_LOCATION) return Promise.reject(new Error('ECONNRESET'));
                if (url === broken) return Promise.resolve('<html>pas une fiche</html>');
                return Promise.resolve(rendererXml({ name: 'TV Salon', udn: SALON_UDN }));
            });
            const devices = await discoverDlnaDevices(60, {}, {
                createSocket: fake.createSocket,
                interfaces: () => ['192.168.1.20'],
                fetchText,
            });
            expect(new Set(fetchText.mock.calls.map(([url]) => url))).toEqual(
                new Set([EDENWOOD_LOCATION, SALON_LOCATION, broken])
            );
            expect(devices).toEqual([
                {
                    id: `dlna:${SALON_UDN}`,
                    name: 'TV Salon',
                    model: 'Renderer 1.0',
                    host: '192.168.1.60',
                    controlUrl: 'http://192.168.1.60:49152/upnp/control/mingusavtr',
                },
            ]);
        });

        it('a socket error ends the search with what was found, and never throws', async () => {
            const fake = fakeSocket((socket) => {
                answer(socket, ssdpAnswer(RENDERER, EDENWOOD_LOCATION));
                socket.emit('error', new Error('ENETDOWN'));
                // The search is over at the error: a TV after it is not read.
                answer(socket, ssdpAnswer(RENDERER, SALON_LOCATION));
            });
            const fetchText = jest.fn((url: string) => Promise.resolve(url && rendererXml()));
            await expect(
                discoverDlnaDevices(60, {}, {
                    createSocket: fake.createSocket,
                    interfaces: () => ['192.168.1.20'],
                    fetchText,
                })
            ).resolves.toEqual([EDENWOOD]);
            expect(fetchText.mock.calls.map(([url]) => url)).toEqual([EDENWOOD_LOCATION]);
            expect(fake.socket.close).toHaveBeenCalledTimes(1);
            // One question only: the second ask never came after the error.
            expect(fake.calls).toEqual(['if 192.168.1.20', '239.255.255.250:1900']);
        });

        it('a socket that cannot be created gives [] without throwing', async () => {
            const fetchText = jest.fn();
            await expect(
                discoverDlnaDevices(60, {}, {
                    createSocket: () => {
                        throw new Error('EPERM');
                    },
                    interfaces: () => ['192.168.1.20'],
                    fetchText,
                })
            ).resolves.toEqual([]);
            expect(fetchText).not.toHaveBeenCalled();
        });

        it('a socket whose bind throws at once gives [] without throwing', async () => {
            const fake = fakeSocket();
            Object.assign(fake.socket, {
                bind: () => {
                    throw new Error('EACCES');
                },
            });
            await expect(
                discoverDlnaDevices(60, {}, {
                    createSocket: fake.createSocket,
                    interfaces: () => ['192.168.1.20'],
                    fetchText: jest.fn(),
                })
            ).resolves.toEqual([]);
            expect(fake.socket.close).toHaveBeenCalledTimes(1);
        });

        it('reads each description over http — here a fake TV on 127.0.0.1', async () => {
            const asked: string[] = [];
            const tv = createServer((req, res) => {
                asked.push(`${req.method} ${req.url}`);
                res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"' });
                res.end(rendererXml());
            });
            descriptionServer = tv;
            await new Promise<void>((resolve) => tv.listen(0, '127.0.0.1', resolve));
            const { port } = tv.address() as AddressInfo;
            const location = `http://127.0.0.1:${port}/MediaServer/rendererdevicedesc.xml`;
            const fake = fakeSocket((socket) => {
                answer(socket, ssdpAnswer(RENDERER, location));
                answer(socket, ssdpAnswer(RENDERER, location));
            });
            const devices = await discoverDlnaDevices(60, {}, {
                createSocket: fake.createSocket,
                interfaces: () => ['127.0.0.1'],
            });
            expect(devices).toEqual([
                {
                    id: `dlna:${EDENWOOD_UDN}`,
                    name: 'TV Chambre',
                    model: 'Renderer 1.0',
                    host: '127.0.0.1',
                    controlUrl: `http://127.0.0.1:${port}/upnp/control/mingusavtr`,
                },
            ]);
            expect(asked).toEqual(['GET /MediaServer/rendererdevicedesc.xml']);
        });
    });
});
