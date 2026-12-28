import { inject, Injectable } from '@angular/core';
import { HlsListAhead } from './hls-list-ahead';

/**
 * A press that started nothing: its stream is cut. Far sooner than a channel's
 * list (`HLS_LIST_KEPT_MS`), which holds no place of the account: the channel
 * goes on, and its provider would count two streams. A click's press is over
 * before.
 */
export const TS_KEPT_MS = 500;

/** As mpegts.js asks for a stream (`fetch-stream-loader.js`). */
const AS_MPEGTS_ASKS: RequestInit = {
    mode: 'cors',
    cache: 'default',
    referrerPolicy: 'no-referrer-when-downgrade',
};

interface TsAsked {
    readonly url: string;
    readonly cut: AbortController;
    /** Null: refused. */
    readonly answer: Promise<Response | null>;
}

/**
 * The same answer, `read` told of its bytes as mpegts.js takes them, until it
 * answers true: from then on nothing stands between the two.
 */
function readFirst(
    answer: Response,
    read: (bytes: Uint8Array) => boolean
): Response {
    const { body } = answer;
    if (!body) return answer;
    const usual = body.getReader.bind(
        body
    ) as () => ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>;
    const reads = () => {
        const reader = usual();
        const next = reader.read.bind(reader);
        reader.read = async () => {
            const taken = await next();
            if (taken.value && read(taken.value)) reader.read = next;
            return taken;
        };
        return reader;
    };
    body.getReader = reads as typeof body.getReader;
    return answer;
}

/**
 * 5-EMISSION-PASSEE-DEMARRE-F5: a past programme is a `.ts` stream, which
 * waits for its provider's first bytes. A click is told once the button is
 * released: as a channel's list ({@link HlsListAhead}), the stream is asked as
 * it goes down, and mpegts.js finds it on its way.
 *
 * Refused, maybe for the place the channel before still held, it is asked
 * again as always once that stopped: only that answer is the programme's own.
 */
@Injectable({ providedIn: 'root' })
export class TsAhead {
    private readonly lists = inject(HlsListAhead);
    /** The `.ts` engines there, each with a stream of its own. */
    private readonly engines = new Set<object>();
    private asked: TsAsked | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    /**
     * A `.ts` plays: a past programme, or a channel whose list was refused,
     * which its player says to nobody.
     */
    get plays(): boolean {
        return this.engines.size > 0;
    }

    /** The button is down on the programme at `url`. */
    ask(url: string): void {
        if (!this.lists.playerThere || this.asked?.url === url) return;
        // Two at once, on an account of one place, were never measured.
        if (this.plays) return;
        this.drop();
        const cut = new AbortController();
        const refused = (): null => {
            cut.abort();
            return null;
        };
        this.asked = {
            url,
            cut,
            answer: fetch(url, { ...AS_MPEGTS_ASKS, signal: cut.signal }).then(
                (response) => (response.ok ? response : refused()),
                refused
            ),
        };
        this.timer = setTimeout(() => this.drop(), TS_KEPT_MS);
    }

    /**
     * Loads `engine`, in which mpegts.js asks for `url`: the stream asked
     * already, if any, is its answer. Its own loader has no other door, and
     * keeps the rest (a cut, a long pause, a jump). `read` is told the bytes
     * of that stream before mpegts.js, until it answers true.
     */
    load(
        url: string,
        engine: { load(): unknown },
        read?: (bytes: Uint8Array) => boolean
    ): void {
        this.engines.add(engine);
        const asked = this.take(url);
        if (!asked && !read) {
            engine.load();
            return;
        }
        const usual = self.fetch;
        let taken = false;
        self.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
            if (taken || input !== url) return usual(input, init);
            taken = true;
            init?.signal?.addEventListener('abort', () => asked?.cut.abort());
            const answer = asked
                ? asked.answer.then((early) => early ?? usual(input, init))
                : usual(input, init);
            return read
                ? answer.then((response) => readFirst(response, read))
                : answer;
        };
        try {
            engine.load();
        } finally {
            self.fetch = usual;
            if (!taken) asked?.cut.abort();
        }
    }

    /** `engine` is gone, and its stream with it. */
    closes(engine: object): void {
        this.engines.delete(engine);
    }

    /** mpegts.js has the stream now, and its own time to wait for it. */
    private take(url: string): TsAsked | null {
        const asked = this.asked;
        if (asked?.url !== url) return null;
        clearTimeout(this.timer);
        this.asked = null;
        return asked;
    }

    private drop(): void {
        clearTimeout(this.timer);
        this.asked?.cut.abort();
        this.asked = null;
    }
}
