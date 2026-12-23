import { signal } from '@angular/core';
import { contentLanguageRevision } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';

/**
 * `XTREAM_CATALOG_CHANGED_EVENT` of `@iptvnator/services/xtream-daily-refresh`,
 * kept equal by the spec. Written here rather than imported: that service
 * stays off the dashboard's chunk (R-octets-initiaux).
 */
const CATALOG_CHANGED_EVENT = 'aurora-xtream-catalog-changed';

/** How many times the phone app kept new films or series of the provider. */
const phoneCatalogRevision = signal(0);

if (typeof window !== 'undefined')
    window.addEventListener(CATALOG_CHANGED_EVENT, () => {
        if (phoneApp()) phoneCatalogRevision.update((value) => value + 1);
    });

/**
 * What « Recommandations » and « Tendances » matched their titles under: "Show
 * French content only", and, in the phone app, the lists it keeps (3.51, Hugo,
 * 23 Dec 2026 at 03:13, on his phone's Home: « je n'ai pas […] recommandation
 * pour toi, tendance de la semaine »). There the films, then the series, come
 * after the Home of a first launch: matched once a session, the rails would
 * have stayed empty until the next one. On the PC only the option counts: a
 * match holds its database for seconds.
 */
export const libraryRevision = (): string =>
    `${contentLanguageRevision()}:${phoneCatalogRevision()}`;
