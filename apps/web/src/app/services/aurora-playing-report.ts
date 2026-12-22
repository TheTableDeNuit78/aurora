import { effect, untracked, type Injector, type Signal } from '@angular/core';
import {
    AURORA_PLAYING_MAX_STREAMS,
    AURORA_PLAYING_RENEW_MS,
    parseAuroraPlayingUrls,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';

/**
 * T3, step 5 (« le téléphone lit »), the phone's side: what its players read
 * goes to the PC's server at once — when the page opens, and at each change —,
 * then again every 15 s while it reads, so the PC's ⚠ checker waits as long
 * as the phone reads; « nothing » when it stops. A phone that dies or leaves
 * the house says nothing more: the server forgets it after 45 s.
 */
export const AURORA_PLAYING_DEVICE_KEY = 'aurora-playing-device';

export interface AuroraPlayingReportDeps {
    storage: Storage;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: nothing to tell yet. */
    instanceId(): string | null | undefined;
    /** What this page's players read (`PlayingStreamsService.playingNow`). */
    playingNow: Signal<readonly string[]>;
    injector: Injector;
}

/** This phone's name for the server, made once and kept. */
export function auroraPlayingDevice(
    storage: Storage,
    random: () => string = () => crypto.randomUUID()
): string {
    const saved = storage.getItem(AURORA_PLAYING_DEVICE_KEY);
    if (saved && /^[\w-]{1,64}$/.test(saved)) return saved;
    const made =
        random()
            .replace(/[^\w-]/g, '')
            .slice(0, 64) || 'device';
    storage.setItem(AURORA_PLAYING_DEVICE_KEY, made);
    return made;
}

const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((url, index) => url === b[index]);

/** Starts telling; answers the stop. A server without the route stops it. */
export function startAuroraPlayingReport(
    win: Pick<Window, 'setInterval' | 'clearInterval'>,
    deps: AuroraPlayingReportDeps
): () => void {
    const device = auroraPlayingDevice(deps.storage);
    let told: string[] | null = null;
    let stopped = false;
    // One request at a time, in order: a stop never overtakes its start.
    let queue = Promise.resolve();
    const tell = (urls: string[]) => {
        queue = queue.then(async () => {
            if (stopped || !deps.instanceId()) return;
            try {
                const response = await deps.request({
                    operation: 'playing-report',
                    playing: { device, urls },
                });
                if (response.status === 404) stop();
            } catch {
                // The next change or renewal tries again.
            }
        });
    };
    const watcher = effect(
        () => {
            const urls = parseAuroraPlayingUrls(deps.playingNow()).slice(
                0,
                AURORA_PLAYING_MAX_STREAMS
            );
            untracked(() => {
                if (told && same(told, urls)) return;
                told = urls;
                tell(urls);
            });
        },
        { injector: deps.injector, manualCleanup: true }
    );
    const timer = win.setInterval(() => {
        if (told?.length) tell(told);
    }, AURORA_PLAYING_RENEW_MS);
    function stop(): void {
        if (stopped) return;
        stopped = true;
        watcher.destroy();
        win.clearInterval(timer);
    }
    return stop;
}
