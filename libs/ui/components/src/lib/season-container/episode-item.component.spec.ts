import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { EpisodeItemComponent } from './episode-item.component';
import { SeasonDownloadPresenter } from './season-download-presenter';

const episode = (info: Record<string, unknown> = {}): XtreamSerieEpisode =>
    ({
        id: '101',
        episode_num: 3,
        title: 'Episode 3',
        container_extension: 'mp4',
        info: { plot: 'A plot', duration_secs: 2760, ...info },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
    }) as XtreamSerieEpisode;

const position = (positionSeconds: number): PlaybackPositionData => ({
    contentXtreamId: 101,
    contentType: 'episode',
    positionSeconds,
    durationSeconds: 2760,
});

describe('EpisodeItemComponent', () => {
    let fixture: ComponentFixture<EpisodeItemComponent>;
    const el = () => fixture.nativeElement as HTMLElement;
    const q = (selector: string) => el().querySelector(selector);
    // The downloads feature is off unless a test turns it on.
    let downloadsShown = false;
    let downloadAction = 'download';

    beforeEach(async () => {
        downloadsShown = false;
        downloadAction = 'download';
        await TestBed.configureTestingModule({
            imports: [
                EpisodeItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: SeasonDownloadPresenter,
                    useValue: {
                        presentationVisible: () => downloadsShown,
                        pc: { of: () => null },
                        sizeText: (bytes: number | null) =>
                            bytes === null ? null : `about ${bytes}`,
                        rowFor: () => ({
                            presentation: {
                                action: downloadAction,
                                ariaKey: 'DOWNLOADS.DOWNLOAD',
                                disabled: false,
                                icon: 'download',
                            },
                        }),
                    },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(EpisodeItemComponent);
        fixture.componentRef.setInput('episode', episode());
    });

    it('renders an unstarted list row: number, runtime, no badge, no bar', () => {
        fixture.detectChanges();

        expect(el().classList).toContain('episode-list-item');
        expect(q('.episode-item__number')?.textContent?.trim()).toBe('E03');
        expect(q('.episode-item__meta')?.textContent).toContain(
            'PORTALS.DETAIL.DURATION_MINUTES'
        );
        expect(q('.episode-item__badge')).toBeNull();
        expect(q('.episode-item__progress')).toBeNull();
        // « Marquer vu » draws the old sheet's plain tick (`check`), not
        // the ringed one of a watched episode (notes/ecrans-ancien/
        // fiche-serie.md:80; seen in the exe, 20 Nov 2026: both were ringed).
        expect(
            q('[data-testid="episode-watched-toggle"] mat-icon')?.getAttribute(
                'data-mat-icon-name'
            )
        ).toBe('check');
    });

    it('writes "on disk" in a downloaded row’s state column, without hovering', () => {
        downloadsShown = true;
        downloadAction = 'play';
        fixture.detectChanges();

        const marks = el().querySelectorAll('[data-testid="episode-on-disk"]');
        expect(marks).toHaveLength(1);
        expect(marks[0].parentElement?.classList).toContain(
            'episode-item__state'
        );
        expect(marks[0].textContent?.trim()).toBe('DOWNLOADS.ON_DISK');
    });

    it('gives "on disk" a line of its own under a card’s title', () => {
        downloadsShown = true;
        downloadAction = 'play';
        fixture.componentRef.setInput('layout', 'grid');
        fixture.detectChanges();

        const marks = el().querySelectorAll('[data-testid="episode-on-disk"]');
        expect(marks).toHaveLength(1);
        expect(marks[0].parentElement?.classList).toContain(
            'episode-item__text'
        );
        expect(marks[0].previousElementSibling?.classList).toContain(
            'episode-item__title-row'
        );
    });

    it.each(['download', 'pending', 'resume', 'blocked'])(
        'says nothing more for an episode whose download action is %s',
        (action) => {
            downloadsShown = true;
            downloadAction = action;
            fixture.detectChanges();

            expect(q('[data-testid="episode-on-disk"]')).toBeNull();
        }
    );

    it('says an episode’s size in its button’s tooltip, before its download only (idea 133)', () => {
        const button = () =>
            fixture.debugElement.query(By.css('.download-btn'));
        const tip = () => button().injector.get(MatTooltip).message;
        const scanned = { bitrate: 2000, duration: '00:40:00' };
        downloadsShown = true;
        fixture.detectChanges();
        expect(tip()).toBe('DOWNLOADS.DOWNLOAD');

        fixture.componentRef.setInput('episode', episode(scanned));
        fixture.detectChanges();
        expect(tip()).toBe('DOWNLOADS.DOWNLOAD · about 600000000');
        expect(button().nativeElement.getAttribute('aria-label')).toBe(
            'DOWNLOADS.DOWNLOAD'
        );

        for (const action of ['resume', 'retry']) {
            downloadAction = action;
            fixture.componentRef.setInput('episode', episode(scanned));
            fixture.detectChanges();
            expect(tip()).toBe('DOWNLOADS.DOWNLOAD');
        }
    });

    it('says nothing more where downloads are off', () => {
        downloadAction = 'play';
        fixture.detectChanges();

        expect(q('[data-testid="episode-on-disk"]')).toBeNull();
    });

    it('shows the bar and the time left for a started episode', () => {
        fixture.componentRef.setInput('position', position(900));
        fixture.detectChanges();

        expect(el().classList).toContain('episode-item--in-progress');
        expect(
            (q('.episode-item__progress i') as HTMLElement).style.width
        ).toBe('33%');
        expect(q('.episode-item__meta')?.textContent).toContain(
            'WORKSPACE.DASHBOARD.REMAINING_MINUTES'
        );
        expect(q('.episode-item__badge')).toBeNull();
    });

    it('marks a watched episode with the badge and without a bar', () => {
        fixture.componentRef.setInput('position', position(2700));
        fixture.detectChanges();

        expect(el().classList).toContain('episode-item--watched');
        expect(q('[data-testid="episode-watched-badge"]')).not.toBeNull();
        expect(q('.episode-item__progress')).toBeNull();
        const toggle = q('[data-testid="episode-watched-toggle"]');
        expect(toggle?.getAttribute('aria-pressed')).toBe('true');
        expect(toggle?.classList).toContain(
            'episode-item__watched-toggle--watched'
        );
        expect(
            toggle
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('check_circle');
    });

    it('plays from the stretched target, but not while launching', () => {
        const played = jest.fn();
        fixture.componentInstance.played.subscribe(played);
        fixture.detectChanges();

        const target = q('[data-testid="episode-play-target"]') as HTMLElement;
        expect(target.tagName).toBe('BUTTON');
        target.click();
        expect(played).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('launching', true);
        fixture.detectChanges();
        target.click();
        expect(played).toHaveBeenCalledTimes(1);
        expect(target.getAttribute('aria-disabled')).toBe('true');
    });

    // 3R-EPISODE-FOCUS-CLAVIER (the 1, 8 Dec 2026, in the exe on Tulsa King
    // S1 E1): a mouse click left the row's target focused, so → did not seek
    // and Space played the episode again instead of pausing it.
    describe('the focus a click leaves on the target', () => {
        const press = (target: HTMLElement, pointerType?: string): void => {
            target.focus();
            const click = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
            });
            if (pointerType !== undefined) {
                Object.defineProperty(click, 'pointerType', {
                    value: pointerType,
                });
            }
            target.dispatchEvent(click);
        };

        it.each(['mouse', 'touch', 'pen'])(
            'is dropped after a %s click, which plays once',
            (pointerType) => {
                const played = jest.fn();
                fixture.componentInstance.played.subscribe(played);
                fixture.detectChanges();
                const target = q(
                    '[data-testid="episode-play-target"]'
                ) as HTMLElement;

                press(target, pointerType);

                expect(played).toHaveBeenCalledTimes(1);
                expect(document.activeElement).not.toBe(target);
            }
        );

        it('stays after Enter or Space from the keyboard, so Tab goes on from the row', () => {
            const played = jest.fn();
            fixture.componentInstance.played.subscribe(played);
            fixture.detectChanges();
            const target = q(
                '[data-testid="episode-play-target"]'
            ) as HTMLElement;

            press(target, '');

            expect(played).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(target);
        });

        it('stays after a legacy click that carries no pointer type', () => {
            fixture.detectChanges();
            const target = q(
                '[data-testid="episode-play-target"]'
            ) as HTMLElement;

            press(target);

            expect(document.activeElement).toBe(target);
        });

        it('is dropped after a mouse click while launching, which plays nothing', () => {
            const played = jest.fn();
            fixture.componentInstance.played.subscribe(played);
            fixture.componentRef.setInput('launching', true);
            fixture.detectChanges();
            const target = q(
                '[data-testid="episode-play-target"]'
            ) as HTMLElement;

            press(target, 'mouse');

            expect(played).not.toHaveBeenCalled();
            expect(document.activeElement).not.toBe(target);
        });

        it('blurs nothing after a click on a row’s title, which is no button', () => {
            const played = jest.fn();
            fixture.componentInstance.played.subscribe(played);
            fixture.detectChanges();
            const target = q(
                '[data-testid="episode-play-target"]'
            ) as HTMLElement;
            target.focus();
            const click = new MouseEvent('click', { bubbles: true });
            Object.defineProperty(click, 'pointerType', { value: 'mouse' });

            q('.episode-item__title')?.dispatchEvent(click);

            expect(played).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(target);
        });
    });

    // 4.4 point 13 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
    // a row's title is over the target now — a click on it plays, as on the
    // old `button.epTitle` (fiche-serie.md:394-395).
    it('plays from a row’s title, but not while launching', () => {
        const played = jest.fn();
        fixture.componentInstance.played.subscribe(played);
        fixture.detectChanges();

        const title = q('.episode-item__title') as HTMLElement;
        title.click();
        expect(played).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('launching', true);
        fixture.detectChanges();
        title.click();
        expect(played).toHaveBeenCalledTimes(1);
    });

    it('emits the watched toggle without playing', () => {
        const played = jest.fn();
        const toggled = jest.fn();
        fixture.componentInstance.played.subscribe(played);
        fixture.componentInstance.watchedToggled.subscribe(toggled);
        fixture.detectChanges();

        (q('[data-testid="episode-watched-toggle"]') as HTMLElement).click();

        expect(toggled).toHaveBeenCalledTimes(1);
        expect(played).not.toHaveBeenCalled();
    });

    it('keeps the actions in the DOM for every row (reserved slot)', () => {
        fixture.detectChanges();
        expect(q('.episode-item__actions')).not.toBeNull();
        expect(q('[data-testid="episode-more-button"]')).not.toBeNull();
    });

    it('renders a grid card with a number chip instead of the number column', () => {
        fixture.componentRef.setInput('layout', 'grid');
        fixture.detectChanges();

        expect(el().classList).toContain('episode-card');
        expect(q('.episode-item__number')).toBeNull();
        expect(q('.episode-item__chip')?.textContent?.trim()).toBe('3');
    });

    it('marks the still as a fallback when the season has no distinct stills', () => {
        fixture.componentRef.setInput(
            'episode',
            episode({ movie_image: 'poster.jpg' })
        );
        fixture.componentRef.setInput('showStill', false);
        fixture.detectChanges();

        expect(q('.episode-item__thumb--fallback img')).not.toBeNull();
    });

    it('leaves a failed still out', () => {
        fixture.componentRef.setInput(
            'episode',
            episode({ movie_image: 'broken.jpg' })
        );
        fixture.detectChanges();
        q('.episode-item__thumb img')?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(q('.episode-item__thumb img')).toBeNull();
        expect(q('.episode-item__thumb--fallback')).not.toBeNull();
    });

    // 4.4 point 12 (Hugo, 24 Nov 2026 at 20:23): the old sheet's row showed
    // the episode's image, else the series' poster, else its number
    // (`ep.cover ?? poster`, then `span.epVignetteNum` « 04 »;
    // fiche-serie.md:70-71, SDP:967-999). The grid is IPTVnator's: it keeps
    // its chip and its veil.
    describe('a row without its own still', () => {
        it('shows the series’ poster instead', () => {
            fixture.componentRef.setInput(
                'episode',
                episode({ movie_image: '' })
            );
            fixture.componentRef.setInput('posterUrl', 'series-poster.jpg');
            fixture.detectChanges();

            expect(q('.episode-item__thumb img')?.getAttribute('src')).toBe(
                'series-poster.jpg'
            );
            expect(q('.episode-item__still-number')).toBeNull();
        });

        // 5-AFFICHES-TAILLE-A-PROPOS-F8: at the address the sheet's head asks,
        // not the 600x900 one the provider gives.
        it('asks for the series’ poster at the size the cards ask, then as given', () => {
            const tmdb = (size: string) =>
                `https://image.tmdb.org/t/p/${size}/serie.jpg`;
            const given = tmdb('w600_and_h900_bestv2');
            const shown = () =>
                q('.episode-item__thumb img')?.getAttribute('src');
            fixture.componentRef.setInput(
                'episode',
                episode({ movie_image: '' })
            );
            fixture.componentRef.setInput('posterUrl', given);
            fixture.detectChanges();
            expect(shown()).toBe(tmdb('w342'));

            q('.episode-item__thumb img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            expect(shown()).toBe(given);
        });

        it('falls back from a broken still to the poster, then to « 03 »', () => {
            fixture.componentRef.setInput(
                'episode',
                episode({ movie_image: 'broken.jpg' })
            );
            fixture.componentRef.setInput('posterUrl', 'series-poster.jpg');
            fixture.detectChanges();
            q('.episode-item__thumb img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();

            expect(q('.episode-item__thumb img')?.getAttribute('src')).toBe(
                'series-poster.jpg'
            );

            q('.episode-item__thumb img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();

            expect(q('.episode-item__thumb img')).toBeNull();
            expect(q('.episode-item__still-number')?.textContent?.trim()).toBe(
                '03'
            );
        });

        it('writes « 03 » when there is no image at all', () => {
            fixture.componentRef.setInput(
                'episode',
                episode({ movie_image: '' })
            );
            fixture.detectChanges();

            expect(q('.episode-item__thumb img')).toBeNull();
            expect(q('.episode-item__still-number')?.textContent?.trim()).toBe(
                '03'
            );
        });

        it('leaves a grid card as it was: its chip, neither the poster nor the number', () => {
            fixture.componentRef.setInput('layout', 'grid');
            fixture.componentRef.setInput(
                'episode',
                episode({ movie_image: '' })
            );
            fixture.componentRef.setInput('posterUrl', 'series-poster.jpg');
            fixture.detectChanges();

            expect(q('.episode-item__thumb img')).toBeNull();
            expect(q('.episode-item__still-number')).toBeNull();
            expect(q('.episode-item__chip')?.textContent?.trim()).toBe('3');
        });
    });
    it('reads like the old sheet’s row: the still, « E03 » and the text, then the state and the time', () => {
        fixture.detectChanges();

        const main = q('.episode-item__main');
        expect(main?.previousElementSibling?.classList).toContain(
            'episode-item__thumb'
        );
        expect(main?.firstElementChild?.classList).toContain(
            'episode-item__number'
        );
        expect(main?.lastElementChild?.classList).toContain(
            'episode-item__text'
        );
        expect(main?.nextElementSibling?.classList).toContain(
            'episode-item__state'
        );
        const time = q('.episode-item__time');
        expect(time?.previousElementSibling?.classList).toContain(
            'episode-item__state'
        );
        expect(time?.textContent).toContain('PORTALS.DETAIL.DURATION_MINUTES');
        expect(q('.episode-item__title-row .episode-item__meta')).toBeNull();
    });

    it('draws « Lire » over the row’s own play target, hidden from assistive tech, in a row only', () => {
        fixture.detectChanges();

        const play = q('[data-testid="episode-play-button"]');
        expect(play?.tagName).toBe('SPAN');
        expect(play?.getAttribute('aria-hidden')).toBe('true');
        expect(play?.previousElementSibling?.getAttribute('data-testid')).toBe(
            'episode-watched-toggle'
        );
        expect(
            el().querySelectorAll('button[aria-label^="XTREAM.PLAY_EPISODE"]')
        ).toHaveLength(1);

        fixture.componentRef.setInput('layout', 'grid');
        fixture.detectChanges();
        expect(q('[data-testid="episode-play-button"]')).toBeNull();
    });

    it('heads the episode to go on with « À SUIVRE », not while it starts or plays, nor on a card', () => {
        const upNext = () => q('[data-testid="episode-up-next"]');
        fixture.componentRef.setInput('current', true);
        fixture.detectChanges();
        expect(upNext()?.textContent?.trim()).toBe('PORTALS.UP_NEXT');
        expect(upNext()?.nextElementSibling?.classList).toContain(
            'episode-item__title-row'
        );

        fixture.componentRef.setInput('playing', true);
        fixture.detectChanges();
        expect(upNext()).toBeNull();

        fixture.componentRef.setInput('playing', false);
        fixture.componentRef.setInput('launching', true);
        fixture.detectChanges();
        expect(upNext()).toBeNull();

        fixture.componentRef.setInput('launching', false);
        fixture.componentRef.setInput('layout', 'grid');
        fixture.detectChanges();
        expect(upNext()).toBeNull();
    });

    describe('bare row', () => {
        beforeEach(() => {
            fixture.componentRef.setInput(
                'episode',
                episode({ plot: '', movie_image: '' })
            );
            fixture.componentRef.setInput('bare', true);
        });

        it('drops the thumbnail and the description', () => {
            fixture.componentRef.setInput(
                'episode',
                episode({ plot: 'A plot' })
            );
            fixture.detectChanges();

            expect(el().classList).toContain('episode-item--bare');
            expect(q('.episode-item__thumb')).toBeNull();
            expect(q('.episode-item__description')).toBeNull();
            expect(q('.episode-item__number')?.textContent?.trim()).toBe('E03');
            expect(q('[data-testid="episode-more-button"]')).not.toBeNull();
        });

        it('shows neither the poster nor the number', () => {
            fixture.componentRef.setInput('posterUrl', 'series-poster.jpg');
            fixture.detectChanges();

            expect(q('.episode-item__thumb')).toBeNull();
            expect(q('.episode-item__still-number')).toBeNull();
        });

        it('puts the watched check inline, without a bar', () => {
            fixture.componentRef.setInput('position', position(2760));
            fixture.detectChanges();

            expect(
                q('.episode-item__title-row .episode-item__inline-check')
            ).not.toBeNull();
            expect(q('.episode-item__inline-progress')).toBeNull();
        });

        it('puts a 72px bar inline for a started episode', () => {
            fixture.componentRef.setInput('position', position(900));
            fixture.detectChanges();

            expect(
                (q('.episode-item__inline-progress i') as HTMLElement).style
                    .width
            ).toBe('33%');
            expect(q('.episode-item__inline-check')).toBeNull();
        });

        it('shows the start in the number column while launching', () => {
            fixture.componentRef.setInput('launching', true);
            fixture.detectChanges();

            expect(
                q('.episode-item__number mat-progress-spinner')
            ).not.toBeNull();
        });
    });

    /*
     * Defect #27 (window 5, 21 Nov 2026 at 01:57, in the app): beside « E01 »,
     * each « Lost in Space » row read « NF - Lost in Space - S01E01 ». Like the
     * old sheet (fiche-serie.md:74-75, D821), a row names the episode without
     * the series nor the code that repeats its number; « Épisode 1 » when
     * nothing is left.
     */
    describe('the episode name beside its number', () => {
        const titled = (title: string, episode_num = 2): XtreamSerieEpisode =>
            ({ ...episode(), title, episode_num }) as XtreamSerieEpisode;
        const shown = () =>
            q('.episode-item__title')?.textContent?.trim() ?? '';
        const target = () =>
            q('[data-testid="episode-play-target"]')?.getAttribute(
                'aria-label'
            ) ?? '';

        it('drops the series and the code the row already says', () => {
            fixture.componentRef.setInput(
                'episode',
                titled('NF - Lost in Space - S01E02 - Diamonds')
            );
            fixture.componentRef.setInput('seriesTitle', 'NF - Lost in Space');
            fixture.detectChanges();

            expect(shown()).toBe('Diamonds');
            expect(target()).toBe('XTREAM.PLAY_EPISODE: Diamonds');
        });

        it('writes « Episode N » when the title only repeated them', () => {
            fixture.componentRef.setInput(
                'episode',
                titled('NF - Lost in Space - S01E01', 1)
            );
            fixture.componentRef.setInput('seriesTitle', 'NF - Lost in Space');
            fixture.detectChanges();

            expect(shown()).toBe('PORTALS.DETAIL.EPISODE_NUMBER');
            // The play target already says the number: nothing after it.
            expect(target()).toBe('XTREAM.PLAY_EPISODE');
        });

        it('keeps a title of its own, without a series name given', () => {
            fixture.detectChanges();

            expect(shown()).toBe('Episode 3');
            expect(target()).toBe('XTREAM.PLAY_EPISODE: Episode 3');
        });

        it('names the episode the same way on the play-offline button', () => {
            downloadsShown = true;
            downloadAction = 'play';
            fixture.componentRef.setInput(
                'episode',
                titled('Lost in Space - S01E02 - Diamonds')
            );
            fixture.componentRef.setInput('seriesTitle', 'NF - Lost in Space');
            fixture.detectChanges();

            expect(q('.download-btn')?.getAttribute('aria-label')).toBe(
                'DOWNLOADS.PLAY_LOCAL: Diamonds'
            );
        });
    });
});
