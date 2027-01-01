import type { Injector } from '@angular/core';
import { hearOtherPlayer } from '@iptvnator/portal/xtream/phone-other-player-return';
import { hearNight } from '../phone-night';
import { sayPhoneWords } from '../phone-words';
import { hearSharedList } from './phone-shared-list';

/**
 * Everything the phone app hands the page once it runs, behind the one
 * `import()` of main.ts: each browser reads main.ts at every start, and one
 * more load there costs them all some hundred bytes (the start's own limit,
 * `journey-baselines.json`). What the phone hears next is added here. Also the
 * lazy boundary of the library, which the app's other files import statically
 * (@nx/enforce-module-boundaries, as `source-sync.lazy.ts`).
 */
export function hearPhoneApp(page: Window, injector: Injector): void {
    // « Téléphone » where the PC says « disque » (`assets/phone-words/`).
    sayPhoneWords(injector);
    // Where VLC left a film it was handed (`OtherPlayer.java`).
    hearOtherPlayer(page, injector, async (url, at) => {
        const { PlayingStreamsService } =
            await import('@iptvnator/ui/playback/playing-streams');
        injector.get(PlayingStreamsService).begin(url, () => at)();
    });
    // « Partager » to Aurora (`SharedList.java`).
    hearSharedList(page, injector);
    // Its catalog asked again at night (6.4, `NightUpdate.java`).
    hearNight(page, injector);
}
