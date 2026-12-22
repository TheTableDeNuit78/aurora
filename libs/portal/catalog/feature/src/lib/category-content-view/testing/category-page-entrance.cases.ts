import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import { CategoryContentViewComponent } from '../category-content-view.component';
import { MockGridListComponent } from './mock-grid-list.test-stubs';

type FakeRouter = {
    currentNavigation: jest.Mock;
    serializeUrl: jest.Mock;
};

/**
 * S2-13: the page's own entrance (films.md:84-85, series.md:172-173) and the
 * hint its cards give a watched film's « ✓ VU » (films.md:477). The router
 * is the spec's: `currentNavigation` names where the page came from, read as
 * it is built.
 */
export function registerPageEntranceCases({
    getFixture,
    getRouter,
    catalog,
}: {
    getFixture: () => ComponentFixture<CategoryContentViewComponent>;
    getRouter: () => FakeRouter;
    catalog: object;
}) {
    const built = (from: string, to: string) => {
        getRouter().currentNavigation.mockReturnValue({
            finalUrl: to,
            previousNavigation: { finalUrl: from },
        });
        return TestBed.createComponent(CategoryContentViewComponent);
    };
    const entering = (fixture: ComponentFixture<unknown>) => {
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).classList.contains(
            'catalog-page-entrance'
        );
    };

    it('comes in once a visit: at the start, or from another type', () => {
        expect(entering(getFixture())).toBe(true);
        const series = built(
            '/workspace/xtreams/p1/series/4',
            '/workspace/xtreams/p1/vod'
        );
        try {
            expect(entering(series)).toBe(true);
        } finally {
            series.destroy();
        }
    });

    it('stays still between « Tout », a category and a sheet of its page', () => {
        for (const [from, to] of [
            ['/workspace/xtreams/p1/vod', '/workspace/xtreams/p1/vod/12'],
            [
                '/workspace/xtreams/p1/vod/12/345',
                '/workspace/xtreams/p1/vod/12',
            ],
        ]) {
            const page = built(from, to);
            try {
                expect(entering(page)).toBe(false);
            } finally {
                page.destroy();
            }
        }
    });

    it('names the right click in « VU »’s hint only where the card menu takes the mark off', async () => {
        const facade = catalog as { createCardActions?: unknown };
        const hintOf = async (supported: boolean | null) => {
            if (supported === null) delete facade.createCardActions;
            else
                facade.createCardActions = () => ({
                    supported: signal(supported),
                    canDownload: signal(false),
                    isWatched: () => true,
                    canToggleWatched: () => true,
                    toggleWatched: jest.fn(),
                    copyLink: jest.fn(),
                });
            const own = TestBed.createComponent(CategoryContentViewComponent);
            try {
                own.detectChanges();
                await own.whenStable();
                own.detectChanges();
                return (
                    own.debugElement.query(By.directive(MockGridListComponent))
                        .componentInstance as MockGridListComponent
                ).seenHintKey();
            } finally {
                own.destroy();
                delete facade.createCardActions;
            }
        };
        expect(await hintOf(true)).toBe('WORKSPACE.SEEN_BADGE.HINT_MENU');
        expect(await hintOf(false)).toBe('WORKSPACE.SEEN_BADGE.HINT');
        expect(await hintOf(null)).toBe('WORKSPACE.SEEN_BADGE.HINT');

        // A phone held upright has no right click
        // (3R-TEL-REGLAGES-MOTS-SOURIS-F1).
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: query === PHONE_UPRIGHT_MEDIA,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
        });
        try {
            expect(await hintOf(true)).toBe('WORKSPACE.SEEN_BADGE.HINT');
        } finally {
            if (kept) Object.defineProperty(globalThis, 'matchMedia', kept);
            else delete (globalThis as Partial<typeof globalThis>).matchMedia;
        }
    });
}
