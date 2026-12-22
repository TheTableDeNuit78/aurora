import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PortalDetailShellComponent } from '@iptvnator/ui/components';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * 3B-FICHE-SANS-DETAIL-NOM (4 Dec 2026): « EN - The Odyssey (TELESYNC) »'s
 * sheet was titled « VOD 1404028 » — its provider sent nothing for the film
 * and the film list was not loaded yet. Under Electron the fallback sheet
 * takes the name, poster, rating and date its own database row keeps, read
 * once — never another film's, never on the web.
 */
describe('VodDetailsRouteComponent — the fallback named from its row (3B-FICHE-SANS-DETAIL-NOM)', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const lookup = jest.fn();

    async function setup(sqlite: boolean): Promise<void> {
        await configureVodDetailsRouteTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: sqlite },
            },
            {
                provide: XTREAM_DATA_SOURCE,
                useValue: { getContentByXtreamId: lookup },
            },
        ]);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    }

    beforeEach(() => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        lookup.mockReset();
        lookup.mockResolvedValue({
            xtream_id: 650020,
            title: 'EN - The Odyssey (TELESYNC)',
            poster_url: 'row-poster.jpg',
            rating: '6.1',
            added: '1764000000',
        });
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        // The list is not loaded: the harness's reset keeps its playlist id.
        stubs.vodStreamsPlaylistId.set(null);
        stubs.vodStreams.set([]);
    });

    afterEach(() => {
        fixture?.destroy();
        restoreLogging?.();
    });

    const host = () => fixture.nativeElement as HTMLElement;
    const shellLabel = () =>
        host()
            .querySelector('app-portal-detail-shell')
            ?.getAttribute('aria-label') ?? '';
    const shell = () =>
        fixture.debugElement.query(By.directive(PortalDetailShellComponent))
            .componentInstance as PortalDetailShellComponent;
    /** The provider's answer without a sheet: the fallback shows. */
    const emptyAnswer = (id: number) =>
        ({ info: {}, movie_data: { stream_id: id } }) as never;
    const settle = async (until: () => boolean) => {
        for (let attempt = 0; attempt < 30 && !until(); attempt += 1) {
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
    };
    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((done) => (resolve = done));
        return { promise, resolve };
    }

    describe('under Electron', () => {
        beforeEach(async () => {
            await setup(true);
        });

        it('names the sheet from its row, with its poster, rating and date', async () => {
            stubs.selectedItem.set(emptyAnswer(650020));
            fixture.detectChanges();
            await settle(() => shellLabel().includes('Odyssey'));

            expect(shellLabel()).toContain('The Odyssey');
            expect(shellLabel()).not.toContain('VOD 650020');
            expect(lookup).toHaveBeenCalledTimes(1);
            expect(lookup).toHaveBeenCalledWith(650020, 'playlist-1', 'movie');
            expect(shell().posterUrl()).toBe('row-poster.jpg');
            expect(fixture.componentInstance.fallbackView()?.rating).toBe(
                '6.1'
            );
            expect(fixture.componentInstance.fallbackView()?.added).toBe(
                '2025-11-24'
            );
        });

        it('reads the row once, from the wait to the fallback', async () => {
            fixture.detectChanges();
            await settle(() => lookup.mock.calls.length > 0);
            expect(lookup).toHaveBeenCalledTimes(1);

            stubs.selectedItem.set(emptyAnswer(650020));
            await settle(() => shellLabel().includes('Odyssey'));

            expect(lookup).toHaveBeenCalledTimes(1);
            expect(shellLabel()).toContain('The Odyssey');
        });

        it('reads no row when the loaded list has the film', async () => {
            stubs.vodStreamsPlaylistId.set('playlist-1');
            stubs.vodStreams.set([
                { xtream_id: 650020, title: 'FR - List Name' } as never,
            ]);
            stubs.selectedItem.set(emptyAnswer(650020));
            fixture.detectChanges();
            await settle(() => false);

            expect(lookup).not.toHaveBeenCalled();
            expect(shellLabel()).toContain('List Name');
        });

        it('invents nothing without a row', async () => {
            lookup.mockResolvedValue(null);
            stubs.selectedItem.set(emptyAnswer(650020));
            fixture.detectChanges();
            await settle(() => false);

            expect(lookup).toHaveBeenCalledTimes(1);
            expect(shellLabel()).toContain('VOD 650020');
        });

        it('keeps « VOD <id> », and throws nothing, when the read fails', async () => {
            const errors = jest.spyOn(console, 'error');
            lookup.mockRejectedValue(new Error('db'));
            try {
                stubs.selectedItem.set(emptyAnswer(650020));
                fixture.detectChanges();
                await settle(() => false);

                expect(lookup).toHaveBeenCalledTimes(1);
                expect(shellLabel()).toContain('VOD 650020');
                expect(
                    errors.mock.calls
                        .flat()
                        .some(
                            (arg) =>
                                arg instanceof Error && arg.message === 'db'
                        )
                ).toBe(false);
            } finally {
                errors.mockRestore();
            }
        });

        it("never names the film after another film's row", async () => {
            const first = deferred<object>();
            lookup.mockImplementation((id: number) =>
                id === 650020
                    ? first.promise
                    : Promise.resolve({
                          xtream_id: 650021,
                          title: 'FR - Second',
                      })
            );
            stubs.selectedItem.set(emptyAnswer(650020));
            fixture.detectChanges();
            await settle(() => lookup.mock.calls.length > 0);
            expect(lookup).toHaveBeenCalledWith(650020, 'playlist-1', 'movie');

            stubs.routeParams.next({ vodId: '650021', categoryId: '235' });
            stubs.selectedItem.set(emptyAnswer(650021));
            await settle(() => shellLabel().includes('Second'));

            first.resolve({ xtream_id: 650020, title: 'FR - First' });
            await settle(() => false);

            expect(shellLabel()).toContain('Second');
            expect(shellLabel()).not.toContain('First');
        });
    });

    describe('on the web', () => {
        beforeEach(async () => {
            await setup(false);
        });

        it('reads nothing: « VOD <id> » as before', async () => {
            stubs.selectedItem.set(emptyAnswer(650020));
            fixture.detectChanges();
            await settle(() => false);

            expect(lookup).not.toHaveBeenCalled();
            expect(shellLabel()).toContain('VOD 650020');
        });
    });
});
