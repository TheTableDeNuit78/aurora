/*
 * C702: mpegts.js cuts a `.ts` up here (a past programme, or a channel refused
 * in its usual format), off the thread that draws the page. The page keeps the
 * request: the account may have room for one stream only, and what the
 * button's press asked for already is there. Its other half, with what the two
 * say to each other: `libs/ui/playback/src/lib/web-video-support/ts-worker.ts`.
 *
 * One worker for all, a port for each engine: what an engine just left still
 * says never reaches the next one.
 */
importScripts('mpegts.js');

(() => {
    /** The header by which mpegts.js's request tells its engine. */
    const ENGINE = 'x-ts-engine';
    /** Each engine's own `fetch`, by its name. */
    const engines = new Map();

    /** mpegts.js knows no other door. */
    self.fetch = (url, { headers, signal }) =>
        engines.get(headers.get(ENGINE))(
            url,
            [...headers].filter(([name]) => name !== ENGINE),
            signal
        );

    /** A stream the page reads for its engine, as `fetch` would answer it. */
    function ask(port, streams, stream, { url, headers, signal }) {
        return new Promise((answer, refuse) => {
            /** What came and mpegts.js has not read; its read that waits. */
            let came = [];
            let waits = null;
            const serve = () => {
                if (!waits || !came.length) return;
                const { resolve, reject } = waits;
                const { bytes, error } = came.shift();
                waits = null;
                if (error) return reject(error);
                // The page reads only so far ahead of it.
                if (bytes) port.postMessage({ msg: 'took', stream });
                resolve({ done: !bytes, value: bytes });
            };
            const comes = (piece) => {
                came.push(piece);
                serve();
            };
            const fails = (error) => {
                refuse(error);
                comes({ error });
            };
            const read = () =>
                new Promise((resolve, reject) => {
                    waits = { resolve, reject };
                    serve();
                });
            const cancel = () => Promise.resolve();

            streams.set(stream, ({ cmd, ...told }) => {
                if (cmd === 'bytes') return comes(told);
                if (cmd === 'answered')
                    return answer({
                        ...told,
                        // The one mpegts.js reads.
                        headers: { get: () => told.length },
                        body: { cancel, getReader: () => ({ read, cancel }) },
                    });
                streams.delete(stream);
                if (cmd === 'ended') return comes({});
                // Its message and its code are how a cut is known.
                const { message, code } = told;
                fails(Object.assign(new Error(message), { code }));
            });
            signal.addEventListener('abort', () => {
                if (!streams.delete(stream)) return;
                port.postMessage({ msg: 'cut', stream });
                came = [];
                fails(new Error('cut'));
            });
            port.postMessage({ msg: 'ask', stream, url, headers });
        });
    }

    self.addEventListener('message', ({ data: { engine }, ports: [port] }) => {
        /** What the page tells of each stream asked, by its number. */
        const streams = new Map();
        let last = 0;
        engines.set(engine, (url, headers, signal) =>
            ask(port, streams, ++last, { url, headers, signal })
        );
        new self.mpegts.TransmuxingWorker(port);
        // After mpegts.js's own: it has destroyed its engine by then.
        port.addEventListener('message', ({ data }) => {
            const told = streams.get(data.stream);
            if (told) told(data);
            if (data.cmd !== 'destroy') return;
            engines.delete(engine);
            port.close();
        });
        port.start();
    });
})();
