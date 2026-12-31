/**
 * 3R-FIREBASE-ECOUTE-DIRECT (Hugo, 7 Dec 2026 at 22:54, « C et B »): the
 * Realtime Database's event stream over REST, from the PC's main process and
 * from the page of the phone's app (the mobile app, 5.1)
 * (https://firebase.google.com/docs/database/rest/retrieve-data, « Streaming
 * from the REST API »): `GET <place>.json?auth=<id token>` with
 * `Accept: text/event-stream`; the server answers with `put`, `patch`,
 * `keep-alive`, `cancel` and `auth_revoked` events, each one an `event:`
 * line, a `data:` line (JSON) and a blank line.
 *
 * Not through `FirebaseRestClient`'s requests: their exchange bounds the
 * whole body (15 s), and a stream stays open for hours. The same address
 * rules (`serviceUrl`: https, or plain http to this PC), the same keys
 * (`firebaseKey`), the same token renewal (`fresh`, `refresh`). Never
 * throws: each failure ends the stream through `onEnd`, with a code made of
 * words only — never an address or a token.
 */
import { firebaseKey } from './firebase-key';
import {
    FirebaseBackupError,
    FirebaseRestClient,
    isExpiredToken,
    serviceUrl,
    statusCode,
    type FirebaseClientOptions,
    type FirebaseErrorCode,
    type FirebaseProjectConfig,
    type FirebaseSession,
} from './firebase-rest-client';

/**
 * Why a stream ended: `null`, the server closed it; `expired`, its token is
 * to renew; otherwise the error's code (`offline`, `denied`…).
 */
export type FirebaseStreamEnd = FirebaseErrorCode | 'expired' | null;

export interface FirebaseStreamHandlers {
    /** One event: its name and its `data` text (JSON). */
    readonly onEvent: (event: string, data: string) => void;
    /** Once, unless `close()` came first. */
    readonly onEnd: (end: FirebaseStreamEnd) => void;
}

export interface FirebaseStream {
    /** Closes it now; neither `onEvent` nor `onEnd` is called after. */
    close(): void;
}

/** What the backup's listening asks of Firebase. */
export interface BackupListenClient {
    /** The stream of `path` (segments as given to `firebaseKey`). */
    open(
        session: FirebaseSession,
        path: readonly string[],
        handlers: FirebaseStreamHandlers
    ): FirebaseStream;
    fresh(session: FirebaseSession): Promise<FirebaseSession>;
    refresh(session: FirebaseSession): Promise<FirebaseSession>;
}

export class FirebaseStreamClient implements BackupListenClient {
    private readonly databaseUrl: string;
    private readonly rest: FirebaseRestClient;
    private readonly send: typeof fetch;

    constructor(
        config: FirebaseProjectConfig,
        options: FirebaseClientOptions = {}
    ) {
        this.databaseUrl = config.databaseUrl;
        this.rest = new FirebaseRestClient(config, options);
        this.send = options.fetch ?? fetch;
    }

    fresh(session: FirebaseSession): Promise<FirebaseSession> {
        return this.rest.fresh(session);
    }

    refresh(session: FirebaseSession): Promise<FirebaseSession> {
        return this.rest.refresh(session);
    }

    open(
        session: FirebaseSession,
        path: readonly string[],
        handlers: FirebaseStreamHandlers
    ): FirebaseStream {
        const abort = new AbortController();
        let over = false;
        const end = (why: FirebaseStreamEnd): void => {
            if (over) return;
            over = true;
            abort.abort();
            handlers.onEnd(why);
        };
        const onEvent = (event: string, data: string): void => {
            if (!over) handlers.onEvent(event, data);
        };
        this.read(session, path, abort.signal, onEvent).then(end, () =>
            end('offline')
        );
        return {
            close: () => {
                if (over) return;
                over = true;
                abort.abort();
            },
        };
    }

    private async read(
        session: FirebaseSession,
        path: readonly string[],
        signal: AbortSignal,
        onEvent: (event: string, data: string) => void
    ): Promise<FirebaseStreamEnd> {
        let url: string;
        try {
            const where = path
                .map((segment) => encodeURIComponent(firebaseKey(segment)))
                .join('/');
            const auth = encodeURIComponent(session.idToken);
            url = `${serviceUrl(this.databaseUrl)}/${where}.json?auth=${auth}`;
        } catch (error) {
            return error instanceof FirebaseBackupError
                ? error.code
                : 'not-configured';
        }
        // Its own name: a page's `fetch` refuses to be called on an object.
        const { send } = this;
        let response: Response;
        try {
            response = await send(url, {
                headers: { accept: 'text/event-stream' },
                signal,
            });
        } catch {
            // Dropped on purpose: undici's error may quote `?auth=`.
            return 'offline';
        }
        if (response.status < 200 || response.status >= 300) {
            const text = await response.text().catch(() => '');
            return response.status === 401 && isExpiredToken(text)
                ? 'expired'
                : statusCode(response.status);
        }
        const type = response.headers.get('content-type') ?? '';
        const body = response.body;
        if (body === null || !/text\/event-stream/i.test(type)) {
            await body?.cancel().catch(() => undefined);
            return 'bad-response';
        }
        const reader = body.getReader();
        // Closed: the body let go too, whatever the `fetch` does of `signal`.
        const cancel = (): void => void reader.cancel().catch(() => undefined);
        if (signal.aborted) cancel();
        else signal.addEventListener('abort', cancel, { once: true });
        const parser = new EventStreamParser(onEvent);
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) return null;
                parser.push(value);
            }
        } catch {
            return 'offline';
        }
    }
}

/**
 * The `text/event-stream` format (WHATWG HTML, « Server-sent events »): lines
 * ended by `\r\n`, `\n` or `\r`, cut anywhere between two chunks; `event:`
 * names the event, each `data:` adds a line, a blank line dispatches, a
 * line starting with `:` is a comment.
 */
export class EventStreamParser {
    private readonly decoder = new TextDecoder();
    private rest = '';
    private afterCr = false;
    private event = '';
    private data: string[] = [];

    constructor(
        private readonly onEvent: (event: string, data: string) => void
    ) {}

    push(chunk: Uint8Array): void {
        let text = this.decoder.decode(chunk, { stream: true });
        if (text === '') return;
        // A `\r\n` cut between two chunks is one line end.
        if (this.afterCr && text.startsWith('\n')) text = text.slice(1);
        this.afterCr = text.endsWith('\r');
        const lines = (this.rest + text).split(/\r\n|\r|\n/);
        this.rest = lines.pop() ?? '';
        for (const line of lines) this.line(line);
    }

    private line(line: string): void {
        if (line === '') {
            this.dispatch();
            return;
        }
        if (line.startsWith(':')) return;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') this.event = value;
        else if (field === 'data') this.data.push(value);
    }

    private dispatch(): void {
        const event = this.event === '' ? 'message' : this.event;
        const data = this.data;
        this.event = '';
        this.data = [];
        if (data.length > 0) this.onEvent(event, data.join('\n'));
    }
}
