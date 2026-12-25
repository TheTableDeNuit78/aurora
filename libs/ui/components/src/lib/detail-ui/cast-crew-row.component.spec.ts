import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { TmdbEnrichedCastMember } from '@iptvnator/shared/interfaces';
import { CastCrewRowComponent } from './cast-crew-row.component';
import { FIRST_PEOPLE } from './cast-first-people';

const ACTOR: TmdbEnrichedCastMember = {
    name: 'Ada Vance',
    character: 'Captain',
    tmdbPersonId: 501,
} as TmdbEnrichedCastMember;

describe('CastCrewRowComponent', () => {
    let fixture: ComponentFixture<CastCrewRowComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [CastCrewRowComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(CastCrewRowComponent);
        fixture.componentRef.setInput('cast', [ACTOR]);
    });

    function person(): HTMLElement {
        const element = (fixture.nativeElement as HTMLElement).querySelector(
            '.person'
        );
        expect(element).not.toBeNull();
        return element as HTMLElement;
    }

    it('offers a person with a TMDB id as a button that opens the actor page', () => {
        const personSelected = jest.fn();
        fixture.componentInstance.personSelected.subscribe(personSelected);
        fixture.detectChanges();

        expect(person().getAttribute('role')).toBe('button');
        expect(person().getAttribute('tabindex')).toBe('0');
        person().click();
        expect(personSelected).toHaveBeenCalledWith(ACTOR);
    });

    it('is « Distribution et équipe » on a sheet, and what its host says elsewhere', () => {
        const title = () => {
            fixture.detectChanges();
            return (fixture.nativeElement as HTMLElement)
                .querySelector('h3')
                ?.textContent?.trim();
        };
        expect(title()).toBe('PORTALS.DETAIL.CAST_AND_CREW');
        fixture.componentRef.setInput(
            'heading',
            'PORTALS.SEARCH_VIEW.GROUP_PEOPLE'
        );
        expect(title()).toBe('PORTALS.SEARCH_VIEW.GROUP_PEOPLE');
    });

    // 5-FICHES-ACTEUR-AVANT-LE-CLIC-F4: the actor page waited for TMDB after
    // the click; the person is told before it, as a card's sheet is.
    describe('a person asked before the click', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        function askedAhead(): jest.Mock {
            const personPrefetch = jest.fn();
            fixture.componentInstance.personPrefetch.subscribe(personPrefetch);
            fixture.detectChanges();
            return personPrefetch;
        }

        it('tells a person rested on for 0.15 s, once, and none only crossed', () => {
            const personPrefetch = askedAhead();

            person().dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(149);
            person().dispatchEvent(new Event('pointerleave'));
            jest.advanceTimersByTime(1000);
            expect(personPrefetch).not.toHaveBeenCalled();

            person().dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(150);
            expect(personPrefetch).toHaveBeenCalledTimes(1);
            expect(personPrefetch).toHaveBeenCalledWith(ACTOR);
            jest.advanceTimersByTime(1000);
            expect(personPrefetch).toHaveBeenCalledTimes(1);
        });

        it('tells a person pressed at once, before the click opens the page', () => {
            const personPrefetch = askedAhead();
            const personSelected = jest.fn();
            fixture.componentInstance.personSelected.subscribe(personSelected);

            person().dispatchEvent(
                Object.assign(new Event('pointerdown'), {
                    button: 0,
                    isPrimary: true,
                })
            );
            expect(personPrefetch).toHaveBeenCalledWith(ACTOR);
            expect(personSelected).not.toHaveBeenCalled();
        });

        it('tells nobody on a host without an actor page', () => {
            fixture.componentRef.setInput('interactive', false);
            const personPrefetch = askedAhead();

            person().dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(1000);
            expect(personPrefetch).not.toHaveBeenCalled();
        });
    });

    // 5-FICHE-DISTRIBUTION-ENTIERE-REFAITE-F6: a sheet built a whole cast,
    // a hundred people or more under the window, before its title was drawn.
    describe('a cast of a hundred people', () => {
        let frames: FrameRequestCallback[];
        const row = () => fixture.nativeElement as HTMLElement;
        const built = () => row().querySelectorAll('.person').length;
        const rowAt = (top: number) =>
            jest
                .spyOn(row(), 'getBoundingClientRect')
                .mockReturnValue({ top } as DOMRect);
        /** The sheet of the people numbered from `first`. */
        const show = (first: number) => {
            fixture.componentRef.setInput(
                'cast',
                Array.from({ length: 100 }, (_, place) => ({
                    name: `Person ${first + place}`,
                    profileUrl: null,
                    tmdbPersonId: first + place,
                }))
            );
            fixture.detectChanges();
        };
        const runFrame = () => {
            frames.splice(0).forEach((frame) => frame(0));
            fixture.detectChanges();
        };
        const drawImage = () => {
            runFrame();
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
        };

        beforeEach(() => {
            jest.useFakeTimers();
            frames = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (frame) => frames.push(frame)
            );
            rowAt(window.innerHeight);
        });

        afterEach(() => {
            jest.restoreAllMocks();
            jest.useRealTimers();
        });

        it('builds the first people, then everyone once the image is drawn, all counted at once', () => {
            show(1);
            expect(built()).toBe(FIRST_PEOPLE);
            expect(
                row().querySelector('h3')?.parentElement?.textContent
            ).toContain('100');

            runFrame();
            expect(built()).toBe(FIRST_PEOPLE);
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
            expect(built()).toBe(100);
        });

        it("builds another sheet's cast the same way, never the same one again", () => {
            show(1);
            drawImage();
            expect(built()).toBe(100);

            show(1);
            expect(built()).toBe(100);

            show(501);
            expect(built()).toBe(FIRST_PEOPLE);
            drawImage();
            expect(built()).toBe(100);
        });

        it('builds everyone before the image when the window shows the row', () => {
            rowAt(window.innerHeight - 1);
            show(1);
            runFrame();
            expect(built()).toBe(100);
        });

        it('leaves nothing behind when its sheet goes before the image', () => {
            const cancelled = jest.spyOn(window, 'cancelAnimationFrame');
            show(1);
            fixture.destroy();
            expect(cancelled).toHaveBeenCalledWith(1);
            frames = [];

            fixture = TestBed.createComponent(CastCrewRowComponent);
            rowAt(window.innerHeight);
            show(1);
            const wait = jest.spyOn(window, 'setTimeout');
            const stop = jest.spyOn(window, 'clearTimeout');
            frames.splice(0).forEach((frame) => frame(0));
            expect(wait).toHaveBeenCalledTimes(1);
            fixture.destroy();
            expect(stop).toHaveBeenCalledWith(wait.mock.results[0].value);
        });
    });

    // The mobile app, 3.41: without TMDB, the provider's names open nothing.
    it('says a row of names alone, no photo nor page to open', () => {
        const namesOnly = (cast: Partial<TmdbEnrichedCastMember>[]) => {
            fixture.componentRef.setInput('cast', cast);
            fixture.detectChanges();
            return (fixture.nativeElement as HTMLElement).classList.contains(
                'cast-crew--names-only'
            );
        };
        const NAMES = [{ name: 'Mara Venn' }, { name: 'Elias Shore' }];

        expect(namesOnly(NAMES)).toBe(true);
        // One photo, or one page to open: the rounds are back for all.
        expect(
            namesOnly([
                ...NAMES,
                { name: 'Tomas Bell', profileUrl: 'https://image.test/t.jpg' },
            ])
        ).toBe(false);
        expect(namesOnly([...NAMES, ACTOR])).toBe(false);
        fixture.componentRef.setInput('interactive', false);
        expect(namesOnly([...NAMES, ACTOR])).toBe(true);
    });

    it('re-words the director role after a runtime language switch', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', { XTREAM: { DIRECTOR: 'Director' } });
        translate.setTranslation('ru', { XTREAM: { DIRECTOR: 'Режиссёр' } });
        translate.use('en');
        fixture.componentRef.setInput('directors', [
            { name: 'Lee Park' } as TmdbEnrichedCastMember,
        ]);
        fixture.detectChanges();
        const role = () =>
            (fixture.nativeElement as HTMLElement)
                .querySelector('.person__role')
                ?.textContent?.trim();

        expect(role()).toBe('Director');

        translate.use('ru');
        fixture.detectChanges();

        expect(role()).toBe('Режиссёр');
    });

    it('keeps the role line of a person without one, with a no-break space', () => {
        // A plain space would collapse, and the person would lose a line
        // under its name (ab8460338 wrote U+00A0 there; an edit once swapped
        // it for a plain space, unseen by every other test).
        fixture.componentRef.setInput('cast', [
            { name: 'Mo Reyes', tmdbPersonId: 502 } as TmdbEnrichedCastMember,
        ]);
        fixture.detectChanges();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.person__role'
            )?.textContent
        ).toBe('\u00a0');
    });

    it('renders plain entries for a host without an actor page', () => {
        const personSelected = jest.fn();
        fixture.componentInstance.personSelected.subscribe(personSelected);
        fixture.componentRef.setInput('interactive', false);
        fixture.detectChanges();

        // A focusable button that does nothing would mislead mouse and
        // keyboard users alike.
        expect(person().getAttribute('role')).toBeNull();
        expect(person().getAttribute('tabindex')).toBeNull();
        expect(person().classList.contains('person--clickable')).toBe(false);
        person().click();
        expect(personSelected).not.toHaveBeenCalled();
    });
});
