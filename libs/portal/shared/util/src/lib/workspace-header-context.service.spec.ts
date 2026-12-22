import {
    createEnvironmentInjector,
    DestroyRef,
    EnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    WorkspaceHeaderAction,
    WorkspaceHeaderContextService,
} from './workspace-header-context.service';

// 3R-DIRECT-RETOUR-BOUTON-GUIDE-PARTI-F4 (Hugo, 20 Dec 2026): a channel
// plays in the mini-player, its page kept aside; another page opens, then
// leaves — the first page came back without its guide button.
describe('WorkspaceHeaderContextService', () => {
    const action = (id: string): WorkspaceHeaderAction => ({
        id,
        icon: 'grid_view',
        tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
        ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
        run: () => undefined,
    });

    /** A page: its place in the bar lives as long as its injector. */
    function openPage() {
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        const slot = TestBed.inject(
            WorkspaceHeaderContextService
        ).openActionSlot(injector.get(DestroyRef));
        return { slot, leave: () => injector.destroy() };
    }

    it('shows the last opened page, and gives the bar back to the page kept aside', () => {
        const header = TestBed.inject(WorkspaceHeaderContextService);
        expect(header.action()).toBeNull();

        const aside = openPage();
        const first = action('xtream-epg-guide');
        aside.slot.set(first);
        expect(header.action()).toBe(first);

        const other = openPage();
        const second = action('xtream-epg-guide');
        other.slot.set(second);
        expect(header.action()).toBe(second);

        // The page aside moves on (its account, its settings): never over
        // the page shown.
        const renewed = action('xtream-epg-guide');
        aside.slot.set(renewed);
        expect(header.action()).toBe(second);

        other.leave();
        expect(header.action()).toBe(renewed);

        aside.leave();
        expect(header.action()).toBeNull();
    });

    it('takes nothing from the page shown when the page aside closes', () => {
        const header = TestBed.inject(WorkspaceHeaderContextService);
        const aside = openPage();
        aside.slot.set(action('m3u-epg-guide'));
        const shown = openPage();
        const own = action('xtream-epg-guide');
        shown.slot.set(own);

        aside.leave();

        expect(header.action()).toBe(own);
        shown.slot.set(null);
        expect(header.action()).toBeNull();
    });
});
