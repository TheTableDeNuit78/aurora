/** One form of the address of a programme replayed, and what follows it. */
export interface ReplayTry {
    readonly url: string;
    /** Its picture came: the provider's form, kept for the next replays. */
    readonly seen: () => void;
    /** What plays when no picture came; null once every form was played. */
    readonly next: () => ReplayTry | null;
}

export interface ReplayTriesHost {
    /** The address its player holds now. */
    readonly playing: () => string | undefined;
    /** That player on screen: its videos tell how far this form has come. */
    readonly player: () => HTMLElement | undefined;
    /** Nothing may start by itself: paused by Aurora, or its place taken. */
    readonly waits: () => boolean;
    /** The same programme, at this address instead. */
    readonly play: (url: string) => void;
}

/**
 * How long a form may stay silent: the player waits for ever for a server that
 * takes the question and says nothing. The patience of a channel that has
 * another version (`SILENT_SOON_S`, 12 s: his provider starts within 7.7 s).
 */
export const REPLAY_SILENT_MS = 12_000;

/** Another form sends the very same stream: it would fail the same way. */
const SAME_IN_EVERY_FORM: ReadonlySet<string> = new Set([
    'drm-or-encryption',
    'unsupported-codec',
]);

/**
 * He paused it, or its programme is being read already: however slow its
 * picture, this form is the right one, and leaving it would start all over.
 */
function underWay(player: HTMLElement | undefined): boolean {
    const videos = Array.from(player?.querySelectorAll('video') ?? []);
    return (
        videos.some(({ readyState }) => readyState > 0) ||
        (videos.length > 0 && videos.every(({ paused }) => paused))
    );
}

/**
 * DEFAUT-REVOIR-DEUX-FLUX-UNE-PLACE-F1 (26 Dec 2026): panels write the address
 * of a replay in several forms, and nothing says which one theirs is. A request
 * of its own looked for it before anything changed on screen: with the channel
 * still playing, two streams on an account that often has one place, and one
 * wait more. The first form plays at once now; the next takes its place in the
 * player, never beside it, and only when no picture came. The picture alone
 * tells the right form: a provider down answers 200 as well.
 */
export class ReplayTries {
    private current: ReplayTry | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly host: ReplayTriesHost) {}

    /** The player was just given `start`. */
    begin(start: ReplayTry): void {
        this.stop();
        if (!start.url) return;
        this.current = start;
        this.watch();
    }

    /** The picture of `url` came. */
    pictured(url: string): void {
        const { current } = this;
        if (current?.url !== url) return;
        this.stop();
        current.seen();
    }

    /** `url` failed. True when another form plays: nothing to say of it. */
    failed(url: string, code: string): boolean {
        if (this.current?.url !== url) return false;
        if (!SAME_IN_EVERY_FORM.has(code)) return this.playNext();
        this.stop();
        return false;
    }

    stop(): void {
        clearTimeout(this.timer);
        this.current = null;
    }

    private playNext(): boolean {
        const next = this.current?.next();
        this.stop();
        if (!next) return false;
        this.begin(next);
        this.host.play(next.url);
        return true;
    }

    private watch(): void {
        if (!this.current?.next()) return;
        this.timer = setTimeout(() => {
            const { playing, player, waits } = this.host;
            if (playing() !== this.current?.url) this.stop();
            else if (waits() || underWay(player())) this.watch();
            else this.playNext();
        }, REPLAY_SILENT_MS);
    }
}
