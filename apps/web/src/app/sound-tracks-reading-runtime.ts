import { DestroyRef, type EnvironmentInjector } from '@angular/core';
import { StreamProbeService } from '@iptvnator/services';
import {
    whenNothingPlays,
    whenSomethingPlays,
} from './xtream-daily-update-runtime';

/** Out of the way of the launch, and of the day's catalogs. */
export const SOUND_TRACKS_FIRST_MS = 2 * 60 * 1000;
/** Between two passes: the provider refuses files asked for without end. */
export const SOUND_TRACKS_EVERY_MS = 30 * 60 * 1000;
/** After a pass that opened no file (the account in use, nothing new). */
export const SOUND_TRACKS_RETRY_MS = 10 * 60 * 1000;

/**
 * When the PC checks the sound tracks of the titles kept for their French
 * (Hugo, 20 Dec 2026 at 01:21: « en arriere plan sans prendre la place du
 * compte »; `sound-tracks-reading.service.ts`): once nothing has played for a
 * minute, here, on the TV or on his phone; cut as soon as something plays.
 * Loaded after the launch, with the day's update.
 */
export function startSoundTracksReading(injector: EnvironmentInjector): void {
    const read = window.electron?.readSoundTracks;
    const stop = window.electron?.stopReadingSoundTracks;
    if (!read || !stop) return;
    const streams = injector.get(StreamProbeService);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let watching = false;
    // One watch at a time: it outlives the passes nothing cut.
    const watch = () => {
        if (watching) return;
        watching = true;
        void whenSomethingPlays(injector).then(() => {
            watching = false;
            return stop();
        });
    };
    const pass = async (): Promise<string | null> => {
        if (!navigator.onLine) return null;
        await whenNothingPlays(injector);
        watch();
        const address = await read();
        // The provider still counts it a few minutes: ours, or ▶ right after
        // would say « Compte plein », here and on his phone.
        if (address) streams.noteStream(address);
        return address;
    };
    const next = (ms: number) => {
        if (stopped) return;
        timer = setTimeout(() => {
            void pass()
                .catch(() => null)
                .then((address) =>
                    next(
                        address ? SOUND_TRACKS_EVERY_MS : SOUND_TRACKS_RETRY_MS
                    )
                );
        }, ms);
    };
    next(SOUND_TRACKS_FIRST_MS);
    injector.get(DestroyRef).onDestroy(() => {
        stopped = true;
        clearTimeout(timer);
    });
}
