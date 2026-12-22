import {
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { frenchOnlyCollectionItems } from './unified-collection-french-only';

// Hugo, 3 Dec 2026 at 15:08: « j'ai fais vider dans historique et tout est
// partie mais sauf "la comtesse de monte cristo" encore une fois » — the
// phone hid it (it has no listening), so its « Tout vider » never removed it.
// Its catalog is the PC's: a title ranged under « Aussi en français » there
// was heard in French, and shows on the History page of the phone too.
describe('frenchOnlyCollectionItems — the phone', () => {
    const host = window as { electron?: unknown };
    let saved: unknown;

    beforeEach(() => {
        saved = host.electron;
        host.electron = undefined;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: signal(true) },
                },
            ],
        });
    });

    afterEach(() => {
        host.electron = saved;
        TestBed.resetTestingModule();
    });

    const row = (
        xtreamId: number,
        name: string,
        categoryId: string | number
    ): UnifiedCollectionItem => ({
        uid: `xtream::pc-account::${xtreamId}`,
        name,
        contentType: 'series',
        sourceType: 'xtream',
        playlistId: 'pc-account',
        playlistName: 'Mon compte',
        xtreamId,
        categoryId,
        posterUrl: null,
    });

    it('shows a title the PC ranged under « Aussi en français », and hides the other foreign ones', () => {
        const items = signal<readonly UnifiedCollectionItem[]>([
            row(
                34927,
                'AR - The Countess of Monte Cristo (2026) (FR)',
                '2000000002'
            ),
            row(34928, 'AR - Bab El Hara (2026)', '1300'),
            row(34929, 'FR - Lupin (2021)', '12'),
        ]);
        const shown = runInInjectionContext(
            TestBed.inject(EnvironmentInjector),
            () => frenchOnlyCollectionItems(items)
        );
        expect(shown().map((item) => item.name)).toEqual([
            'AR - The Countess of Monte Cristo (2026) (FR)',
            'FR - Lupin (2021)',
        ]);
    });
});
