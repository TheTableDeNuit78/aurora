import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Params } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { BehaviorSubject } from 'rxjs';
import { VodDetailsSelectionService } from './vod-details-selection.service';

/**
 * 3R-TEL-MINI-AUTRE-FICHE (la 5, 8 Dec 2026): the store's selection is one
 * for the whole app. A sheet waiting behind the phone's mini-player keeps
 * its own film while another sheet empties the selection, then fills it.
 */
describe('VodDetailsSelectionService.selectedItem', () => {
    const film = (id: number, name: string): XtreamVodDetails =>
        ({
            info: { name },
            movie_data: { stream_id: id, name },
        }) as unknown as XtreamVodDetails;

    let params: BehaviorSubject<Params>;
    let selected: ReturnType<typeof signal<XtreamVodDetails | null>>;
    let playlist: ReturnType<typeof signal<{ id: string } | null>>;
    let service: VodDetailsSelectionService;

    beforeEach(() => {
        params = new BehaviorSubject<Params>({ vodId: '5' });
        selected = signal<XtreamVodDetails | null>(null);
        playlist = signal<{ id: string } | null>({ id: 'p1' });
        TestBed.configureTestingModule({
            providers: [
                VodDetailsSelectionService,
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: params.asObservable(),
                        snapshot: { params: params.value },
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        selectedItem: selected,
                        currentPlaylist: playlist,
                    },
                },
            ],
        });
        service = TestBed.inject(VodDetailsSelectionService);
    });

    it('is the store film when it is the one the route addresses', () => {
        expect(service.selectedItem()).toBeNull();
        const five = film(5, 'Five');
        selected.set(five);
        expect(service.selectedItem()).toBe(five);
        selected.set(film(9, 'Nine'));
        // Never another sheet's film for this one.
        expect(service.selectedItem()?.movie_data?.stream_id).not.toBe(9);
    });

    it('keeps its film while another sheet empties the selection, then fills it with its own', () => {
        const five = film(5, 'Five');
        selected.set(five);
        expect(service.selectedItem()).toBe(five);
        selected.set(null);
        expect(service.selectedItem()).toBe(five);
        selected.set(film(9, 'Nine'));
        expect(service.selectedItem()).toBe(five);
    });

    it('takes the store film again when it comes back for its id, newer', () => {
        selected.set(film(5, 'Five'));
        selected.set(null);
        const newer = film(5, 'Five, newer');
        selected.set(newer);
        expect(service.selectedItem()).toBe(newer);
    });

    it('drops the kept film when the route addresses another one', () => {
        selected.set(film(5, 'Five'));
        selected.set(null);
        params.next({ vodId: '9' });
        TestBed.tick();
        expect(service.selectedItem()).toBeNull();
        const nine = film(9, 'Nine');
        selected.set(nine);
        expect(service.selectedItem()).toBe(nine);
    });

    it('drops the kept film when the account changes', () => {
        selected.set(film(5, 'Five'));
        selected.set(null);
        playlist.set({ id: 'p2' });
        expect(service.selectedItem()).toBeNull();
    });
});
