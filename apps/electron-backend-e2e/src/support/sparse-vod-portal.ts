import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { xtreamMockServer } from '../electron-test-fixtures';

/** A film whose bytes come only up to `heldFrom`, until `release()`. */
interface HeldFilm {
    readonly bytes: Buffer;
    readonly heldFrom: number;
}

/** A real HTTP portal: Electron's main-process API bypasses page.route(). */
export async function createSparseVodPortal(
    mode: 'catalog' | 'missing' | 'direct' | HeldFilm
) {
    const held = typeof mode === 'string' ? null : mode;
    const clip =
        held?.bytes ??
        readFileSync(
            join(
                __dirname,
                '../../../web-e2e/src/fixtures/playback/episode.webm'
            )
        );
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const mediaRequests: string[] = [];
    /** What each of them asked: its `Range`, or « whole ». */
    const mediaRanges: string[] = [];
    let origin = '';
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname.startsWith('/movie/')) {
            mediaRequests.push(incoming.pathname);
            mediaRanges.push(request.headers.range ?? 'whole');
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2]
                ? Math.min(Number(range[2]), clip.length - 1)
                : clip.length - 1;
            response.writeHead(range ? 206 : 200, {
                'content-type': 'video/webm',
                'accept-ranges': 'bytes',
                'content-length': end - start + 1,
                ...(range
                    ? {
                          'content-range': `bytes ${start}-${end}/${clip.length}`,
                      }
                    : {}),
            });
            let sent = start;
            // What is asked past the held place comes at once.
            if (held && start <= held.heldFrom) {
                response.flushHeaders();
                if (start < held.heldFrom) {
                    response.write(clip.subarray(start, held.heldFrom));
                }
                sent = held.heldFrom;
                await released;
            }
            response.end(clip.subarray(sent, end + 1));
            return;
        }
        const upstream = new URL(xtreamMockServer);
        upstream.pathname = incoming.pathname;
        upstream.search = incoming.search;
        try {
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            const body = await result.json();
            const action = incoming.searchParams.get('action');
            if (action === 'get_vod_info') {
                body.movie_data.container_extension = held ? 'webm' : null;
                body.movie_data.direct_source =
                    mode === 'direct'
                        ? `${origin}/movie/direct/${body.movie_data.stream_id}.mp4?fixture=1778`
                        : '';
            } else if (action === 'get_vod_streams') {
                for (const item of body) {
                    item.container_extension = held
                        ? 'webm'
                        : mode === 'catalog'
                          ? 'mp4'
                          : null;
                    item.direct_source = '';
                }
            }
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(JSON.stringify(body));
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture port');
    origin = `http://127.0.0.1:${address.port}`;
    return {
        origin,
        mediaRanges,
        mediaRequests,
        release,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}
