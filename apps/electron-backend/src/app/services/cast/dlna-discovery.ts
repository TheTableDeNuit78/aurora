import { createSocket, type Socket } from 'node:dgram';
import { get } from 'node:http';
import { networkInterfaces } from 'node:os';
import { CAST_TEST_DEVICES_ENV } from './cast-discovery';

/**
 * Finds the DLNA TVs of the home network (C273 a) — reading only: the
 * question « which media renderer is there? » (SSDP, 239.255.255.250:1900),
 * then each one's own description, the address it gives. Nothing is sent to
 * a TV here. Hugo's Edenwood « TV Chambre » answered it at 14:18 on 1 Dec.
 * 2026 (`notes/fenetre-1-1dec/tele-cast/fiche-edenwood.txt`).
 */

export interface DlnaDevice {
    /** `dlna:` and the device's UDN. */
    readonly id: string;
    /** The name its owner gave it (`friendlyName`), e.g. « TV Chambre ». */
    readonly name: string;
    readonly model: string;
    readonly host: string;
    /** Where its AVTransport commands go. */
    readonly controlUrl: string;
}

/**
 * Devices given by an essay (`AURORA_DLNA_TEST_DEVICES`, a JSON list of
 * `{name, controlUrl}`): a fake TV on this PC. With it — or with the fake
 * Cast TV of `AURORA_CAST_TEST_DEVICES` — the network is never asked: an
 * essay never reaches Hugo's real TVs.
 */
export const DLNA_TEST_DEVICES_ENV = 'AURORA_DLNA_TEST_DEVICES';

export function dlnaTestDevices(
    env: Record<string, string | undefined>
): DlnaDevice[] | null {
    const raw = env[DLNA_TEST_DEVICES_ENV];
    if (!raw) return env[CAST_TEST_DEVICES_ENV] ? [] : null;
    let list: Array<Partial<DlnaDevice>>;
    try {
        list = JSON.parse(raw) as Array<Partial<DlnaDevice>>;
    } catch {
        return [];
    }
    if (!Array.isArray(list)) return [];
    const devices: DlnaDevice[] = [];
    for (const entry of list) {
        if (!entry || typeof entry.controlUrl !== 'string') continue;
        let host: string;
        try {
            host = new URL(entry.controlUrl).hostname;
        } catch {
            continue; // an address that does not read: the others stay
        }
        const index = devices.length;
        devices.push({
            id: entry.id ?? `dlna:test-${index}`,
            name: entry.name ?? `Test DLNA ${index + 1}`,
            model: entry.model ?? 'Test',
            host,
            controlUrl: entry.controlUrl,
        });
    }
    return devices;
}

const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';

export function buildSsdpSearch(): Buffer {
    return Buffer.from(
        'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\n' +
            `MAN: "ssdp:discover"\r\nMX: 1\r\nST: ${RENDERER}\r\n\r\n`
    );
}

/** The description's address of a media renderer's answer, else null. */
export function ssdpRendererLocation(answer: string): string | null {
    const header = (name: string) =>
        new RegExp(`^${name}:[ \\t]*(.*?)[ \\t]*\\r?$`, 'im').exec(answer)?.[1] ?? '';
    if (!/MediaRenderer/i.test(header('ST') || header('NT'))) return null;
    const location = header('LOCATION');
    return /^https?:\/\//i.test(location) ? location : null;
}

function unescapeXml(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function tag(xml: string, name: string): string {
    const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
    return match ? unescapeXml(match[1].trim()) : '';
}

/** A media renderer's description (its XML), read at `location`. */
export function parseRendererDescription(
    xml: string,
    location: string
): DlnaDevice | null {
    if (!tag(xml, 'deviceType').includes('MediaRenderer')) return null;
    const service = (xml.match(/<service>[\s\S]*?<\/service>/g) ?? []).find(
        (block) => tag(block, 'serviceType').includes(':AVTransport:')
    );
    const control = service ? tag(service, 'controlURL') : '';
    if (!control) return null;
    try {
        const base = tag(xml, 'URLBase') || location;
        const controlUrl = new URL(control, base).toString();
        const host = new URL(location).hostname;
        return {
            id: `dlna:${tag(xml, 'UDN') || host}`,
            name: tag(xml, 'friendlyName') || host,
            model: tag(xml, 'modelName'),
            host,
            controlUrl,
        };
    } catch {
        return null;
    }
}

function fetchText(url: string, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const req = get(url, { timeout: timeoutMs }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
                text += chunk;
                if (text.length > 256_000) req.destroy(new Error('too-big'));
            });
            res.on('end', () => resolve(text));
            res.on('error', reject);
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', reject);
    });
}

export interface DlnaDiscoveryDeps {
    readonly createSocket?: () => Socket;
    readonly interfaces?: () => string[];
    readonly fetchText?: (url: string) => Promise<string>;
}

function privateIpv4Addresses(): string[] {
    return Object.values(networkInterfaces())
        .flat()
        .filter(
            (entry): entry is NonNullable<typeof entry> =>
                !!entry && entry.family === 'IPv4' && !entry.internal
        )
        .map((entry) => entry.address);
}

/** MX 1: every renderer answers within a second; a second ask at 400 ms. */
export const DLNA_DISCOVERY_WAIT_MS = 1500;

/**
 * Asks twice, and reads each renderer's description (2 s at most); ends
 * `settleMs` after the first TV is known, or at `waitMs` — as the Cast
 * search does, so the list of TVs opens as fast as before (Hugo, 1 Dec.
 * 2026 at 13:38: « se démarre vite »). Each device once; never throws: no
 * network, no device.
 */
export function discoverDlnaDevices(
    waitMs = DLNA_DISCOVERY_WAIT_MS,
    env: Record<string, string | undefined> = process.env,
    deps: DlnaDiscoveryDeps = {},
    settleMs = 400
): Promise<DlnaDevice[]> {
    const given = dlnaTestDevices(env);
    if (given) return Promise.resolve(given);
    const read = deps.fetchText ?? ((url: string) => fetchText(url, 2000));
    return new Promise((resolve) => {
        const found = new Map<string, DlnaDevice>();
        const asked = new Set<string>();
        const reading: Promise<void>[] = [];
        let socket: Socket;
        try {
            socket = deps.createSocket?.() ?? createSocket({ type: 'udp4' });
        } catch {
            resolve([]);
            return;
        }
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            try {
                socket.close();
            } catch {
                // already closed
            }
            void Promise.all(reading).then(() => resolve([...found.values()]));
        };
        socket.on('error', finish);
        socket.on('message', (packet: Buffer) => {
            const location = ssdpRendererLocation(packet.toString('utf8'));
            if (!location || asked.has(location) || done) return;
            asked.add(location);
            reading.push(
                read(location)
                    .then((xml) => {
                        const device = parseRendererDescription(xml, location);
                        if (!device) return;
                        if (found.size === 0) setTimeout(finish, settleMs);
                        found.set(device.id, device);
                    })
                    .catch(() => undefined)
            );
        });
        try {
            socket.bind(0, () => {
                const ask = () => {
                    for (const address of deps.interfaces?.() ??
                        privateIpv4Addresses()) {
                        try {
                            socket.setMulticastInterface(address);
                            socket.send(buildSsdpSearch(), 1900, '239.255.255.250');
                        } catch {
                            // An interface that cannot send: the others still ask.
                        }
                    }
                };
                ask();
                setTimeout(() => !done && ask(), Math.min(400, waitMs / 2));
                setTimeout(finish, waitMs);
            });
        } catch {
            finish(); // no port to listen on: no TV, never a throw
        }
    });
}
