import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TvCastService } from '@iptvnator/services';
import type {
    CastDeviceInfo,
    CastPlaybackStatus,
} from '@iptvnator/shared/interfaces';
import { castClock, TvCastBarComponent } from './tv-cast-bar.component';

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
});
