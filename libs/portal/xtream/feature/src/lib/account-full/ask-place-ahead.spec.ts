import {
    Component,
    computed,
    CUSTOM_ELEMENTS_SCHEMA,
    Injector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PHONE_CALM } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from './account-full-check.service';
import { FilmAtPressService } from '../vod-details/film-at-press.service';
import { askPlaceAhead, askPlaceAheadOf } from './ask-place-ahead';

const PLAYLIST = {
    id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};

const film = signal<string | null>(null);

@Component({
    selector: 'app-fiche',
    template: `<h1>Le film</h1>
        <button type="button"><span>Lire</span></button>`,
})
class FicheComponent {
    constructor() {
        askPlaceAhead({
            playlist: () => PLAYLIST,
            startable: computed(() => !!film()),
        });
    }
}

@Component({
    selector: 'app-direct',
    template: `<button type="button">Trier</button>
        <mat-card role="button" data-catalog-focus-key="7"><b>TF1</b></mat-card>
        <app-channel-list-item><b>M6</b></app-channel-list-item>`,
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
class DirectComponent {
    constructor() {
        askPlaceAhead({
            playlist: () => PLAYLIST,
            startable: computed(() => !!film()),
            channels: true,
        });
    }
}

describe('askPlaceAhead (5-LECTEUR-F5)', () => {
    const askAhead = jest.fn();

    /** A fiche whose film is `shown`; `reach`: the pointer or the keyboard on it. */
    const fiche = (shown: string | null) => {
        film.set(shown);
        TestBed.configureTestingModule({
            providers: [
                { provide: AccountFullCheckService, useValue: { askAhead } },
            ],
        });
        const fixture = TestBed.createComponent(FicheComponent);
        fixture.detectChanges();
        const page: HTMLElement = fixture.nativeElement;
        const reach = (selector: string, type = 'pointerover') =>
            page
                .querySelector(selector)
                ?.dispatchEvent(new Event(type, { bubbles: true }));
        return { fixture, page, reach };
    };

    beforeEach(() => askAhead.mockReset());
    afterEach(() => jest.useRealTimers());

    it('asks once, when the fiche has something to start', () => {
        // The real one reads what this app downloads: never followed.
        const downloads = signal(0);
        askAhead.mockImplementation(() => void downloads());
        const { fixture } = fiche(null);
        expect(askAhead).not.toHaveBeenCalled();
        film.set('9');
        fixture.detectChanges();
        film.set('10');
        fixture.detectChanges();
        downloads.set(1);
        fixture.detectChanges();
        expect(askAhead.mock.calls).toEqual([[PLAYLIST]]);
    });

    it('asks again as the pointer or the keyboard reaches a button, nowhere else', () => {
        const { reach } = fiche('9');
        askAhead.mockReset();
        reach('h1');
        expect(askAhead).not.toHaveBeenCalled();
        // The pointer lands on what the button shows.
        reach('button span');
        reach('button', 'focusin');
        expect(askAhead.mock.calls).toEqual([[PLAYLIST], [PLAYLIST]]);
    });

    it('asks nothing with nothing to start, nor once the fiche is gone', () => {
        const { reach } = fiche(null);
        reach('button');
        reach('button', 'focusin');
        expect(askAhead).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const gone = fiche('9');
        askAhead.mockReset();
        // Angular empties the page it destroys: its button is put back.
        const button = gone.page.querySelector('button') as HTMLElement;
        gone.fixture.destroy();
        gone.page.append(button);
        gone.reach('button');
        gone.reach('button', 'focusin');
        expect(askAhead).not.toHaveBeenCalled();
    });

    it('asks for a channel on Direct: once to begin with, then as a tile or a row is reached, never for its other buttons', () => {
        const askChannelAhead = jest.fn();
        film.set(null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: AccountFullCheckService,
                    useValue: { askAhead, askChannelAhead },
                },
            ],
        });
        const fixture = TestBed.createComponent(DirectComponent);
        const reach = (selector: string, type = 'pointerover') =>
            (fixture.nativeElement as HTMLElement)
                .querySelector(selector)
                ?.dispatchEvent(new Event(type, { bubbles: true }));
        fixture.detectChanges();
        reach('mat-card');
        expect(askChannelAhead).not.toHaveBeenCalled();

        film.set('tiles');
        fixture.detectChanges();
        expect(askChannelAhead.mock.calls).toEqual([[PLAYLIST]]);
        reach('button');
        expect(askChannelAhead).toHaveBeenCalledTimes(1);
        reach('mat-card b');
        reach('mat-card', 'focusin');
        reach('app-channel-list-item b');
        expect(askChannelAhead).toHaveBeenCalledTimes(4);
        expect(askAhead).not.toHaveBeenCalled();

        // 4.77: a finger that scrolls asks nothing; one that lifts, or
        // stays, asks once; the mouse as it arrives, not as it clicks.
        jest.useFakeTimers();
        const touch = (type: string) =>
            (fixture.nativeElement as HTMLElement)
                .querySelector('mat-card')
                ?.dispatchEvent(
                    Object.assign(new Event(type, { bubbles: true }), {
                        pointerType: 'touch',
                    })
                );
        touch('pointerover');
        touch('pointercancel');
        jest.advanceTimersByTime(1000);
        expect(askChannelAhead).toHaveBeenCalledTimes(4);
        touch('pointerover');
        touch('pointerup');
        expect(askChannelAhead).toHaveBeenCalledTimes(5);
        touch('pointerover');
        jest.advanceTimersByTime(50);
        touch('pointerup');
        expect(askChannelAhead).toHaveBeenCalledTimes(6);
        reach('mat-card');
        reach('mat-card', 'pointerup');
        expect(askChannelAhead).toHaveBeenCalledTimes(7);
        touch('pointerover');
        fixture.destroy();
        jest.advanceTimersByTime(1000);
        expect(askChannelAhead).toHaveBeenCalledTimes(7);
    });

    // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: « Lire » on a showcase
    // waited, after its click, for the provider to say its places.
    it('asks for the account of a button outside its fiche, never a list without one, nor on a phone kept calm', () => {
        const calm = signal(false);
        TestBed.configureTestingModule({
            providers: [
                { provide: AccountFullCheckService, useValue: { askAhead } },
                { provide: PHONE_CALM, useValue: calm },
            ],
        });
        const { id, ...account } = PLAYLIST;
        const mine = { ...account, _id: id, title: 'Mon compte' };
        const ask = (playlist?: object) =>
            askPlaceAheadOf(
                TestBed.inject(Injector),
                playlist as PlaylistMeta | undefined
            );

        ask(mine);
        expect(askAhead.mock.calls).toEqual([
            [expect.objectContaining(PLAYLIST)],
        ]);
        calm.set(true);
        ask(mine);
        expect(askAhead).toHaveBeenCalledTimes(1);
        calm.set(false);
        ask({ _id: 'm3u', title: 'Une liste' });
        ask();
        expect(askAhead.mock.calls.slice(1)).toEqual([[null], [null]]);
    });

    // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
    it('on the PC, asks the film of the button as it goes down, before the places of its account', () => {
        const told: string[] = [];
        const tell =
            (what: string) =>
            (_: unknown, id = '') =>
                void told.push(`${what}${id}`);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: AccountFullCheckService,
                    useValue: { askAhead: tell('places') },
                },
                {
                    provide: FilmAtPressService,
                    useValue: { look: tell('look '), press: tell('press ') },
                },
                { provide: PHONE_CALM, useValue: signal(false) },
            ],
        });
        const { id, ...account } = PLAYLIST;
        const mine = { ...account, _id: id, title: 'Mon compte' };
        const ask = (pressed: boolean, playlist: object = mine) =>
            askPlaceAheadOf(
                TestBed.inject(Injector),
                playlist as PlaylistMeta,
                { id: 42, pressed }
            );
        const page = window as unknown as { electron?: unknown };
        // The phone app and a browser: the places alone, as before.
        ask(true);
        page.electron = {};
        try {
            ask(false);
            ask(true);
            // A list without an account.
            ask(true, { _id: 'm3u', title: 'Une liste' });
        } finally {
            delete page.electron;
        }
        expect(told).toEqual([
            'places',
            'places',
            'look 42',
            'press 42',
            'places',
            'places',
        ]);
    });
});
