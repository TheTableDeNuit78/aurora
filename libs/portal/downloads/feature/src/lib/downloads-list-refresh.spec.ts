import { convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { downloadsListRefreshes } from './downloads-list-refresh';

// Seen in the exe on 20 Nov 2026 at 02:56: a file deleted outside the app
// still read « Terminé · Lire » after Bibliothèque → Téléchargements, the same
// page with another query, so the list was never re-read.
describe('downloadsListRefreshes', () => {
    it('fires on open, on a tab change and when the window comes back, not on a search or a chip', () => {
        const queryParams = new BehaviorSubject(convertToParamMap({}));
        const target = new EventTarget();
        let refreshes = 0;
        const subscription = downloadsListRefreshes(
            { queryParamMap: queryParams.asObservable() },
            target
        ).subscribe(() => refreshes++);

        expect(refreshes).toBe(1);
        queryParams.next(convertToParamMap({ view: 'disk' }));
        expect(refreshes).toBe(2);
        queryParams.next(convertToParamMap({ view: 'disk', q: 'fin' }));
        expect(refreshes).toBe(2);
        queryParams.next(convertToParamMap({}));
        expect(refreshes).toBe(3);
        queryParams.next(convertToParamMap({ filter: 'movie' }));
        expect(refreshes).toBe(3);
        // C125 (Hugo, 24 Nov 2026): « Enregistrements » left the page; its
        // old `?filter=recording` is a chip like the others, no re-read.
        queryParams.next(convertToParamMap({ filter: 'recording' }));
        expect(refreshes).toBe(3);
        target.dispatchEvent(new Event('focus'));
        expect(refreshes).toBe(4);

        subscription.unsubscribe();
        target.dispatchEvent(new Event('focus'));
        expect(refreshes).toBe(4);
    });

    // C205 b, C215 a (29 Nov 2026): « En cours » ⇄ « Sur le disque », and the
    // gone Library page's address, which is the disk tab.
    it('re-reads between the two tabs, the old Library address counting as the disk', () => {
        const queryParams = new BehaviorSubject(convertToParamMap({}));
        let refreshes = 0;
        const subscription = downloadsListRefreshes(
            { queryParamMap: queryParams.asObservable() },
            new EventTarget()
        ).subscribe(() => refreshes++);

        queryParams.next(convertToParamMap({ view: 'active' }));
        expect(refreshes).toBe(2);
        queryParams.next(convertToParamMap({ view: 'disk' }));
        expect(refreshes).toBe(3);
        queryParams.next(convertToParamMap({ view: 'library' }));
        expect(refreshes).toBe(3);
        queryParams.next(
            convertToParamMap({ view: 'active', filter: 'series' })
        );
        expect(refreshes).toBe(4);
        subscription.unsubscribe();
    });
});
