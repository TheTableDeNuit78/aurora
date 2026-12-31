import type { Injector } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { updateListsByNight } from '@iptvnator/portal/xtream/provider-night';

/**
 * The mobile app, 6.4 (C633): « night » asks the page for the provider's lists
 * while the phone charges and nobody looks (`NightUpdate.java`), be it the
 * page he left, asleep, or one opened for this at `/night`, that no screen
 * shows. What came is answered; « nightStop » ends it after the list on its
 * way.
 */
export function hearNight(
    page: Window,
    injector: Injector,
    updateLists = updateListsByNight
): void {
    let stopped = false;
    page.addEventListener('aurora:app', (event) => {
        const { order } = (event as CustomEvent).detail;
        if (order === 'nightStop') stopped = true;
        if (order !== 'night') return;
        stopped = false;
        // Whatever failed, the night ends now, not at its limit.
        void update()
            .catch((error) => {
                createLogger('PhoneNight').warn('The night failed', { error });
                return null;
            })
            .then((did) => phoneApp()?.tell('nightDone', did));
    });
    phoneApp()?.tell('nightReady');

    async function update() {
        // How often he wants them: read a moment after the page starts.
        await injector.get(SettingsStore).loadSettings();
        return updateLists(injector.get(PwaXtreamDataSource), () => stopped);
    }
}
