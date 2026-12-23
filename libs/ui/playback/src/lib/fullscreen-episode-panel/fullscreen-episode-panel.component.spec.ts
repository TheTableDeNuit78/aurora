import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { FullscreenEpisodePanelComponent } from './fullscreen-episode-panel.component';
import type {
    FullscreenEpisodePanelItem,
    FullscreenEpisodePanelSeason,
} from './fullscreen-episode-panel.util';

function item(
    id: number,
    seasonKey: string,
    episodeNumber: number,
    overrides: Partial<FullscreenEpisodePanelItem> = {}
): FullscreenEpisodePanelItem {
    return {
        id,
        seasonKey,
        episodeNumber,
        label: `S0${seasonKey}E0${episodeNumber}`,
        title: `Episode ${episodeNumber}`,
        name: `Episode ${episodeNumber}`,
        thumbnailUrl: null,
        overview: '',
        durationLabel: null,
        progressPercent: null,
        watched: false,
        isPlaying: false,
        episode: { id: String(id) },
        ...overrides,
    };
}

function seasons(playingId: number | null): FullscreenEpisodePanelSeason[] {
    return [
        {
            key: '1',
            loadState: 'loaded',
            episodes: [
                item(11, '1', 1, {
                    isPlaying: playingId === 11,
                    watched: true,
                    progressPercent: 100,
                }),
                item(12, '1', 2, {
                    isPlaying: playingId === 12,
                    thumbnailUrl: 'https://img.test/12.jpg',
                    overview: 'A rescue signal.',
                    durationLabel: '45 min',
                    progressPercent: 30,
                }),
            ],
        },
        {
            key: '2',
            loadState: 'loaded',
            episodes: [item(21, '2', 1, { isPlaying: playingId === 21 })],
        },
        { key: '3', loadState: 'loading', episodes: [] },
    ];
}

describe('FullscreenEpisodePanelComponent', () => {
    let fixture: ComponentFixture<FullscreenEpisodePanelComponent>;
    let component: FullscreenEpisodePanelComponent;

    const rows = (): HTMLButtonElement[] =>
        Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-test-id="fullscreen-episode-panel-episode"]'
            )
        );
    const pills = (): HTMLButtonElement[] =>
        Array.from(
            fixture.nativeElement.querySelectorAll('.season-tabs__pill')
        );

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                FullscreenEpisodePanelComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(FullscreenEpisodePanelComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
    });

    it('opens on the playing episode’s season and renders its rows with still, fallback numeral, marker and progress', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();

        expect(component.selectedSeasonKey()).toBe('1');
        expect(
            pills().map((pill) => pill.getAttribute('aria-selected'))
        ).toEqual(['true', 'false', 'false']);
        const [first, second] = rows();
        expect(rows()).toHaveLength(2);
        // No still: its number stands in, as on the series sheet.
        expect(
            first.querySelector('.episode-panel__number')?.textContent?.trim()
        ).toBe('01');
        expect(
            first.querySelector('.episode-panel__code')?.textContent?.trim()
        ).toBe('E01');
        expect(first.querySelector('.episode-panel__watched')).not.toBeNull();
        expect(first.getAttribute('aria-current')).toBeNull();
        // Still, overview, runtime, marker and progress on the playing row.
        expect(
            second.querySelector<HTMLImageElement>('.episode-panel__still')?.src
        ).toBe('https://img.test/12.jpg');
        expect(second.getAttribute('aria-current')).toBe('true');
        expect(
            second.querySelector('.episode-panel__playing-badge')
        ).not.toBeNull();
        expect(
            second
                .querySelector('.episode-panel__overview')
                ?.textContent?.trim()
        ).toBe('A rescue signal.');
        expect(
            second
                .querySelector('.episode-panel__duration')
                ?.textContent?.trim()
        ).toBe('45 min');
        expect(
            second.querySelector<HTMLElement>('.episode-panel__progress-bar')
                ?.style.width
        ).toBe('30%');
        // A watched playing row shows the marker, not the check.
        expect(second.querySelector('.episode-panel__watched')).toBeNull();
    });

    it('associates season tabs with the episode panel while preserving its list', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();
        const panel: HTMLElement =
            fixture.nativeElement.querySelector('[role="tabpanel"]');
        expect(panel.id).toBe(pills()[0].getAttribute('aria-controls'));
        expect(panel.getAttribute('aria-labelledby')).toBe(pills()[0].id);
        expect(panel.querySelector('ul')).not.toBeNull();
        pills()[0].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'End',
                bubbles: true,
                cancelable: true,
            })
        );
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('3');
        expect(panel.getAttribute('aria-labelledby')).toBe(pills()[2].id);
        expect(pills().map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
    });

    it('falls back to the numeral tile when a still fails to load', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();

        const playingRow = rows()[1];
        expect(
            playingRow.querySelector('.episode-panel__still')
        ).not.toBeNull();
        playingRow
            .querySelector('.episode-panel__still')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(playingRow.querySelector('.episode-panel__still')).toBeNull();
        expect(
            playingRow
                .querySelector('.episode-panel__number')
                ?.textContent?.trim()
        ).toBe('02');
    });

    it('names a row by its own name, else « Episode 2 », and says it was watched', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                DETAIL: { EPISODE_NUMBER: 'Episode {{episode}}' },
                NOW_PLAYING: 'Now playing',
            },
            XTREAM: { WATCHED: 'Watched' },
        });
        translate.use('en');
        fixture.componentRef.setInput('seasons', [
            {
                key: '1',
                loadState: 'loaded',
                episodes: [
                    item(11, '1', 1, {
                        title: 'NF - Lost in Space - S01E01 - Impact',
                        name: 'Impact',
                        watched: true,
                    }),
                    item(12, '1', 2, {
                        title: 'NF - Lost in Space - S01E02',
                        name: '',
                        isPlaying: true,
                        watched: true,
                    }),
                ],
            },
        ]);
        fixture.detectChanges();

        // What a screen reader says: the picture, its number and its check
        // are hidden from it.
        const said = (row: HTMLElement) => {
            const copy = row.cloneNode(true) as HTMLElement;
            copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) =>
                hidden.remove()
            );
            return (copy.textContent ?? '')
                .split(/[ \n]+/)
                .join(' ')
                .trim();
        };
        expect(rows().map(said)).toEqual([
            'E01 Impact Watched',
            'E02 Now playing Episode 2',
        ]);
    });

    it('marks the row that plays over its title and keeps the ▶ for the others', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();

        const [first, second] = rows();
        expect(
            first.querySelector('.episode-panel__play-glyph')
        ).not.toBeNull();
        expect(first.querySelector('.episode-panel__now-playing')).toBeNull();
        expect(second.querySelector('.episode-panel__play-glyph')).toBeNull();
        expect(
            second.querySelector('.episode-panel__meta')?.firstElementChild
                ?.className
        ).toBe('episode-panel__now-playing');
    });

    it('emits a picked episode but ignores a click on the playing one', () => {
        const picked: FullscreenEpisodePanelItem[] = [];
        fixture.componentRef.setInput('seasons', seasons(12));
        component.episodeSelected.subscribe((picked_) => picked.push(picked_));
        fixture.detectChanges();

        const [first, second] = rows();
        second.click();
        expect(picked).toEqual([]);
        first.click();
        expect(picked.map((row) => row.id)).toEqual([11]);
    });

    it('switches seasons from the tabs, relays the pick to the host and offers the way back to the playing episode', () => {
        const selected: string[] = [];
        fixture.componentRef.setInput('seasons', seasons(12));
        component.seasonSelected.subscribe((key) => selected.push(key));
        fixture.detectChanges();

        pills()[1].click();
        fixture.detectChanges();
        expect(selected).toEqual(['2']);
        expect(component.selectedSeasonKey()).toBe('2');
        expect(rows().map((row) => row.dataset.episodeId)).toEqual(['21']);

        const back = fixture.nativeElement.querySelector(
            '[data-testid="back-to-playing"]'
        ) as HTMLButtonElement;
        expect(back).not.toBeNull();
        back.click();
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('1');
        // Coming back is a local move, not a host selection.
        expect(selected).toEqual(['2']);
    });

    it('shows the season strip with poster, name and count, follows the tab and folds on a dead image', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                SEASON_TAB: 'Season {{number}}',
                EPISODE_COUNT_ONE: '1 episode',
                EPISODE_COUNT_OTHER: '{{count}} episodes',
            },
        });
        translate.use('en');
        const withPosters = seasons(12).map((season) =>
            season.key === '1'
                ? { ...season, posterUrl: 'https://img.test/season-1.jpg' }
                : season
        );
        fixture.componentRef.setInput('seasons', withPosters);
        fixture.detectChanges();

        const strip = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="fullscreen-episode-panel-season"]'
            ) as HTMLElement | null;
        expect(
            strip()?.querySelector<HTMLImageElement>(
                '.episode-panel__season-poster'
            )?.src
        ).toBe('https://img.test/season-1.jpg');
        expect(
            strip()
                ?.querySelector('.episode-panel__season-name')
                ?.textContent?.trim()
        ).toBe('Season 1');
        expect(
            strip()
                ?.querySelector('.episode-panel__season-count')
                ?.textContent?.trim()
        ).toBe('2 episodes');

        // Season two has no poster: the strip is withheld, tabs stay.
        pills()[1].click();
        fixture.detectChanges();
        expect(strip()).toBeNull();
        expect(pills()).toHaveLength(3);

        pills()[0].click();
        fixture.detectChanges();
        strip()
            ?.querySelector('.episode-panel__season-poster')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(strip()).toBeNull();
    });

    it('shows a text-only season menu for a long series, posters or not', () => {
        const many: FullscreenEpisodePanelSeason[] = Array.from(
            { length: 7 },
            (_, index) => ({
                key: String(index + 1),
                loadState: 'loaded',
                episodes: [item(10 * (index + 1), String(index + 1), 1)],
                posterUrl: `https://img.test/season-${index + 1}.jpg`,
            })
        );
        fixture.componentRef.setInput('seasons', many);
        fixture.detectChanges();

        expect(pills()).toHaveLength(0);
        const trigger = fixture.nativeElement.querySelector(
            '[data-testid="season-dropdown"]'
        ) as HTMLButtonElement;
        expect(trigger.querySelector('img')).toBeNull();
        trigger.click();
        fixture.detectChanges();
        expect(
            document.querySelectorAll('.season-tabs-menu .mat-mdc-menu-item')
        ).toHaveLength(7);
        expect(document.querySelectorAll('.season-tabs-menu img')).toHaveLength(
            0
        );
    });

    it('leaves the count out of the menu for a season still loading or not asked for', () => {
        // Lazy Stalker VOD: an unanswered season's empty list is not a count.
        const many: FullscreenEpisodePanelSeason[] = Array.from(
            { length: 7 },
            (_, index) => ({
                key: String(index + 1),
                loadState: 'loaded',
                episodes: [item(10 * (index + 1), String(index + 1), 1)],
            })
        );
        many[5] = { key: '6', loadState: 'unloaded', episodes: [] };
        many[6] = { key: '7', loadState: 'loading', episodes: [] };
        fixture.componentRef.setInput('seasons', many);
        fixture.detectChanges();

        (
            fixture.nativeElement.querySelector(
                '[data-testid="season-dropdown"]'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        const items = Array.from(
            document.querySelectorAll('.season-tabs-menu .mat-mdc-menu-item')
        );
        const countOf = (item: Element) =>
            item.querySelector('[data-testid="season-menu-count"]');
        expect(items).toHaveLength(7);
        // Raw key here: this harness loads no translations.
        expect(countOf(items[0])?.textContent).toContain(
            'PORTALS.EPISODE_COUNT_ONE'
        );
        expect(countOf(items[5])).toBeNull();
        expect(countOf(items[6])).toBeNull();
    });

    it('withholds the season strip for a one-season series', () => {
        const [first] = seasons(12);
        fixture.componentRef.setInput('seasons', [
            { ...first, posterUrl: 'https://img.test/season-1.jpg' },
        ]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="fullscreen-episode-panel-season"]'
            )
        ).toBeNull();
        expect(rows()).toHaveLength(2);
    });

    it('shows a pending season as loading and a loaded empty season as empty', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();

        pills()[2].click();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="fullscreen-episode-panel-loading"]'
            )
        ).not.toBeNull();

        fixture.componentRef.setInput('seasons', [
            ...seasons(12).slice(0, 2),
            { key: '3', loadState: 'loaded', episodes: [] },
        ]);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="fullscreen-episode-panel-empty"]'
            )
        ).not.toBeNull();
        expect(rows()).toHaveLength(0);
    });

    it('offers a retry for an unanswered season, since the tabs never re-emit the selected key', () => {
        const selected: string[] = [];
        fixture.componentRef.setInput('seasons', [
            ...seasons(12).slice(0, 2),
            { key: '3', loadState: 'unloaded', episodes: [] },
        ]);
        component.seasonSelected.subscribe((key) => selected.push(key));
        fixture.detectChanges();

        pills()[2].click();
        fixture.detectChanges();
        expect(selected).toEqual(['3']);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="fullscreen-episode-panel-loading"]'
            )
        ).toBeNull();

        pills()[2].click();
        expect(selected).toEqual(['3']);
        expect(
            fixture.nativeElement.querySelector(
                '.episode-panel__state--failed[data-test-id="fullscreen-episode-panel-unloaded"]'
            )
        ).not.toBeNull();
        const retry = fixture.nativeElement.querySelector(
            '[data-test-id="fullscreen-episode-panel-retry"]'
        ) as HTMLButtonElement;
        retry.click();
        expect(selected).toEqual(['3', '3']);
    });

    it('keeps the rows as buttons inside list items', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();

        const list = fixture.nativeElement.querySelector(
            '[data-test-id="fullscreen-episode-panel-list"]'
        ) as HTMLElement;
        expect(list.tagName).toBe('UL');
        for (const row of rows()) {
            expect(row.tagName).toBe('BUTTON');
            expect(row.getAttribute('role')).toBeNull();
            expect(row.parentElement?.tagName).toBe('LI');
        }
    });

    it('keeps the user’s tab through progress rebuilds but follows playback into another season', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();
        pills()[1].click();
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('2');

        // A progress tick rebuilds the season objects; same playing season.
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('2');

        // Autoplay carried playback into season 2 while the user looked at
        // season 1: the tab jumps to the episode on screen.
        pills()[0].click();
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('1');
        fixture.componentRef.setInput('seasons', seasons(21));
        fixture.detectChanges();
        expect(component.selectedSeasonKey()).toBe('2');
    });

    it('centers the playing row in the list when the panel opens, without touching the page', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.componentRef.setInput('open', false);
        fixture.detectChanges();

        const list = fixture.nativeElement.querySelector(
            '[data-test-id="fullscreen-episode-panel-list"]'
        ) as HTMLElement;
        const playingRow = rows()[1];
        Object.defineProperty(list, 'clientHeight', { value: 400 });
        Object.defineProperty(playingRow, 'offsetTop', { value: 900 });
        Object.defineProperty(playingRow, 'offsetHeight', { value: 100 });
        expect(list.scrollTop).toBe(0);

        fixture.componentRef.setInput('open', true);
        fixture.detectChanges();
        // 900 - 400 / 2 + 100 / 2
        expect(list.scrollTop).toBe(750);

        // The user scrolls away; a progress rebuild must not drag them back.
        list.scrollTop = 0;
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.detectChanges();
        expect(list.scrollTop).toBe(0);
    });

    // 5-EPISODE-SUIVANTS-SOUS-L-ECRAN-F7: the rail's own spec holds the rest
    // of the rule, and the web e2e the rows as a real browser draws them.
    it.each([
        ['left alone', 0],
        ['scrolled by the user meanwhile', 300],
    ])(
        'builds the rows in sight first, then the others above and below a list %s, which stays where it is',
        async (_name, scrolledUp) => {
            const frames: FrameRequestCallback[] = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => frames.push(callback)
            );
            fixture.destroy();
            fixture = TestBed.createComponent(FullscreenEpisodePanelComponent);
            const episodes = Array.from({ length: 120 }, (_, index) =>
                item(1000 + index, '1', index + 1, { isPlaying: index === 59 })
            );
            fixture.componentRef.setInput('seasons', [
                { key: '1', loadState: 'loaded', episodes },
            ]);
            fixture.detectChanges();

            // jsdom's window is 768 px high: 5 rows on each side, 80 px or more.
            const built = () =>
                rows().map((row) => Number(row.dataset['episodeId']) - 999);
            expect(built()).toEqual(
                Array.from({ length: 11 }, (_, index) => 55 + index)
            );
            const rooms: HTMLElement[] = Array.from(
                fixture.nativeElement.querySelectorAll('.episode-panel__room')
            );
            expect(rooms.map((room) => room.style.height)).toEqual([
                `${54 * 80}px`,
                `${55 * 80}px`,
            ]);

            // A summary makes a row 109.4 px high; a scroll lands on a pixel.
            const list = rows()[0].closest('ul') as HTMLElement;
            let scrolled = 4700;
            Object.defineProperty(list, 'scrollTop', {
                get: () => scrolled,
                set: (top: number) => (scrolled = Math.round(top)),
            });
            const tall = (line: Element): number =>
                parseFloat((line as HTMLElement).style.height) || 109.4;
            jest.spyOn(
                Element.prototype,
                'getBoundingClientRect'
            ).mockImplementation(function (this: Element) {
                const lines = Array.from(list.children);
                const line = lines.indexOf(this.closest('li') as Element);
                const above = lines.slice(0, Math.max(0, line));
                return {
                    top:
                        line < 0
                            ? 0
                            : above.reduce((sum, one) => sum + tall(one), 0) -
                              scrolled,
                } as DOMRect;
            });
            const playingTop = (): number =>
                rows()
                    .find((row) => row.getAttribute('aria-current') === 'true')
                    ?.getBoundingClientRect().top ?? NaN;

            let top = playingTop();
            const seen: number[] = [];
            for (let lot = 0; lot < 3; lot++) {
                frames.splice(0).forEach((frame) => frame(0));
                await new Promise((done) => setTimeout(done, 0));
                fixture.detectChanges();
                seen.push(rows().length);
                // Half a pixel at most, and never one lot's on the next one's.
                expect(Math.abs(playingTop() - top)).toBeLessThan(0.501);
                if (lot === 0 && scrolledUp) {
                    list.scrollTop -= scrolledUp;
                    top = playingTop();
                }
            }
            expect(seen).toEqual([59, 107, 120]);
        }
    );

    it('leaves the list where it is when the playing row is already fully visible', () => {
        fixture.componentRef.setInput('seasons', seasons(12));
        fixture.componentRef.setInput('open', false);
        fixture.detectChanges();

        const list = fixture.nativeElement.querySelector(
            '[data-test-id="fullscreen-episode-panel-list"]'
        ) as HTMLElement;
        const playingRow = rows()[1];
        Object.defineProperty(list, 'clientHeight', { value: 400 });
        // Fully inside the 0..400 view: centring would move the list to 150.
        Object.defineProperty(playingRow, 'offsetTop', { value: 300 });
        Object.defineProperty(playingRow, 'offsetHeight', { value: 100 });

        fixture.componentRef.setInput('open', true);
        fixture.detectChanges();

        expect(list.scrollTop).toBe(0);
    });
});
