import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TitleListsService } from '@iptvnator/portal/shared/data-access/title-lists';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    ContentHeroComponent,
    TrailerDialogService,
} from '@iptvnator/ui/components';
import { SerialDetailsComponent } from './serial-details.component';
import {
    configureSerialDetailsTestBed,
    createSerialDetailsStubs,
    resetSerialDetailsStubs,
} from './serial-details.harness';

/**
 * H26 4-8 (27 Nov 2026): under Electron a series' list row carries neither
 * its backdrop nor a year, so the head drawn from the list (C141 a) waited
 * for the provider's detail for both. Its own row — the backdrop its list
 * sent, the year a detail kept — fills them while the detail is on its way.
 */
describe('SerialDetailsComponent — its own row under Electron (H26 4-8)', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const stubs = createSerialDetailsStubs();
    const lookup = jest.fn();

    beforeEach(async () => {
        resetSerialDetailsStubs(stubs);
        stubs.selectedItem.set(null);
        lookup.mockReset();
        lookup.mockResolvedValue({
            xtream_id: 103,
            backdrop_url: 'row-wide.jpg',
            release_year: 2021,
        });
        stubs.serialStreams.set([
            {
                xtream_id: 103,
                title: 'Series One',
                rating: '8.4',
                poster_url: 'list-poster.jpg',
            },
        ]);
        stubs.serialStreamsPlaylistId.set('xtream-1');
        await configureSerialDetailsTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: true },
            },
            {
                provide: XTREAM_DATA_SOURCE,
                useValue: { getContentByXtreamId: lookup },
            },
        ]);
        fixture = TestBed.createComponent(SerialDetailsComponent);
    });

    afterEach(() => fixture?.destroy());

    const host = () => fixture.nativeElement as HTMLElement;
    const hero = () =>
        fixture.debugElement.query(By.directive(ContentHeroComponent))
            .componentInstance as ContentHeroComponent;
    const settle = async (until: () => boolean) => {
        for (let attempt = 0; attempt < 30 && !until(); attempt += 1) {
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
    };

    it('draws the list at once, then takes the backdrop and year its row kept', async () => {
        fixture.detectChanges();

        expect(hero().pending()).toBe(true);
        expect(host().querySelector('.details__title')?.textContent).toContain(
            'Series One'
        );
        expect(hero().shownPosterUrl()).toBe('list-poster.jpg');

        await settle(() => !!hero().backdropUrl());

        expect(hero().backdropUrl()).toBe('row-wide.jpg');
        expect(
            host().querySelector('[data-test-id="detail-year"]')?.textContent
        ).toContain('2021');
        expect(hero().pending()).toBe(true);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledWith(103, 'xtream-1', 'series');
    });

    it("keeps the list's own backdrop and year first", async () => {
        stubs.serialStreams.set([
            {
                xtream_id: 103,
                title: 'Series One',
                backdrop_path: ['list-wide.jpg'],
                releaseDate: '2020-01-01',
            },
        ]);
        fixture.detectChanges();
        await settle(() => lookup.mock.calls.length > 0);
        await settle(() => false);

        expect(hero().backdropUrl()).toBe('list-wide.jpg');
        expect(
            host().querySelector('[data-test-id="detail-year"]')?.textContent
        ).toContain('2020');
    });
});

describe('SerialDetailsComponent — « Liste » and « Bande-annonce »', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const stubs = createSerialDetailsStubs();

    beforeEach(async () => {
        resetSerialDetailsStubs(stubs);
        await configureSerialDetailsTestBed(stubs);
        fixture = TestBed.createComponent(SerialDetailsComponent);
    });

    afterEach(() => fixture?.destroy());

    /** Idea 122 (Hugo, 22 Dec 2026): the series goes in one of his lists. */
    it('puts the series in « À voir plus tard » at the click of « Liste »', async () => {
        localStorage.clear();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const button = () =>
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLButtonElement>('[data-testid="series-lists"]');
        expect(button()?.getAttribute('aria-pressed')).toBe('false');

        button()?.click();
        fixture.detectChanges();

        expect(button()?.getAttribute('aria-pressed')).toBe('true');
        expect(
            TestBed.inject(TitleListsService)
                .lists()
                .map(({ id, titles }) => [id, titles])
        ).toEqual([
            [
                'later',
                [
                    {
                        account: 'xtream-1',
                        type: 'series',
                        id: '103',
                        name: 'Series One',
                        poster: 'cover.jpg',
                        at: expect.any(Number),
                    },
                ],
            ],
        ]);
        localStorage.clear();
    });

    // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026).
    it('makes the trailer ready once the pointer rests on its button', async () => {
        stubs.selectedItem.update((item) => {
            const series = item as { info: object };
            return {
                ...series,
                info: { ...series.info, youtube_trailer: 'dQw4w9WgXcQ' },
            };
        });
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const prepare = jest
            .spyOn(TestBed.inject(TrailerDialogService), 'prepare')
            .mockImplementation();

        (fixture.nativeElement as HTMLElement)
            .querySelector('[data-testid="series-trailer"]')
            ?.closest('app-detail-action-button')
            ?.dispatchEvent(new Event('pointerenter'));
        expect(prepare).not.toHaveBeenCalled();
        await new Promise((resolve) => setTimeout(resolve, 200));

        expect(prepare.mock.calls).toEqual([
            [
                {
                    embedUrl: expect.stringContaining('dQw4w9WgXcQ'),
                    title: 'Series One',
                    year: null,
                },
            ],
        ]);
    });
});
