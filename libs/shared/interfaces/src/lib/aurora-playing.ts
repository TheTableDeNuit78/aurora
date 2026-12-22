/**
 * T3, step 5 (« le téléphone lit »): Hugo's plan has one place, and a phone's
 * video goes to the provider without passing by the PC's server — so the PC
 * would not know the phone reads, and its ⚠ checker could take the place
 * between two of its « is there room » reads. The phone says what it reads to
 * the PC's server, renewed while it reads; the server keeps it in memory only,
 * a while, and the PC hands it to its page.
 */
/** The route, as the server's write hook names it to the PC (`changed`). */
export const AURORA_PLAYING_PATH = '/v1/aurora/playing';
export const AURORA_PLAYING_TTL_MS = 45_000;
/** The phone says it again this often while it reads. */
export const AURORA_PLAYING_RENEW_MS = 15_000;
/** At most this many streams per device, each this long at most. */
export const AURORA_PLAYING_MAX_STREAMS = 4;
export const AURORA_PLAYING_MAX_URL = 2048;

/** What a device sends: its streams now; none, it stopped. */
export interface AuroraPlayingReport {
    device: string;
    urls: string[];
}

/** What the server answers: every device's streams, and when the first ends. */
export interface AuroraPlayingState {
    urls: string[];
    /** Milliseconds until the first report runs out; null: none kept. */
    expiresInMs: number | null;
}

/**
 * The page's side on the PC: the main process sets the global, then fires
 * the event; a service reads the global (it may come before the service).
 */
export const AURORA_ELSEWHERE_PLAYING_EVENT = 'aurora-elsewhere-playing';
export const AURORA_ELSEWHERE_PLAYING_GLOBAL = '__auroraElsewherePlaying';

/** The streams in a global or a body: http(s) addresses, each once. */
export function parseAuroraPlayingUrls(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const urls = new Set<string>();
    for (const url of value)
        if (
            typeof url === 'string' &&
            url.length <= AURORA_PLAYING_MAX_URL &&
            /^https?:\/\//i.test(url)
        )
            urls.add(url);
    return [...urls];
}
