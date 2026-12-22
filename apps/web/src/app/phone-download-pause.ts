import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    parseAuroraPlayingUrls,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-T3-tel-pendant-telechargement: on a one-place plan, the provider keeps
 * the most recent connection — Hugo's phone (T3) and this PC's download of
 * the same account would cut each other. In the PC's app only, the launch
 * adds one listener and asks nothing: the first time the PC's server says
 * the phone reads (`hosted-playing-relay.ts`), the pause's chunk loads and
 * follows the phone from then on (`followPhoneDownloads`). The startup files
 * carry the listener alone (R-octets-initiaux).
 */
export function providePhoneDownloadPause(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (typeof window === 'undefined' || !window.electron) return;
        const injector = inject(EnvironmentInjector);
        let loading = false;
        const take = () => {
            const urls = parseAuroraPlayingUrls(
                (window as unknown as Record<string, unknown>)[
                    AURORA_ELSEWHERE_PLAYING_GLOBAL
                ]
            );
            if (loading || urls.length === 0) return;
            loading = true;
            void import('./phone-download-pause-runtime')
                .then((runtime) => runtime.followPhoneDownloads(injector))
                .then(
                    () =>
                        window.removeEventListener(
                            AURORA_ELSEWHERE_PLAYING_EVENT,
                            take
                        ),
                    // A chunk that cannot load: the next word of the server
                    // tries again.
                    () => (loading = false)
                );
        };
        window.addEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take);
        take();
    });
}
