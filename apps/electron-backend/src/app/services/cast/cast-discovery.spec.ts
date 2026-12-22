import { EventEmitter } from 'node:events';
import type { Socket } from 'node:dgram';
import {
    buildCastQuery,
    CAST_TEST_DEVICES_ENV,
    castDevicesFromRecords,
    castTestDevices,
    discoverCastDevices,
    parseDnsRecords,
} from './cast-discovery';

function name(text: string): Buffer {
    return Buffer.concat([
        ...text
            .split('.')
            .map((label) =>
                Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])
            ),
        Buffer.from([0]),
    ]);
}

function record(owner: Buffer, type: number, data: Buffer): Buffer {
    const head = Buffer.alloc(10);
    head.writeUInt16BE(type, 0);
    head.writeUInt16BE(0x8001, 2); // IN, cache flush
    head.writeUInt32BE(120, 4);
    head.writeUInt16BE(data.length, 8);
    return Buffer.concat([owner, head, data]);
}

function txt(entries: string[]): Buffer {
    return Buffer.concat(
        entries.map((entry) =>
            Buffer.concat([Buffer.from([Buffer.byteLength(entry)]), Buffer.from(entry)])
        )
    );
}

/**
 * The answer a TV gives, as the Freebox Player Pop gave it at 22:11 (the
 * names changed): PTR in the answers, SRV, TXT and A in the additionals; the
 * SRV's owner is written as a pointer to the PTR's target (DNS compression).
 */
function tvAnswer(withA = true): Buffer {
    const instance = 'Freebox-Player-POP-abc123._googlecast._tcp.local';
    const header = Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, withA ? 3 : 2]);
    const ptrOwner = name('_googlecast._tcp.local');
    const ptr = record(ptrOwner, 12, name(instance));
    // The PTR's data (the instance name) starts after header, owner, 10 bytes.
    const instanceOffset = header.length + ptrOwner.length + 10;
    const pointer = Buffer.from([0xc0 | (instanceOffset >> 8), instanceOffset & 0xff]);
    const srvData = Buffer.concat([
        Buffer.from([0, 0, 0, 0, 0x1f, 0x49]), // priority, weight, port 8009
        name('abc123.local'),
    ]);
    const parts = [
        header,
        ptr,
        record(pointer, 33, srvData),
        record(
            name(instance),
            16,
            txt(['id=abc123', 'md=Freebox Player POP', 'fn=Salon', 'ca=465413'])
        ),
    ];
    if (withA) parts.push(record(name('abc123.local'), 1, Buffer.from([192, 168, 1, 50])));
    return Buffer.concat(parts);
}

describe('cast-discovery (C228 d)', () => {
    it('asks for _googlecast._tcp.local, PTR, class IN', () => {
        const query = buildCastQuery(0x1c28);
        expect(query.readUInt16BE(4)).toBe(1); // one question
        expect(query.subarray(12).equals(
            Buffer.concat([name('_googlecast._tcp.local'), Buffer.from([0, 12, 0, 1])])
        )).toBe(true);
    });

    it('reads a TV from its answer: name, model, address, port', () => {
        expect(castDevicesFromRecords(parseDnsRecords(tvAnswer()), '192.168.1.99')).toEqual([
            {
                id: 'abc123',
                name: 'Salon',
                model: 'Freebox Player POP',
                host: '192.168.1.50',
                port: 8009,
            },
        ]);
    });

    it('takes the sender address when the answer has no A record', () => {
        const [device] = castDevicesFromRecords(
            parseDnsRecords(tvAnswer(false)),
            '192.168.1.167'
        );
        expect(device.host).toBe('192.168.1.167');
    });

    it('with test devices given, never opens the network (never the real TV)', async () => {
        const createSocket = jest.fn();
        const env = {
            [CAST_TEST_DEVICES_ENV]: JSON.stringify([
                { name: 'Fausse télé', host: '127.0.0.1', port: 18009 },
            ]),
        };
        const devices = await discoverCastDevices(10, env, {
            createSocket: createSocket as unknown as () => Socket,
        });
        expect(createSocket).not.toHaveBeenCalled();
        expect(devices).toEqual([
            { id: 'test-0', name: 'Fausse télé', model: 'Test', host: '127.0.0.1', port: 18009 },
        ]);
        // A broken list opens nothing either.
        expect(castTestDevices({ [CAST_TEST_DEVICES_ENV]: '{oops' })).toEqual([]);
    });

    it('asks on each interface, twice, and returns each TV once', async () => {
        const sent: string[] = [];
        const socket = Object.assign(new EventEmitter(), {
            bind: (_port: number, ready: () => void) => setImmediate(ready),
            setMulticastInterface: (address: string) => sent.push(`if ${address}`),
            send: (packet: Buffer, port: number, host: string) => {
                sent.push(`${host}:${port}`);
                // The TV answers both questions: still one device.
                setImmediate(() =>
                    socket.emit('message', tvAnswer(), { address: '192.168.1.50' })
                );
            },
            close: jest.fn(),
        });
        const devices = await discoverCastDevices(60, {}, {
            createSocket: () => socket as unknown as Socket,
            interfaces: () => ['192.168.1.20'],
        });
        expect(sent).toEqual([
            'if 192.168.1.20',
            '224.0.0.251:5353',
            'if 192.168.1.20',
            '224.0.0.251:5353',
        ]);
        expect(devices.map((d) => d.name)).toEqual(['Salon']);
        expect(socket.close).toHaveBeenCalled();
    });

    it('ends settleMs after the first TV answered, not at waitMs (Hugo, 1 Dec. 2026 at 13:38: « se démarre vite »)', async () => {
        const socket = Object.assign(new EventEmitter(), {
            bind: (_port: number, ready: () => void) => setImmediate(ready),
            setMulticastInterface: jest.fn(),
            send: jest.fn(() =>
                setImmediate(() => socket.emit('message', tvAnswer(), { address: '192.168.1.50' }))
            ),
            close: jest.fn(),
        });
        const started = Date.now();
        const devices = await discoverCastDevices(
            5000,
            {},
            { createSocket: () => socket as unknown as Socket, interfaces: () => ['192.168.1.20'] },
            30
        );
        expect(devices.map((d) => d.name)).toEqual(['Salon']);
        // 5 s was the ceiling; the TV answered at once, so the search ended ~30 ms later.
        expect(Date.now() - started).toBeLessThan(1000);
        expect(socket.close).toHaveBeenCalled();
    });

    it('with no TV answering, it still waits waitMs (a slow TV is not missed)', async () => {
        const socket = Object.assign(new EventEmitter(), {
            bind: (_port: number, ready: () => void) => setImmediate(ready),
            setMulticastInterface: jest.fn(),
            send: jest.fn(),
            close: jest.fn(),
        });
        const started = Date.now();
        await expect(
            discoverCastDevices(
                120,
                {},
                { createSocket: () => socket as unknown as Socket, interfaces: () => ['192.168.1.20'] },
                5
            )
        ).resolves.toEqual([]);
        expect(Date.now() - started).toBeGreaterThanOrEqual(110);
    });

    it('a socket error ends the search without throwing', async () => {
        const socket = Object.assign(new EventEmitter(), {
            bind: () => setImmediate(() => socket.emit('error', new Error('EACCES'))),
            close: jest.fn(),
        });
        await expect(
            discoverCastDevices(5000, {}, { createSocket: () => socket as unknown as Socket })
        ).resolves.toEqual([]);
    });
});
