import type { EnvironmentProviders } from '@angular/core';
import { openPhoneCopy, showMovedPictures } from './phone-copy';
import { keepPhoneSteps } from './phone-steps';

/**
 * What the phone app's page does before Angular opens anything, behind the one
 * `import()` of main.ts: each browser reads main.ts at every start, and none
 * but the phone app needs any of this (the start's own limit,
 * `journey-baselines.json`). Each part fails alone: none may ever keep the
 * page from opening.
 *
 * Answered: what the film that comes back adds to the app's providers.
 */
export async function startInPhoneApp(
    page: Window & typeof globalThis
): Promise<EnvironmentProviders[]> {
    // Where the page was when the app was closed, its steps back included
    // (`Reopen.java`), then the film that played over them.
    try {
        keepPhoneSteps(page);
    } catch {
        // Its steps are lost, not the page.
    }
    const film =
        'AuroraReopenFilm' in page
            ? import('./phone-reopen')
                  .then(({ reopenPhoneFilm }) => reopenPhoneFilm(page))
                  .catch(() => [])
            : [];
    const [providers] = await Promise.all([film, putBackCopy(page)]);
    return providers;
}

/**
 * The app's copy of what the page keeps (`SettingsCopy.java`): put back before
 * anything opens a database, when Android emptied the page. With it, the
 * pictures whose site moved (4.66), before the first one is asked.
 */
async function putBackCopy(page: Window & typeof globalThis): Promise<void> {
    try {
        showMovedPictures(page);
        await openPhoneCopy(page);
    } catch {
        // What the page still has is shown.
    }
}
