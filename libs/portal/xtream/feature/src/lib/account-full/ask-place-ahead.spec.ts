import { Component, computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccountFullCheckService } from './account-full-check.service';
import { askPlaceAhead } from './ask-place-ahead';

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
});
