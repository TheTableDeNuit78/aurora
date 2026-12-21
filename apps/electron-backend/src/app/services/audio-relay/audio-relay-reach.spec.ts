import { EventEmitter } from 'node:events';
import { createServer, type Server } from 'node:net';
import {
    reachSource,
    reachTarget,
    RELAY_REACH_TIMEOUT_MS,
    type ReachSocket,
} from './audio-relay-reach';

/** A socket that answers what the test says, when it says. */
class FakeSocket extends EventEmitter implements ReachSocket {
    destroyed = false;
    destroy(): this {
        this.destroyed = true;
        return this;
    }
}

const refused = () =>
    Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

describe('reachTarget', () => {
    it.each([
        ['http://panel.example/movie/u/p/1.mkv', 'panel.example', 80],
        ['https://panel.example/movie/u/p/1.mkv', 'panel.example', 443],
        ['http://panel.example:8080/movie/u/p/1.mkv', 'panel.example', 8080],
        ['http://[::1]:8080/movie/u/p/1.mkv', '::1', 8080],
        ['http://192.168.1.20/live/1.ts', '192.168.1.20', 80],
    ])('%s connects to %s:%d', (url, host, port) => {
        expect(reachTarget(url)).toEqual({ host, port });
    });

    it.each([
        ['not a url'],
        ['ftp://panel.example/1.mkv'],
        ['file:///C:/film.mkv'],
    ])('%s: nothing to connect to', (url) => {
        expect(reachTarget(url)).toBeNull();
    });
});

describe('reachSource', () => {
    // A proxy of the machine running the tests would turn every case below
    // into `unknown`: each test starts without one.
    let proxyBefore: string | undefined;
    beforeEach(() => {
        proxyBefore = process.env['http_proxy'];
        delete process.env['http_proxy'];
    });
    afterEach(() => {
        if (proxyBefore === undefined) delete process.env['http_proxy'];
        else process.env['http_proxy'] = proxyBefore;
    });

    it('a refusal: never, and the socket is let go', async () => {
        const socket = new FakeSocket();
        const opened: [number, string][] = [];
        const reach = reachSource('http://panel.example:8080/movie/u/p/1.mkv', {
            open: (port, host) => {
                opened.push([port, host]);
                return socket;
            },
        });
        socket.emit('error', refused());
        await expect(reach).resolves.toBe('never');
        expect(opened).toEqual([[8080, 'panel.example']]);
        expect(socket.destroyed).toBe(true);
    });

    it('a name that leads nowhere: never', async () => {
        const socket = new FakeSocket();
        const reach = reachSource('http://gone.example/1.mkv', {
            open: () => socket,
        });
        socket.emit(
            'error',
            Object.assign(new Error('nope'), { code: 'ENOTFOUND' })
        );
        await expect(reach).resolves.toBe('never');
    });

    it('the server let the connection in: open, and the socket is closed at once (no place taken)', async () => {
        const socket = new FakeSocket();
        const reach = reachSource('http://panel.example/1.mkv', {
            open: () => socket,
        });
        socket.emit('connect');
        await expect(reach).resolves.toBe('open');
        expect(socket.destroyed).toBe(true);
    });

    it('a timeout or another error says nothing: unknown', async () => {
        const socket = new FakeSocket();
        const reach = reachSource('http://panel.example/1.mkv', {
            open: () => socket,
        });
        socket.emit(
            'error',
            Object.assign(new Error('slow'), { code: 'ETIMEDOUT' })
        );
        await expect(reach).resolves.toBe('unknown');
    });

    it('no answer in time: unknown, and the socket is let go', async () => {
        jest.useFakeTimers();
        try {
            const socket = new FakeSocket();
            const reach = reachSource('http://panel.example/1.mkv', {
                open: () => socket,
            });
            jest.advanceTimersByTime(RELAY_REACH_TIMEOUT_MS);
            await expect(reach).resolves.toBe('unknown');
            expect(socket.destroyed).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it('the first answer is the one kept', async () => {
        const socket = new FakeSocket();
        const reach = reachSource('http://panel.example/1.mkv', {
            open: () => socket,
        });
        socket.emit('connect');
        socket.emit('error', refused());
        await expect(reach).resolves.toBe('open');
    });

    it('a connection that cannot even start: unknown', async () => {
        const reach = reachSource('http://panel.example/1.mkv', {
            open: () => {
                throw new Error('bad options');
            },
        });
        await expect(reach).resolves.toBe('unknown');
    });

    it('a url without host or port: unknown, nothing opened', async () => {
        const open = jest.fn();
        await expect(reachSource('not a url', { open })).resolves.toBe(
            'unknown'
        );
        expect(open).not.toHaveBeenCalled();
    });

    it('ffmpeg goes through a proxy: unknown, the direct road is not tried', async () => {
        const open = jest.fn();
        await expect(
            reachSource('http://panel.example/1.mkv', {
                open,
                proxy: 'http://127.0.0.1:3128',
            })
        ).resolves.toBe('unknown');
        expect(open).not.toHaveBeenCalled();
    });

    it('the proxy is read from http_proxy when none is given', async () => {
        process.env['http_proxy'] = 'http://127.0.0.1:3128';
        const open = jest.fn();
        await expect(
            reachSource('http://panel.example/1.mkv', { open })
        ).resolves.toBe('unknown');
        expect(open).not.toHaveBeenCalled();
    });

    describe('on this PC, for real', () => {
        let server: Server | null = null;
        afterEach(() => {
            server?.close();
            server = null;
        });

        const listen = () =>
            new Promise<number>((resolve) => {
                server = createServer((socket) => socket.destroy());
                server.listen(0, '127.0.0.1', () => {
                    const address = server?.address();
                    resolve(
                        typeof address === 'object' && address
                            ? address.port
                            : 0
                    );
                });
            });

        it('a port that refuses is known in milliseconds, where ffmpeg waits 5.5 s', async () => {
            const port = await listen();
            await new Promise<void>((resolve) =>
                server?.close(() => resolve())
            );
            server = null;
            const started = Date.now();
            await expect(
                reachSource(`http://127.0.0.1:${port}/movie/1.mkv`)
            ).resolves.toBe('never');
            expect(Date.now() - started).toBeLessThan(1500);
        });

        it('a port that listens is open', async () => {
            const port = await listen();
            await expect(
                reachSource(`http://127.0.0.1:${port}/movie/1.mkv`)
            ).resolves.toBe('open');
        });
    });
});
