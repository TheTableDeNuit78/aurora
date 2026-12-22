import { createServer, type Server } from 'http';

/**
 * A local HTTP server for one media file, with byte ranges, as a player
 * fetches it. Moved out of the embedded MPV fixtures when that player left
 * the app (C318 c + C316 b, Hugo, 3 Dec 2026): the e2e that still use it
 * play their file in HTML5.
 */
export type LocalMediaServer = {
    close: () => Promise<void>;
    url: string;
};

async function listen(server: Server): Promise<void> {
    await new Promise<void>((resolvePromise, rejectPromise) => {
        const onError = (error: Error) => {
            server.off('listening', onListening);
            rejectPromise(error);
        };
        const onListening = () => {
            server.off('error', onError);
            resolvePromise();
        };

        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(0, '127.0.0.1');
    });
}

async function closeServer(server: Server): Promise<void> {
    await new Promise<void>((resolvePromise, rejectPromise) => {
        server.close((error) => {
            if (error) {
                rejectPromise(error);
                return;
            }
            resolvePromise();
        });
    });
}

export async function createLocalMediaServer(options: {
    body: Buffer;
    resourcePath: string;
    contentType: string;
}): Promise<LocalMediaServer> {
    const { body, resourcePath, contentType } = options;
    const server = createServer((request, response) => {
        const pathname = (request.url ?? '').split('?')[0];
        if (pathname !== resourcePath) {
            response.writeHead(404).end();
            return;
        }

        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
        if (!range) {
            response.writeHead(200, {
                'Accept-Ranges': 'bytes',
                'Content-Length': body.length,
                'Content-Type': contentType,
            });
            response.end(request.method === 'HEAD' ? undefined : body);
            return;
        }

        const start = Number(range[1]);
        const requestedEnd = range[2] ? Number(range[2]) : body.length - 1;
        const end = Math.min(requestedEnd, body.length - 1);
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start < 0 ||
            start > end ||
            start >= body.length
        ) {
            response.writeHead(416, {
                'Content-Range': `bytes */${body.length}`,
            });
            response.end();
            return;
        }

        response.writeHead(206, {
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${body.length}`,
            'Content-Type': contentType,
        });
        response.end(
            request.method === 'HEAD'
                ? undefined
                : body.subarray(start, end + 1)
        );
    });

    await listen(server);
    const address = server.address();
    if (!address || typeof address === 'string') {
        await closeServer(server);
        throw new Error('Unable to resolve the local media server address.');
    }

    return {
        close: () => closeServer(server),
        url: `http://127.0.0.1:${address.port}${resourcePath}`,
    };
}
