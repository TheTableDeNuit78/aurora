/**
 * The fake Cast TV as a program (C228 d), for the Electron e2e and for the
 * case tried in the exe: a TLS server like a TV's port 8009 that answers as
 * Google's Default Media Receiver (`FakeCastReceiver`), and a small HTTP door
 * the essay drives. Hugo's real TV never receives anything from an essay
 * (30 Nov 2026 at 18:28: « il faut rien envoye a la tele »): this program only
 * listens on 127.0.0.1, and the app finds it through `AURORA_CAST_TEST_DEVICES`
 * — the network is never searched then.
 *
 * Run from the workspace root: `node --import tsx <this file>`.
 * - `FAKE_CAST_TV_PORT` / `FAKE_CAST_TV_CONTROL_PORT`: the ports (0: any free one).
 * - `FAKE_CAST_TV_CLOCK=1`: the film moves on one second each second while it
 *   plays, as on a real TV (the e2e moves it itself, by the door).
 * - `FAKE_CAST_TV_CERT_DIR`: where `provider-test.{key,pem}` are (the test
 *   certificate of the web backend, by default).
 * Prints `fake-cast-tv ready tls=<port> control=<port>` once both listen.
 *
 * The door: GET /state; POST /advance?seconds=N, /finish (the stream ended),
 * /remote-stop (« stop » on the TV's remote), /fail-next-load, /quit.
 */
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createServer as createTlsServer, type TLSSocket } from 'node:tls';
import { FakeCastReceiver, type FakeCastLoad } from './fake-cast-receiver';

interface LoadSeen extends FakeCastLoad {
    /**
     * Bytes 4-8 of what the stream sent first: `ftyp` for an MP4. For an HLS
     * list, its `init.mp4`'s, once the segment it starts in read as `moof`.
     */
    head: string | null;
    /** An HLS list's whole length (its EXTINF summed), or null. */
    listSeconds: number | null;
    error: string | null;
}

const HLS_TYPE = 'application/x-mpegURL';

const certDir =
    process.env['FAKE_CAST_TV_CERT_DIR'] ??
    join(process.cwd(), 'apps/web-backend/src/app/testing');
const loads: LoadSeen[] = [];
let socket: TLSSocket | null = null;
let connections = 0;

const tv = new FakeCastReceiver((data) => {
    socket?.write(data);
});

/** The TV reads the start of what it was given, as a real one would. */
async function readHead(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok || !response.body) return `http ${response.status}`;
        const reader = response.body.getReader();
        let bytes = Buffer.alloc(0);
        while (bytes.length < 4096) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes = Buffer.concat([bytes, Buffer.from(value)]);
        }
        return bytes.subarray(4, 8).toString('latin1');
    } finally {
        clearTimeout(timer);
        controller.abort();
    }
}

/**
 * An HLS list read as a player reads it (C275 b): the list, its `init.mp4`,
 * then the segment the LOAD starts in. `ftyp` once all three read right.
 */
async function readList(seen: LoadSeen): Promise<string> {
    const answer = await fetch(seen.contentId, {
        signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) return `list http ${answer.status}`;
    const lines = (await answer.text()).split('\n');
    if (lines[0] !== '#EXTM3U') return 'not an HLS list';
    const map = /^#EXT-X-MAP:URI="([^"]+)"$/.exec(
        lines.find((line) => line.startsWith('#EXT-X-MAP:')) ?? ''
    );
    const segments: Array<{ from: number; uri: string }> = [];
    let total = 0;
    lines.forEach((line, at) => {
        if (!line.startsWith('#EXTINF:')) return;
        segments.push({ from: total, uri: lines[at + 1] ?? '' });
        total += Number.parseFloat(line.slice('#EXTINF:'.length));
    });
    seen.listSeconds = Math.round(total * 1000) / 1000;
    if (!map || segments.length === 0) return 'list without init or segment';
    const first = [...segments]
        .reverse()
        .find((segment) => segment.from <= seen.currentTime);
    const at = (uri: string) => new URL(uri, seen.contentId).toString();
    const init = await readHead(at(map[1]));
    const segment = await readHead(at((first ?? segments[0]).uri));
    return segment === 'moof' ? init : `segment ${segment}`;
}

tv.onLoad = (load) => {
    const seen: LoadSeen = {
        ...load,
        head: null,
        listSeconds: null,
        error: null,
    };
    loads.push(seen);
    const read =
        load.contentType === HLS_TYPE
            ? readList(seen)
            : readHead(load.contentId);
    read.then(
        (head) => {
            seen.head = head;
        },
        (error: unknown) => {
            seen.error = String(error);
        }
    );
};

const tls = createTlsServer(
    {
        key: readFileSync(join(certDir, 'provider-test.key')),
        cert: readFileSync(join(certDir, 'provider-test.pem')),
    },
    (incoming) => {
        socket = incoming;
        connections += 1;
        incoming.on('data', (chunk: Buffer) => tv.receive(chunk));
        incoming.on('error', () => undefined);
        incoming.on('close', () => {
            if (socket === incoming) socket = null;
        });
    }
);

const clock =
    process.env['FAKE_CAST_TV_CLOCK'] === '1'
        ? setInterval(() => tv.advance(1), 1000)
        : null;

const door = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const answer = (status: number, body: unknown) => {
        response
            .writeHead(status, { 'content-type': 'application/json' })
            .end(JSON.stringify(body));
    };
    if (request.method === 'GET' && url.pathname === '/state') {
        answer(200, {
            connected: socket !== null,
            connections,
            playerState: tv.playerState,
            time: tv.time,
            loads,
            received: tv.received,
        });
        return;
    }
    if (request.method !== 'POST') {
        answer(404, { error: 'unknown' });
        return;
    }
    switch (url.pathname) {
        case '/advance':
            tv.advance(Number(url.searchParams.get('seconds') ?? '1'));
            break;
        case '/finish':
            tv.finish();
            break;
        case '/remote-stop':
            tv.stopFromRemote();
            break;
        case '/fail-next-load':
            tv.failNextLoad = true;
            break;
        case '/quit':
            answer(200, { ok: true });
            if (clock) clearInterval(clock);
            socket?.destroy();
            tls.close();
            door.close();
            door.closeAllConnections();
            return;
        default:
            answer(404, { error: 'unknown' });
            return;
    }
    answer(200, { ok: true, time: tv.time, playerState: tv.playerState });
});

const listen = (
    server: { listen: (port: number, host: string, done: () => void) => void },
    port: string | undefined
) =>
    new Promise<void>((resolve) =>
        server.listen(Number(port ?? '0'), '127.0.0.1', resolve)
    );

void Promise.all([
    listen(tls, process.env['FAKE_CAST_TV_PORT']),
    listen(door, process.env['FAKE_CAST_TV_CONTROL_PORT']),
]).then(() => {
    const tlsPort = (tls.address() as AddressInfo).port;
    const doorPort = (door.address() as AddressInfo).port;
    process.stdout.write(
        `fake-cast-tv ready tls=${tlsPort} control=${doorPort}\n`
    );
});
