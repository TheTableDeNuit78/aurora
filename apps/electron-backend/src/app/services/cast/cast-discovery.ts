import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/**
 * Finds the Google Cast devices of the home network (C228 d) — reading only.
 *
 * Hugo, 30 Nov 2026 at 18:28: « tu peux voir si elle est allume ect mais
 * nenvoie rien ». The search asks the mDNS group (224.0.0.251:5353) who
 * offers `_googlecast._tcp`, as VLC's « Rendu » menu does; nothing is ever
 * sent to a device here. The question leaves from a port of our own
 * (« legacy unicast », RFC 6762 § 6.7: the answer comes back to it), not
 * from 5353, which Windows' own mDNS service may hold: the first search of
 * the 5th window, bound to 5353, saw nothing at 18:24 and 21:07, while this
 * way found Hugo's Freebox Player Pop at 22:11
 * (`notes/fenetre-1-30nov/tele/chercher-pop.cjs`).
 */

export interface CastDevice {
    /** The device's own id (TXT `id`), else its address. */
    readonly id: string;
    /** The name the user gave it (TXT `fn`), e.g. « Freebox Player POP ». */
    readonly name: string;
    /** Its model (TXT `md`). */
    readonly model: string;
    readonly host: string;
    readonly port: number;
}

/**
 * Devices given by an essay (`AURORA_CAST_TEST_DEVICES`, a JSON list of
 * `{name, host, port}`): the fake TV on this PC. With it set, the network is
 * never asked — an essay can never reach Hugo's real TV.
 */
export const CAST_TEST_DEVICES_ENV = 'AURORA_CAST_TEST_DEVICES';

export function castTestDevices(
    env: Record<string, string | undefined>
): CastDevice[] | null {
    const raw = env[CAST_TEST_DEVICES_ENV];
    if (!raw) return null;
    try {
        const list = JSON.parse(raw) as Array<Partial<CastDevice>>;
        return list
            .filter((entry) => entry && typeof entry.host === 'string')
            .map((entry, index) => ({
                id: entry.id ?? `test-${index}`,
                name: entry.name ?? `Test TV ${index + 1}`,
                model: entry.model ?? 'Test',
                host: entry.host as string,
                port: Number(entry.port) || 8009,
            }));
    } catch {
        // A broken list still never opens the network.
        return [];
    }
}

interface DnsRecord {
    name: string;
    type: number;
    ptr?: string;
    port?: number;
    target?: string;
    txt?: string[];
    ip?: string;
}

const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 } as const;
export const CAST_SERVICE = '_googlecast._tcp.local';

function readName(buffer: Buffer, start: number): { name: string; end: number } {
    const labels: string[] = [];
    let offset = start;
    let end = -1;
    for (let guard = 0; guard < 128; guard++) {
        const length = buffer[offset];
        if (length === undefined) break;
        if (length === 0) {
            if (end < 0) end = offset + 1;
            break;
        }
        if ((length & 0xc0) === 0xc0) {
            if (end < 0) end = offset + 2;
            offset = ((length & 0x3f) << 8) | buffer[offset + 1];
            continue;
        }
        labels.push(buffer.toString('utf8', offset + 1, offset + 1 + length));
        offset += 1 + length;
    }
    return { name: labels.join('.'), end: end < 0 ? offset : end };
}

/** Every answer, authority and additional record of one mDNS packet. */
export function parseDnsRecords(buffer: Buffer): DnsRecord[] {
    const questions = buffer.readUInt16BE(4);
    const count =
        buffer.readUInt16BE(6) + buffer.readUInt16BE(8) + buffer.readUInt16BE(10);
    let offset = 12;
    for (let i = 0; i < questions; i++) offset = readName(buffer, offset).end + 4;
    const records: DnsRecord[] = [];
    for (let i = 0; i < count; i++) {
        const head = readName(buffer, offset);
        offset = head.end;
        const type = buffer.readUInt16BE(offset);
        const length = buffer.readUInt16BE(offset + 8);
        const data = offset + 10;
        if (data + length > buffer.length) break;
        const record: DnsRecord = { name: head.name, type };
        if (type === TYPE.PTR) record.ptr = readName(buffer, data).name;
        else if (type === TYPE.SRV) {
            record.port = buffer.readUInt16BE(data + 4);
            record.target = readName(buffer, data + 6).name;
        } else if (type === TYPE.TXT) {
            record.txt = [];
            let position = data;
            while (position < data + length) {
                const size = buffer[position];
                record.txt.push(
                    buffer.toString('utf8', position + 1, position + 1 + size)
                );
                position += 1 + size;
            }
        } else if (type === TYPE.A && length === 4) {
            record.ip = [...buffer.subarray(data, data + 4)].join('.');
        }
        records.push(record);
        offset = data + length;
    }
    return records;
}

/** The PTR question for one service (QU bit off: answered to our port). */
export function buildCastQuery(id: number): Buffer {
    return Buffer.concat([
        Buffer.from([id >> 8, id & 0xff, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
        ...CAST_SERVICE.split('.').map((label) =>
            Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])
        ),
        Buffer.from([0, 0, TYPE.PTR, 0, 1]),
    ]);
}

/**
 * The Cast devices one packet describes. `from` is the sender's address: a
 * device answers for itself, so it stands in when no A record came.
 */
export function castDevicesFromRecords(
    records: readonly DnsRecord[],
    from: string
): CastDevice[] {
    const instances = records
        .filter((r) => r.type === TYPE.PTR && r.name === CAST_SERVICE && r.ptr)
        .map((r) => r.ptr as string);
    const devices: CastDevice[] = [];
    for (const instance of new Set(instances)) {
        const srv = records.find((r) => r.type === TYPE.SRV && r.name === instance);
        const txt = records.find((r) => r.type === TYPE.TXT && r.name === instance)
            ?.txt ?? [];
        const field = (key: string) =>
            txt.find((entry) => entry.startsWith(`${key}=`))?.slice(key.length + 1) ??
            '';
        const address =
            records.find(
                (r) => r.type === TYPE.A && srv?.target && r.name === srv.target
            )?.ip ?? from;
        devices.push({
            id: field('id') || address,
            name: field('fn') || instance.split('.')[0],
            model: field('md'),
            host: address,
            port: srv?.port ?? 8009,
        });
    }
    return devices;
}

export interface CastDiscoveryDeps {
    readonly createSocket?: () => Socket;
    readonly interfaces?: () => string[];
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

/**
 * Once a TV answered, the others of the house are waited this long more: the
 * TVs answer the same question together (Hugo, 1 Dec. 2026 at 13:38: « que le
 * film ou la série se démarre vite » — no more 2.5 s for one TV).
 */
export const CAST_DISCOVERY_SETTLE_MS = 400;

/**
 * Asks twice (a device may miss the first question), listens until the
 * TVs answered (`settleMs` after the first one) or `waitMs` at most, and
 * returns each device once. Never throws: no network gives no device.
 */
export function discoverCastDevices(
    waitMs = 2500,
    env: Record<string, string | undefined> = process.env,
    deps: CastDiscoveryDeps = {},
    settleMs = CAST_DISCOVERY_SETTLE_MS
): Promise<CastDevice[]> {
    const given = castTestDevices(env);
    if (given) return Promise.resolve(given);
    return new Promise((resolve) => {
        const found = new Map<string, CastDevice>();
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
            resolve([...found.values()]);
        };
        socket.on('error', finish);
        let settling = false;
        socket.on('message', (packet: Buffer, info: RemoteInfo) => {
            try {
                for (const device of castDevicesFromRecords(
                    parseDnsRecords(packet),
                    info.address
                )) {
                    found.set(device.id, device);
                }
            } catch {
                // An unreadable answer from another device: ignored.
            }
            if (found.size > 0 && !settling) {
                settling = true;
                setTimeout(finish, settleMs);
            }
        });
        socket.bind(0, () => {
            const ask = () => {
                for (const address of deps.interfaces?.() ??
                    privateIpv4Addresses()) {
                    try {
                        socket.setMulticastInterface(address);
                        socket.send(buildCastQuery(0x1c28), 5353, '224.0.0.251');
                    } catch {
                        // An interface that cannot send: the others still ask.
                    }
                }
            };
            ask();
            setTimeout(() => !done && ask(), Math.min(1500, waitMs / 2));
            setTimeout(finish, waitMs);
        });
    });
}
