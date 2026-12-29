import { EpgProgram } from '@iptvnator/shared/interfaces';

const CONCURRENT_REQUESTS = 2;
const REQUEST_PAUSE_MS = 200;
const CACHED_STREAMS = 256;
const SCHEDULE_TTL_MS = 5 * 60_000;

type FetchSchedule<T> = (options: {
    signal: AbortSignal;
    sessionId?: string;
    /** Called when the provider was not asked: the next read need not wait. */
    unpaced: () => void;
}) => Promise<T>;

interface PendingSchedule<T> {
    readonly work: Promise<T>;
    readonly abort: () => void;
    consumers: number;
}

/** One that waits for a slot, in its turn. */
interface WaitingSchedule {
    readonly id: string;
    /** A row of the guide: {@link XtreamGuideScheduleCache.orderRows} moves it. */
    readonly isRow: boolean;
    readonly wake: () => void;
}

function waitFor<T>(
    work: Promise<T>,
    signals: readonly AbortSignal[]
): Promise<T> {
    let abort!: (event: Event) => void;
    return new Promise<T>((resolve, reject) => {
        abort = (event) => reject((event.target as AbortSignal).reason);
        work.then(resolve, reject);
        const retired = signals.find((signal) => signal.aborted);
        if (retired) reject(retired.reason);
        else
            signals.forEach((signal) =>
                signal.addEventListener('abort', abort, { once: true })
            );
    }).finally(() =>
        signals.forEach((signal) => signal.removeEventListener('abort', abort))
    );
}

function keepLastOf(kept: Map<string, unknown>, count: number): void {
    for (const id of [...kept.keys()].slice(0, -count)) kept.delete(id);
}

/** The guide can scan an entire portal without retaining every schedule. */
export class XtreamGuideScheduleCache<T = EpgProgram[]> {
    private readonly cached = new Map<
        string,
        { value: T; expiresAt: number }
    >();
    /** Expected of those not answered yet: {@link last} alone shows them. */
    private foreseen = new Map<string, T>();
    private readonly pending = new Map<string, PendingSchedule<T>>();
    private readonly slots = new Set<Promise<void>>();
    /** First come, first served, but for {@link orderRows}. */
    private waiting: WaitingSchedule[] = [];
    private controller = new AbortController();

    constructor(
        private readonly cancelTransport: (sessionId: string) => void,
        private readonly worthKeeping: (value: T) => boolean = () => true
    ) {}

    clear(): void {
        this.stop();
        this.cached.clear();
        this.foreseen.clear();
    }

    /**
     * Ends what is being read, and keeps what was read: the guide opens again
     * on that. What was not worth keeping is asked again then.
     */
    stop(): void {
        this.controller.abort();
        for (const entry of this.pending.values()) entry.abort();
        this.controller = new AbortController();
        this.pending.clear();
        for (const entry of this.cached.values())
            if (!this.worthKeeping(entry.value)) entry.expiresAt = 0;
    }

    /** Forgets all but the last `count` read. */
    keepLast(count: number): void {
        keepLastOf(this.cached, count);
        keepLastOf(this.foreseen, count);
    }

    expiresAt(id: string): number {
        return this.cached.get(id)?.expiresAt ?? 0;
    }

    peek(id: string): T | undefined {
        const cached = this.cached.get(id);
        return cached && cached.expiresAt > Date.now()
            ? cached.value
            : undefined;
    }

    /**
     * The last answer, even one to ask again: `expiresAt` says so. Or what is
     * {@link foresee}n, its own is not there yet.
     */
    last(id: string): T | undefined {
        return (
            this.peek(id) ?? this.foreseen.get(id) ?? this.cached.get(id)?.value
        );
    }

    /**
     * What these are expected to answer, known otherwise: `last` shows it, and
     * each is asked all the same. One answered meanwhile keeps its own, even
     * once it is old. Of the others, nothing foreseen is kept, unless these
     * come on top of them: the last ones then, the guide scrolls through all.
     */
    foresee(
        ids: readonly string[],
        values: ReadonlyMap<string, T>,
        onTop = false
    ): void {
        const foreseen = new Map<string, T>(onTop ? this.foreseen : []);
        for (const id of ids) {
            if (this.peek(id) !== undefined) continue;
            const value = values.get(id) ?? this.foreseen.get(id);
            if (value === undefined) continue;
            foreseen.delete(id);
            foreseen.set(id, value);
        }
        keepLastOf(foreseen, CACHED_STREAMS);
        this.foreseen = foreseen;
    }

    async load(
        id: string,
        checkCurrent: () => void,
        fetch: FetchSchedule<T>,
        consumer?: AbortSignal,
        isRow = false
    ): Promise<T> {
        const signals = consumer
            ? [this.controller.signal, consumer]
            : [this.controller.signal];
        for (;;) {
            signals.forEach((signal) => signal.throwIfAborted());
            checkCurrent();
            const cached = this.cached.get(id);
            if (cached && cached.expiresAt > Date.now()) {
                this.cached.delete(id);
                this.cached.set(id, cached);
                return cached.value;
            }
            const entry = this.pending.get(id);
            if (entry) return this.consume(id, entry, signals);
            if (this.slots.size < CONCURRENT_REQUESTS)
                return this.consume(id, this.start(id, fetch), signals);
            const slotFreed = new Promise<void>((wake) =>
                this.waiting.push({ id, isRow, wake })
            );
            await waitFor(slotFreed, signals);
        }
    }

    /**
     * 5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5 — the guide's rows that wait for
     * a slot, in the order of these from now on, any other after them. They
     * take each other's turns: what waits for something else (the coverage,
     * the channel that plays) keeps its own. Nothing more is asked.
     */
    orderRows(ids: readonly string[]): void {
        const places = new Map(ids.map((id, place) => [id, place]));
        const placeOf = ({ id }: WaitingSchedule) =>
            places.get(id) ?? ids.length;
        const rows = this.waiting
            .filter(({ isRow }) => isRow)
            .sort((one, other) => placeOf(one) - placeOf(other));
        let next = 0;
        this.waiting = this.waiting.map((entry) =>
            entry.isRow ? rows[next++] : entry
        );
    }

    /** All wake, in their order: the first takes it, the others wait again. */
    private freeSlot(slot: Promise<void>): void {
        this.slots.delete(slot);
        const woken = this.waiting;
        this.waiting = [];
        for (const { wake } of woken) wake();
    }

    private start(id: string, fetch: FetchSchedule<T>): PendingSchedule<T> {
        const controller = new AbortController();
        const sessionId = globalThis.crypto.randomUUID?.();
        // A cancelled consumer cannot settle native IPC that already started.
        let paced = true;
        const work = fetch({
            signal: controller.signal,
            sessionId,
            unpaced: () => (paced = false),
        });
        const entry: PendingSchedule<T> = {
            work,
            consumers: 0,
            abort: () => {
                if (controller.signal.aborted) return;
                controller.abort();
                if (sessionId) this.cancelTransport(sessionId);
            },
        };
        this.pending.set(id, entry);
        const slot = work
            .then(
                (programs) => this.finish(id, entry, programs),
                () => this.finish(id, entry)
            )
            // The pause spares the provider; the imported guide is on disk.
            .then(() => (paced ? this.pause() : undefined))
            .finally(() => this.freeSlot(slot));
        this.slots.add(slot);
        return entry;
    }

    private async consume(
        id: string,
        entry: PendingSchedule<T>,
        signals: readonly AbortSignal[]
    ): Promise<T> {
        entry.consumers++;
        try {
            return await waitFor(entry.work, signals);
        } finally {
            if (--entry.consumers === 0 && this.pending.get(id) === entry) {
                this.pending.delete(id);
                entry.abort();
            }
        }
    }

    private finish(id: string, entry: PendingSchedule<T>, value?: T): void {
        if (this.pending.get(id) !== entry) return;
        this.pending.delete(id);
        if (value === undefined) return;
        this.foreseen.delete(id);
        this.cached.delete(id);
        this.cached.set(id, {
            value,
            expiresAt: Date.now() + SCHEDULE_TTL_MS,
        });
        const kept = [...this.cached].filter(([, { value }]) =>
            this.worthKeeping(value)
        );
        if (kept.length > CACHED_STREAMS) this.cached.delete(kept[0][0]);
    }

    private pause(): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, REQUEST_PAUSE_MS));
    }
}
