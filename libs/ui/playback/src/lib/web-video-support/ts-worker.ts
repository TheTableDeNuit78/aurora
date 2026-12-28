import { Injectable } from '@angular/core';
import { workerScript } from './worker-script';

/** How long the worker waits for the next `.ts` once nothing uses it. */
export const TS_WORKER_KEPT_MS = 5_000;

/** As mpegts.js asks for a stream (`fetch-stream-loader.js`). */
export const AS_MPEGTS_ASKS: RequestInit = {
    mode: 'cors',
    cache: 'default',
    referrerPolicy: 'no-referrer-when-downgrade',
};

/** The header by which mpegts.js's request tells its engine in the worker. */
const ENGINE = 'x-ts-engine';

/**
 * Pieces of a stream (64 KB at most each) the worker may have before it took
 * any: a past programme comes far faster than it plays, and would fill the
 * memory.
 */
const PIECES_AHEAD = 8;

/** What mpegts.js says to its worker (`transmuxer.js`). */
interface Said {
    readonly cmd: string;
    readonly param?: unknown;
}

type SentHeaders = readonly [string, string][];

/** A request of the page for an engine of the worker. */
interface Stream {
    readonly cut: AbortController;
    readonly answer: Promise<Response>;
    /** How many pieces the worker may still be sent. */
    room: number;
    /** Reads on, once there is room again. */
    goesOn: (() => void) | null;
}

/**
 * One engine's end of the worker: what mpegts.js takes for a `Worker` of its
 * own. It passes its words on, and keeps to the page what is the page's: the
 * requests, made here, and cut here as mpegts.js stops, before the worker has
 * heard of it — the account may have room for one stream only.
 */
export class TsEngineWorker {
    private hears: ((event: MessageEvent) => void) | null = null;
    private url = '';
    /**
     * Asked as mpegts.js starts, without waiting for the worker: what the
     * button's press asked for already is given then (`TsAhead`).
     */
    private first: Stream | null = null;
    /** Each stream the worker reads, by the number it gave it. */
    private readonly streams = new Map<number, Stream>();

    constructor(
        private readonly name: string,
        private readonly port: MessagePort,
        private readonly gone: () => void
    ) {
        port.onmessage = (event) => this.told(event);
    }

    addEventListener(
        _type: 'message',
        hears: (event: MessageEvent) => void
    ): void {
        this.hears = hears;
    }

    postMessage({ cmd, param }: Said): void {
        if (cmd === 'start') this.first = this.ask(this.url);
        const over = cmd === 'destroy';
        if (over || cmd === 'stop') this.cutAll();
        this.port.postMessage({
            cmd,
            param: cmd === 'init' ? this.own(param) : param,
        });
        if (!over) return;
        // What the worker still says is nobody's.
        this.port.onmessage = null;
        this.gone();
    }

    /** mpegts.js's settings for the worker: they name this engine. */
    private own(param: unknown): unknown {
        const [source, config] = param as [
            { url: string },
            { headers?: Record<string, string> },
        ];
        this.url = source.url;
        const headers = { ...config.headers, [ENGINE]: this.name };
        // This very object cannot be sent.
        return [source, { ...config, headers, worker: undefined }];
    }

    private ask(url: string, headers?: SentHeaders): Stream {
        const cut = new AbortController();
        const answer = self.fetch(url, {
            ...AS_MPEGTS_ASKS,
            ...(headers?.length && { headers: [...headers] }),
            signal: cut.signal,
        });
        // Cut before the worker asked for it, nobody would hear of it.
        answer.catch(() => undefined);
        return { cut, answer, room: PIECES_AHEAD, goesOn: null };
    }

    private told(event: MessageEvent): void {
        const { msg, stream, url, headers } = event.data;
        const read = this.streams.get(stream);
        if (msg === 'ask') void this.read(stream, url, headers);
        else if (msg === 'took') {
            if (!read) return;
            read.room++;
            read.goesOn?.();
        } else if (msg === 'cut') this.cut(read);
        else this.hears?.(event);
    }

    /** Reads a stream for the worker, which mpegts.js asked for there. */
    private async read(
        stream: number,
        url: string,
        headers: SentHeaders
    ): Promise<void> {
        const first = headers.length ? null : this.first;
        if (first) this.first = null;
        const asked = first ?? this.ask(url, headers);
        this.streams.set(stream, asked);
        const tell = (cmd: string, told = {}, moved: Transferable[] = []) =>
            this.port.postMessage({ cmd, stream, ...told }, moved);
        try {
            const answer = await asked.answer;
            const { ok, status, statusText } = answer;
            const length = answer.headers.get('Content-Length');
            tell('answered', {
                ok,
                status,
                statusText,
                length,
                url: answer.url,
            });
            // Refused: nothing reads what comes with it.
            if (!ok) return asked.cut.abort();
            const body = answer.body as ReadableStream<Uint8Array<ArrayBuffer>>;
            const reader = body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) return tell('ended');
                tell('bytes', { bytes: value }, [value.buffer]);
                if (--asked.room > 0) continue;
                await new Promise<void>((goesOn) => (asked.goesOn = goesOn));
                asked.goesOn = null;
            }
        } catch (error) {
            if (asked.cut.signal.aborted) return;
            // An `Error` keeps its message alone on its way to a worker.
            const { message, code } = error as DOMException;
            tell('failed', { message, code });
        } finally {
            this.streams.delete(stream);
        }
    }

    /** Its requests end here, at once. */
    cutAll(): void {
        this.cut(this.first);
        this.first = null;
        this.streams.forEach((stream) => this.cut(stream));
    }

    private cut(stream: Stream | null | undefined): void {
        stream?.cut.abort();
        stream?.goesOn?.();
    }
}

/**
 * C702 (Hugo, 28 Dec 2026): mpegts.js cuts a `.ts` up off the UI thread, as
 * hls.js does a channel's pieces (`HlsWorkerHandover`). Its own `enableWorker`
 * would not do: it starts a cold worker for each channel, and asks for the
 * stream from there, beside the one the button's press asked for already.
 *
 * One worker for all, warm from a `.ts` to the next, and a port of it for each
 * engine. The page keeps the requests ({@link TsEngineWorker}); the other half
 * is `apps/web/src/assets/ts.worker.js`.
 */
@Injectable({ providedIn: 'root' })
export class TsWorker {
    private worker: Worker | null = null;
    /** It did not start here, or broke: the page does the work, as before. */
    private broken = false;
    /** Those using it, each with what to do without it. */
    private readonly engines = new Map<TsEngineWorker, () => void>();
    private last = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;

    /** An engine is coming: the worker reads mpegts.js meanwhile. */
    warm(): void {
        if (this.start()) this.rest();
    }

    /**
     * The settings of an engine of mpegts.js that uses it; null: it does
     * without. `failed`: it has to, the worker is no more.
     */
    settings(
        failed: () => void
    ): { enableWorker: true; worker: TsEngineWorker } | null {
        const worker = this.start();
        if (!worker) return null;
        clearTimeout(this.timer);
        const { port1, port2 } = new MessageChannel();
        const name = `${++this.last}`;
        const engine = new TsEngineWorker(name, port1, () => {
            this.engines.delete(engine);
            this.rest();
        });
        this.engines.set(engine, failed);
        worker.postMessage({ engine: name }, [port2]);
        return { enableWorker: true, worker: engine };
    }

    private start(): Worker | null {
        if (this.worker || this.broken || typeof Worker === 'undefined')
            return this.worker;
        const script = workerScript('ts.worker.js');
        if (!script) return null;
        try {
            this.worker = new Worker(script);
            this.worker.onerror = () => this.breaks();
        } catch {
            this.broken = true;
        }
        return this.worker;
    }

    /** Nothing uses it: it ends, unless another `.ts` follows soon. */
    private rest(): void {
        clearTimeout(this.timer);
        if (this.engines.size) return;
        this.timer = setTimeout(() => this.end(), TS_WORKER_KEPT_MS);
    }

    private end(): void {
        clearTimeout(this.timer);
        this.worker?.terminate();
        this.worker = null;
    }

    private breaks(): void {
        this.broken = true;
        this.end();
        const failed = [...this.engines];
        this.engines.clear();
        for (const [engine, engineFails] of failed) {
            // Nobody reads its stream any more, and the account may have one
            // place, asked for before a film goes on.
            engine.cutAll();
            engineFails();
        }
    }
}
