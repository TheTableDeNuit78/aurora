import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TvCastService } from '@iptvnator/services';
import type {
    CastDeviceInfo,
    CastPlaybackStatus,
    CastQueueEntry,
} from '@iptvnator/shared/interfaces';
import {
    CAST_SEEK_HOLD_MS,
    CAST_SEEK_STEP,
    castClock,
    castSeasonGroups,
    castSeekTarget,
    TvCastBarComponent,
} from './tv-cast-bar.component';

function status(over: Partial<CastPlaybackStatus> = {}): CastPlaybackStatus {
    return {
        state: 'playing',
        deviceName: 'Freebox Player POP',
        title: 'Malfaisante',
        subtitle: 'S01E02 · Le retour',
        positionSeconds: 641,
        durationSeconds: 2700,
        index: 0,
        count: 3,
        streamUrl: 'http://provider.test/series/u/p/2.mkv',
        ...over,
    };
}

describe('castClock', () => {
    it('writes a position as a player does', () => {
        expect(castClock(0)).toBe('0:00');
        expect(castClock(65.9)).toBe('1:05');
        expect(castClock(3729)).toBe('1:02:09');
        expect(castClock(null)).toBe('0:00');
        expect(castClock(-4)).toBe('0:00');
    });
});

describe('castSeekTarget (the film bar)', () => {
    it('keeps a jump inside the film, on a whole second', () => {
        expect(castSeekTarget(1200, 2700)).toBe(1200);
        expect(castSeekTarget(99999, 2700)).toBe(2699);
        expect(castSeekTarget(2700, 2700)).toBe(2699);
        expect(castSeekTarget(-5, 2700)).toBe(0);
        expect(castSeekTarget(1234.9, 2700)).toBe(1234);
        expect(castSeekTarget(5, 0.5)).toBe(0);
        expect(castSeekTarget(Number.NaN, 2700)).toBeNull();
        expect(castSeekTarget(Number.POSITIVE_INFINITY, 2700)).toBeNull();
    });
});

describe('castSeasonGroups (C272 a)', () => {
    it('cuts the run into its seasons; a width only for one started', () => {
        const groups = castSeasonGroups([
            { label: 'S1 · É1', season: 1, seen: true, progress: 1 },
            { label: 'S1 · É2', season: 1, seen: false, progress: 0.4 },
            { label: 'S2 · É1', season: 2, seen: false, progress: null },
            // 0.1234 × 100 keeps its decimals: the width is rounded to 12.3.
            { label: 'Bonus', season: null, seen: false, progress: 0.1234 },
        ]);
        expect(groups.map((group) => group.season)).toEqual([1, 2, null]);
        expect(groups[0].rows).toEqual([
            { index: 0, label: 'S1 · É1', seen: true, width: null },
            { index: 1, label: 'S1 · É2', seen: false, width: 40 },
        ]);
        expect(groups[1].rows).toEqual([
            { index: 2, label: 'S2 · É1', seen: false, width: null },
        ]);
        expect(groups[2].rows).toEqual([
            { index: 3, label: 'Bonus', seen: false, width: 12.3 },
        ]);
    });

    it('keeps a width between 0 and 100, and none for a broken value', () => {
        const [group] = castSeasonGroups([
            { label: 'a', season: 1, seen: false, progress: 1.7 },
            { label: 'b', season: 1, seen: false, progress: -0.2 },
            { label: 'c', season: 1, seen: false, progress: Number.NaN },
        ]);
        expect(group.rows.map((row) => row.width)).toEqual([100, 0, null]);
    });
});

describe('TvCastBarComponent (C228 d)', () => {
    let fixture: ComponentFixture<TvCastBarComponent>;
    const tvStatus = signal<CastPlaybackStatus | null>(null);
    const choices = signal<{ devices: CastDeviceInfo[] } | null>(null);
    const control = jest.fn();
    const choose = jest.fn();
    const cancelChoice = jest.fn();

    const find = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
    const click = (testId: string): void => {
        find(testId)?.click();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        tvStatus.set(null);
        choices.set(null);
        control.mockReset();
        choose.mockReset();
        cancelChoice.mockReset();
        await TestBed.configureTestingModule({
            imports: [
                TvCastBarComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
            providers: [
                {
                    provide: TvCastService,
                    useValue: {
                        status: tvStatus,
                        choices,
                        active: () => {
                            const state = tvStatus()?.state;
                            return (
                                !!state &&
                                state !== 'stopped' &&
                                state !== 'error'
                            );
                        },
                        control,
                        choose,
                        cancelChoice,
                    },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(TvCastBarComponent);
        fixture.detectChanges();
    });

    it('shows nothing while the TV plays nothing', () => {
        expect(find('tv-cast-bar')).toBeNull();
        tvStatus.set(status({ state: 'stopped' }));
        fixture.detectChanges();
        expect(find('tv-cast-bar')).toBeNull();
        tvStatus.set(status({ state: 'error', error: 'lost' }));
        fixture.detectChanges();
        expect(find('tv-cast-bar')).toBeNull();
    });

    it('shows what plays on the TV, where it is, and the run', () => {
        tvStatus.set(status());
        fixture.detectChanges();
        expect(find('tv-cast-bar')).not.toBeNull();
        expect(find('tv-cast-title')?.textContent?.trim()).toBe('Malfaisante');
        expect(find('tv-cast-time')?.textContent?.trim()).toBe('10:41 / 45:00');
        expect(find('tv-cast-next')).not.toBeNull();

        tvStatus.set(status({ index: 2, durationSeconds: null }));
        fixture.detectChanges();
        expect(find('tv-cast-time')?.textContent?.trim()).toBe('10:41');
        // The last of the run, or a film: no « Épisode suivant ».
        expect(find('tv-cast-next')).toBeNull();
    });

    it('says it connects or loads instead of a time not known yet', () => {
        tvStatus.set(status({ state: 'connecting' }));
        fixture.detectChanges();
        expect(find('tv-cast-time')?.textContent?.trim()).toBe(
            'CAST.BAR.CONNECTING'
        );
        tvStatus.set(status({ state: 'buffering' }));
        fixture.detectChanges();
        expect(find('tv-cast-time')?.textContent?.trim()).toBe(
            'CAST.BAR.LOADING'
        );
    });

    it('each button sends its command — and only on a click', () => {
        tvStatus.set(status());
        fixture.detectChanges();
        expect(control).not.toHaveBeenCalled();

        click('tv-cast-toggle');
        click('tv-cast-back');
        click('tv-cast-forward');
        click('tv-cast-next');
        click('tv-cast-stop');
        expect(control.mock.calls.map(([command]) => command)).toEqual([
            { type: 'pause' },
            { type: 'seek-by', seconds: -10 },
            { type: 'seek-by', seconds: 30 },
            { type: 'next' },
            { type: 'stop' },
        ]);

        control.mockClear();
        tvStatus.set(status({ state: 'paused' }));
        fixture.detectChanges();
        click('tv-cast-toggle');
        expect(control).toHaveBeenCalledWith({ type: 'play' });
    });

    it('asks which TV when several answered, before any bar', () => {
        const devices = [
            { id: 'tv-1', name: 'Freebox Player POP', model: 'Freebox' },
            { id: 'tv-2', name: 'Salon', model: 'Chromecast' },
        ];
        choices.set({ devices });
        tvStatus.set(status());
        fixture.detectChanges();
        expect(find('tv-cast-choose')).not.toBeNull();
        expect(find('tv-cast-bar')).toBeNull();
        const buttons: HTMLButtonElement[] = Array.from(
            fixture.nativeElement.querySelectorAll(
                '[data-testid="tv-cast-device"]'
            )
        );
        expect(buttons.map((b) => b.textContent?.trim())).toEqual([
            'Freebox Player POP',
            'Salon',
        ]);
        buttons[1].click();
        expect(choose).toHaveBeenCalledWith(devices[1]);
        click('tv-cast-cancel');
        expect(cancelChoice).toHaveBeenCalledTimes(1);
    });

    describe('the « Épisodes » list (C272 a)', () => {
        // A new list each time, as each status of the TV brings one.
        const run = (): CastQueueEntry[] => [
            {
                label: 'S1 · É1 · Le début',
                season: 1,
                seen: true,
                progress: 1,
            },
            {
                label: 'S1 · É2 · Le retour',
                season: 1,
                seen: false,
                progress: 0.4,
            },
            {
                label: 'S2 · É1 · La suite',
                season: 2,
                seen: false,
                progress: null,
            },
        ];
        const playingRun = (
            over: Partial<CastPlaybackStatus> = {}
        ): CastPlaybackStatus => status({ index: 1, queue: run(), ...over });
        const all = (testId: string): HTMLButtonElement[] =>
            Array.from(
                fixture.nativeElement.querySelectorAll(
                    `[data-testid="${testId}"]`
                )
            );
        const rows = (): HTMLButtonElement[] => all('tv-cast-episode');
        const tabs = (): HTMLButtonElement[] => all('tv-cast-season');
        const inRow = (row: HTMLElement, testId: string): HTMLElement | null =>
            row.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
        const text = (testId: string): string =>
            (find(testId)?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const press = (element: HTMLElement): void => {
            element.click();
            fixture.detectChanges();
        };

        beforeEach(() => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('fr', {
                CAST: {
                    BAR: {
                        EPISODES: 'Épisodes',
                        EPISODES_COUNT: '{{count}} épisodes',
                        SEASONS: '{{count}} saisons',
                        SEASON: 'Saison {{n}}',
                        SEASON_OTHER: 'Autres',
                        SEEN: 'Vu',
                        ON_TV: 'Sur la télé',
                        CLOSE: 'Fermer',
                    },
                },
            });
            translate.use('fr');
            tvStatus.set(playingRun());
            fixture.detectChanges();
        });

        it('shows « Épisodes » only for a run of several', () => {
            expect(find('tv-cast-episodes')).not.toBeNull();
            expect(find('tv-cast-episodes-panel')).toBeNull();

            // A film alone: no list.
            tvStatus.set(status({ index: 0, count: 1, subtitle: null }));
            fixture.detectChanges();
            expect(find('tv-cast-episodes')).toBeNull();

            tvStatus.set(status({ index: 0, count: 1, queue: [run()[0]] }));
            fixture.detectChanges();
            expect(find('tv-cast-episodes')).toBeNull();
        });

        it('opens on the playing season, with the size of the run', () => {
            click('tv-cast-episodes');
            expect(find('tv-cast-episodes-panel')).not.toBeNull();
            expect(
                find('tv-cast-episodes')?.getAttribute('aria-expanded')
            ).toBe('true');
            expect(text('tv-cast-episodes-summary')).toMatch(
                /^3 épisodes\s*·\s*2 saisons$/
            );
            expect(tabs().map((tab) => tab.textContent?.trim())).toEqual([
                'Saison 1',
                'Saison 2',
            ]);
            expect(tabs()[0].getAttribute('aria-pressed')).toBe('true');
            expect(rows()).toHaveLength(2);
            expect(rows()[0].textContent).toContain('S1 · É1 · Le début');
            expect(rows()[1].textContent).toContain('S1 · É2 · Le retour');
        });

        it('marks the one on the TV, the seen one, and how far one got', () => {
            click('tv-cast-episodes');
            const [first, second] = rows();
            expect(first.getAttribute('aria-current')).toBeNull();
            expect(second.getAttribute('aria-current')).toBe('true');
            expect(
                inRow(second, 'tv-cast-episode-on')?.textContent?.trim()
            ).toBe('Sur la télé');
            expect(inRow(first, 'tv-cast-episode-on')).toBeNull();

            expect(
                inRow(first, 'tv-cast-episode-seen')?.textContent?.trim()
            ).toBe('Vu');
            expect(inRow(first, 'tv-cast-episode-progress')).toBeNull();

            expect(inRow(second, 'tv-cast-episode-seen')).toBeNull();
            expect(inRow(second, 'tv-cast-episode-progress')?.style.width).toBe(
                '40%'
            );
        });

        it('keeps the season picked while the TV plays on', () => {
            click('tv-cast-episodes');
            press(tabs()[1]);
            expect(tabs()[1].getAttribute('aria-pressed')).toBe('true');
            expect(rows()).toHaveLength(1);
            const [only] = rows();
            expect(only.textContent).toContain('S2 · É1 · La suite');
            expect(inRow(only, 'tv-cast-episode-progress')).toBeNull();
            expect(inRow(only, 'tv-cast-episode-seen')).toBeNull();
            expect(only.getAttribute('aria-current')).toBeNull();

            // The TV's next status, a second later: still season 2.
            tvStatus.set(playingRun({ positionSeconds: 642 }));
            fixture.detectChanges();
            expect(find('tv-cast-episodes-panel')).not.toBeNull();
            expect(tabs()[1].getAttribute('aria-pressed')).toBe('true');
            expect(rows()).toHaveLength(1);
            expect(rows()[0].textContent).toContain('S2 · É1 · La suite');

            // The TV moved on to it: the mark follows.
            tvStatus.set(playingRun({ index: 2 }));
            fixture.detectChanges();
            expect(rows()[0].getAttribute('aria-current')).toBe('true');
        });

        it('sends the clicked episode once, then closes', () => {
            click('tv-cast-episodes');
            press(tabs()[1]);
            press(rows()[0]);
            expect(control).toHaveBeenCalledTimes(1);
            expect(control).toHaveBeenCalledWith({
                type: 'episode',
                index: 2,
            });
            expect(find('tv-cast-episodes-panel')).toBeNull();
        });

        it('only closes on the episode already on the TV', () => {
            click('tv-cast-episodes');
            press(rows()[1]);
            expect(control).not.toHaveBeenCalled();
            expect(find('tv-cast-episodes-panel')).toBeNull();
        });

        it('closes on Échap, on « Fermer », and on « Épisodes » again', () => {
            click('tv-cast-episodes');
            const behind = jest.fn();
            document.addEventListener('keydown', behind);
            find('tv-cast-episodes-panel')?.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
            );
            document.removeEventListener('keydown', behind);
            fixture.detectChanges();
            expect(find('tv-cast-episodes-panel')).toBeNull();
            // Échap is the list's: the player behind does not get it too.
            expect(behind).not.toHaveBeenCalled();

            click('tv-cast-episodes');
            click('tv-cast-episodes-close');
            expect(find('tv-cast-episodes-panel')).toBeNull();

            click('tv-cast-episodes');
            click('tv-cast-episodes');
            expect(find('tv-cast-episodes-panel')).toBeNull();
            expect(control).not.toHaveBeenCalled();
        });

        it('shows no number of what was watched (C90 A)', () => {
            click('tv-cast-episodes');
            for (const tab of tabs()) {
                press(tab);
                const panel = text('tv-cast-episodes-panel');
                expect(panel).not.toContain('%');
                expect(panel).not.toMatch(/vus? sur/i);
            }
        });

        it('goes with the bar, and comes back closed', () => {
            click('tv-cast-episodes');
            tvStatus.set(playingRun({ state: 'stopped' }));
            fixture.detectChanges();
            expect(find('tv-cast-bar')).toBeNull();

            tvStatus.set(playingRun());
            fixture.detectChanges();
            expect(find('tv-cast-episodes')).not.toBeNull();
            expect(find('tv-cast-episodes-panel')).toBeNull();

            // A run cut down to one episode closes it too.
            click('tv-cast-episodes');
            tvStatus.set(playingRun({ index: 0, queue: [run()[0]] }));
            fixture.detectChanges();
            expect(find('tv-cast-episodes-panel')).toBeNull();
        });

        it('lists a long run of one season, without tabs', () => {
            const long = Array.from({ length: 100 }, (_, i) => ({
                label: `S1 · É${i + 1}`,
                season: 1,
                seen: false,
                progress: null,
            }));
            tvStatus.set(status({ index: 99, count: 100, queue: long }));
            fixture.detectChanges();
            click('tv-cast-episodes');
            expect(rows()).toHaveLength(100);
            expect(tabs()).toHaveLength(0);
            expect(text('tv-cast-episodes-summary')).toBe('100 épisodes');
            expect(rows()[99].getAttribute('aria-current')).toBe('true');
        });
    });

    // Hugo, 1 Dec. 2026 at 19:17: « avoir la barre du film et le mettre où
    // exactement où je veux, au lieu de cliquer plusieurs fois sur les 30
    // secondes ».
    describe('the film bar', () => {
        const seekBar = (): HTMLInputElement | null =>
            find('tv-cast-seek') as HTMLInputElement | null;
        const time = (): string | undefined =>
            find('tv-cast-time')?.textContent?.trim();
        /** The finger moves the bar (`input`) or lets it go (`change`). */
        const slide = (seconds: number, type: 'input' | 'change'): void => {
            const bar = seekBar();
            if (!bar) throw new Error('no film bar');
            bar.value = String(seconds);
            bar.dispatchEvent(new Event(type));
            fixture.detectChanges();
        };
        const tvAt = (positionSeconds: number): void => {
            tvStatus.set(status({ positionSeconds }));
            fixture.detectChanges();
        };

        beforeEach(() => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('fr', {
                CAST: {
                    BAR: {
                        SEEK: 'Position de lecture',
                        SEEK_VALUE: '{{position}} sur {{duration}}',
                    },
                },
            });
            translate.use('fr');
            tvAt(641);
        });

        afterEach(() => jest.useRealTimers());

        it('shows where the TV is, as long as the film', () => {
            const bar = seekBar();
            expect(bar?.type).toBe('range');
            expect(bar?.min).toBe('0');
            expect(bar?.max).toBe('2700');
            expect(bar?.step).toBe(String(CAST_SEEK_STEP));
            // 641 s (640 where the step rounds it): never the default max 100,
            // which a value set before its max would be clamped to.
            expect(['640', '641']).toContain(bar?.value);
            expect(fixture.componentInstance.shownPosition()).toBe(641);
            expect(time()).toBe('10:41 / 45:00');
            expect(bar?.getAttribute('aria-label')).toBe('Position de lecture');
            expect(bar?.getAttribute('aria-valuetext')).toBe('10:41 sur 45:00');
            expect(fixture.componentInstance.seekRatio()).toBeCloseTo(
                641 / 2700
            );
            expect(control).not.toHaveBeenCalled();
        });

        it('has no bar without a duration, nor while starting', () => {
            const starting: Partial<CastPlaybackStatus>[] = [
                { durationSeconds: null },
                { durationSeconds: 0 },
                { state: 'connecting' },
                { state: 'loading' },
            ];
            for (const over of starting) {
                tvStatus.set(status(over));
                fixture.detectChanges();
                expect(seekBar()).toBeNull();
            }
            // Buffering, paused: the duration is known, the bar stays.
            for (const state of ['buffering', 'paused'] as const) {
                tvStatus.set(status({ state }));
                fixture.detectChanges();
                expect(seekBar()).not.toBeNull();
            }
        });

        it('moves the time with the finger, and sends nothing yet', () => {
            slide(1200, 'input');
            expect(time()).toBe('20:00 / 45:00');
            expect(seekBar()?.getAttribute('aria-valuetext')).toBe(
                '20:00 sur 45:00'
            );
            slide(1500, 'input');
            expect(time()).toBe('25:00 / 45:00');
            expect(control).not.toHaveBeenCalled();

            // While the TV buffers, the finger's time still shows.
            tvStatus.set(status({ state: 'buffering' }));
            fixture.detectChanges();
            expect(time()).toBe('25:00 / 45:00');
        });

        it('keeps the thumb under the finger while the TV plays on', () => {
            slide(1200, 'input');
            tvAt(642);
            tvAt(643);
            expect(seekBar()?.value).toBe('1200');
            expect(fixture.componentInstance.shownPosition()).toBe(1200);
            expect(time()).toBe('20:00 / 45:00');
            // The value bound to the bar stays the one before the slide:
            // the page writes nothing in it while the finger holds it.
            expect(fixture.componentInstance.barValue()).toBe(641);
            slide(1500, 'input');
            expect(fixture.componentInstance.barValue()).toBe(641);
            expect(control).not.toHaveBeenCalled();
        });

        it('drops the aim of a slide let go where it began', () => {
            jest.useFakeTimers();
            slide(900, 'input');
            slide(640, 'input');
            // No `change` (the value is back where it was): the lift settles.
            seekBar()?.dispatchEvent(new Event('pointerup'));
            fixture.detectChanges();
            // Not before the release's own `change` could come.
            expect(fixture.componentInstance.aim()).toBe(640);
            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(fixture.componentInstance.aim()).toBeNull();
            tvAt(650);
            expect(time()).toBe('10:50 / 45:00');
            expect(fixture.componentInstance.barValue()).toBe(650);
            expect(control).not.toHaveBeenCalled();
        });

        it('still sends the jump when the lift comes before `change`', () => {
            jest.useFakeTimers();
            slide(900, 'input');
            seekBar()?.dispatchEvent(new Event('pointercancel'));
            slide(900, 'change');
            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(control).toHaveBeenCalledTimes(1);
            expect(control).toHaveBeenCalledWith({
                type: 'seek-to',
                seconds: 900,
            });
            expect(time()).toBe('15:00 / 45:00');
        });

        it('sends one seek-to on the release, then follows the TV', () => {
            slide(1200, 'input');
            slide(1200, 'change');
            expect(control).toHaveBeenCalledTimes(1);
            expect(control).toHaveBeenCalledWith({
                type: 'seek-to',
                seconds: 1200,
            });
            expect(fixture.componentInstance.aim()).toBeNull();

            // A status from before the jump: the thumb does not fall back.
            tvAt(644);
            expect(time()).toBe('20:00 / 45:00');
            expect(seekBar()?.value).toBe('1200');
            // The TV got there: its status leads again.
            tvAt(1201);
            expect(time()).toBe('20:01 / 45:00');
            tvAt(1300);
            expect(time()).toBe('21:40 / 45:00');
            expect(seekBar()?.value).toBe('1300');
            expect(control).toHaveBeenCalledTimes(1);
        });

        it('lets the TV lead again when it never reaches the jump', () => {
            jest.useFakeTimers();
            slide(1200, 'change');
            expect(control).toHaveBeenCalledTimes(1);
            tvAt(650);
            expect(time()).toBe('20:00 / 45:00');
            jest.advanceTimersByTime(CAST_SEEK_HOLD_MS - 1);
            fixture.detectChanges();
            expect(time()).toBe('20:00 / 45:00');
            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(time()).toBe('10:50 / 45:00');
        });

        it('keys move the bar from the jump just sent', () => {
            slide(1200, 'change');
            // ← on the bar: the browser takes one step off what it shows.
            slide(1190, 'input');
            slide(1190, 'change');
            expect(control.mock.calls.map(([command]) => command)).toEqual([
                { type: 'seek-to', seconds: 1200 },
                { type: 'seek-to', seconds: 1190 },
            ]);
        });

        it('a step forward stays on the bar until the TV gets there', () => {
            // → on the bar from 641 (shown 640): 650, 9 s from the TV.
            slide(650, 'change');
            expect(control).toHaveBeenCalledWith({
                type: 'seek-to',
                seconds: 650,
            });
            expect(time()).toBe('10:50 / 45:00');
            expect(seekBar()?.value).toBe('650');
            tvAt(650);
            expect(time()).toBe('10:50 / 45:00');
            tvAt(660);
            expect(time()).toBe('11:00 / 45:00');
        });

        it('keeps a jump inside the film', () => {
            fixture.componentInstance.aimAt('99999');
            fixture.detectChanges();
            expect(time()).toBe('44:59 / 45:00');
            fixture.componentInstance.jumpTo('99999');
            fixture.componentInstance.jumpTo('-30');
            expect(control.mock.calls.map(([command]) => command)).toEqual([
                { type: 'seek-to', seconds: 2699 },
                { type: 'seek-to', seconds: 0 },
            ]);
            // Not a number: nothing leaves, the aim stays as it was.
            control.mockClear();
            fixture.componentInstance.aimAt('abc');
            fixture.componentInstance.jumpTo('abc');
            expect(fixture.componentInstance.aim()).toBeNull();
            expect(control).not.toHaveBeenCalled();
        });

        it('sends nothing when let go where the bar already was', () => {
            // 641 s sits at 640 on the step: letting go there is no jump.
            slide(640, 'input');
            slide(640, 'change');
            expect(control).not.toHaveBeenCalled();
            expect(fixture.componentInstance.aim()).toBeNull();
            expect(time()).toBe('10:41 / 45:00');
            // One step on is a jump.
            slide(650, 'change');
            expect(control).toHaveBeenCalledTimes(1);
            expect(control).toHaveBeenCalledWith({
                type: 'seek-to',
                seconds: 650,
            });
            // The same far jump again, before the TV got there: once only.
            control.mockClear();
            slide(1200, 'change');
            slide(1200, 'change');
            expect(control).toHaveBeenCalledTimes(1);
        });

        it('drops the aim when the bar goes mid-slide', () => {
            slide(1200, 'input');
            tvStatus.set(status({ state: 'stopped' }));
            fixture.detectChanges();
            expect(find('tv-cast-bar')).toBeNull();
            tvAt(641);
            expect(fixture.componentInstance.aim()).toBeNull();
            expect(time()).toBe('10:41 / 45:00');

            // Loading hides the bar, not the panel: the aim drops too.
            slide(1500, 'input');
            tvStatus.set(status({ state: 'loading' }));
            fixture.detectChanges();
            expect(seekBar()).toBeNull();
            tvAt(642);
            expect(time()).toBe('10:42 / 45:00');
            expect(control).not.toHaveBeenCalled();
        });

        it('drops the jump sent when the bar goes', () => {
            slide(1200, 'change');
            tvStatus.set(status({ state: 'loading' }));
            fixture.detectChanges();
            tvAt(645);
            expect(time()).toBe('10:45 / 45:00');
            expect(control).toHaveBeenCalledTimes(1);
        });
    });
});
