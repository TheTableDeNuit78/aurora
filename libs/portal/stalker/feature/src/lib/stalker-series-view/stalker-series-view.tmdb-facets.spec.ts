import { ComponentFixture } from '@angular/core/testing';
import { StalkerSeriesViewComponent } from './stalker-series-view.component';
import { createStalkerSeriesViewHarness } from './stalker-series-view.test-harness';

/**
 * The view re-normalizes the selected item on every render, so the TMDB
 * genre and country facets the enrichment merged into the store item have
 * to survive that pass to reach the sheet's chips. Since Discover left the
 * app (C169 b, Hugo, 28 Nov 2026), they and the year are plain text.
 */
describe('StalkerSeriesViewComponent TMDB facet chips', () => {
    let fixture: ComponentFixture<StalkerSeriesViewComponent>;
    const { selectedItem, createFixture } = createStalkerSeriesViewHarness(() =>
        jest.fn()
    );

    async function stabilize(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
    }

    function host(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    function chipsText(): string {
        return Array.from(host().querySelectorAll('app-meta-chip'))
            .map((chip) => chip.textContent ?? '')
            .join(' ');
    }

    /** Buttons whose text is one of these labels. */
    function buttonsNamed(labels: readonly string[]): string[] {
        return Array.from(host().querySelectorAll('button'))
            .map((button) => button.textContent?.trim() ?? '')
            .filter((text) => labels.includes(text));
    }

    beforeEach(async () => {
        fixture = await createFixture();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('shows the year, the enriched genres and countries as plain text, no Discover button', async () => {
        await stabilize();

        // Enrichment patches the store item after selection
        selectedItem.set({
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: {
                name: 'Regular Series',
                description: 'Series description',
                movie_image: 'poster.jpg',
                genre: 'Drama',
                releasedate: '31-03-1999',
                tmdb_id: 777,
                tmdb_genres: [
                    { id: 18, name: 'Drama' },
                    { id: 9648, name: 'Mystery' },
                ],
                tmdb_countries: [{ code: 'NO', name: 'Norway' }],
                tmdb_media_type: 'tv',
            },
        } as never);
        await stabilize();

        // TMDB is on in this harness: the case that made each one a button.
        for (const label of ['Drama', 'Mystery', 'Norway']) {
            expect(chipsText()).toContain(label);
        }
        // A day-first date still reads its year, not « 31-0 ».
        expect(
            host().querySelector('[data-test-id="detail-year"]')?.textContent
        ).toBe('(1999)');
        expect(buttonsNamed(['Drama', 'Mystery', 'Norway', '1999'])).toEqual(
            []
        );
    });
});
