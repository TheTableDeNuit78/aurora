import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { xtreamMockServer } from '../electron-test-fixtures';

/** Delay, in ms, per Xtream `action` (`get_live_streams`, `get_series`…). */
export type XtreamActionDelays = Partial<Record<string, number>>;

export interface SlowXtreamPortal {
    /** The server URL to give the account instead of the mock's. */
    readonly origin: string;
    /** Changes the delays for the requests that arrive from now on. */
    setDelays(delays: XtreamActionDelays): void;
    /**
     * How many requests for that `action` arrived, held or answered — counted
     * on arrival, before the delay (3B-COMPTE-NEUF-DL-E2E).
     */
    asked(action: string): number;
    close(): Promise<void>;
}

/**
 * Forwards to the Xtream mock, holding each request for its action's delay.
 * Aurora's loading screen only shows a load that outlasts 450 ms (proposal
 * N2), and the local mock answers sooner: a slow provider is how a test
 * gets to see it.
 */
export async function startSlowXtreamPortal(
    initialDelays: XtreamActionDelays = {}
): Promise<SlowXtreamPortal> {
    let delays = { ...initialDelays };
    const arrived = new Map<string, number>();
    const upstream = new URL(xtreamMockServer);
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const action = url.searchParams.get('action') ?? '';
        arrived.set(action, (arrived.get(action) ?? 0) + 1);
        setTimeout(() => {
            const forwarded = forwardRequest(
                {
                    headers: { ...request.headers, host: upstream.host },
                    hostname: upstream.hostname,
                    method: request.method,
                    path: request.url,
                    port: upstream.port,
                },
                (answer) => {
                    response.writeHead(answer.statusCode ?? 502, answer.headers);
                    answer.pipe(response);
                }
            );
            forwarded.on('error', () => response.destroy());
            forwarded.end();
        }, delays[action] ?? 0);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        setDelays: (next) => {
            delays = { ...next };
        },
        asked: (action) => arrived.get(action) ?? 0,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}
