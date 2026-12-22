import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelDetailsDialogComponent } from './channel-details-dialog.component';

describe('ChannelDetailsDialogComponent', () => {
    let fixture: ComponentFixture<ChannelDetailsDialogComponent>;
    let component: ChannelDetailsDialogComponent;

    const channel: Channel = {
        epgParams: 'src=test-playlist',
        group: {
            title: 'News',
        },
        http: {
            origin: 'https://provider.example.com',
            referrer: 'https://provider.example.com/list',
            'user-agent': 'IPTVnator Test',
        },
        id: 'channel-1',
        name: 'News One',
        radio: 'false',
        tvg: {
            id: 'news-one',
            logo: 'https://provider.example.com/logo.png',
            name: 'News One HD',
            rec: '5',
            url: 'https://provider.example.com/guide.xml',
        },
        url: 'https://provider.example.com/stream.m3u8',
        catchup: {
            days: '5',
            source: 'https://provider.example.com/catchup.m3u8',
            type: 'append',
        },
        timeshift: '5',
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                ChannelDetailsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: channel,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ChannelDetailsDialogComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('derives archive window and playback support from parsed catchup metadata', () => {
        expect(component.archiveDays).toBe(5);
        expect(component.catchupAvailable).toBe(true);
        expect(component.catchupPlaybackSupported).toBe(true);
        expect(component.heroStats).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    labelKey: 'CHANNELS.DETAILS_DIALOG.WINDOW',
                    translateParams: { count: 5 },
                    valueKey: 'CHANNELS.DETAILS_DIALOG.DAYS_OTHER',
                }),
            ])
        );
    });
});

describe('ChannelDetailsDialogComponent — Aurora has no radio', () => {
    it('shows no radio badge for a row still flagged radio by old data', async () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28).
        await TestBed.configureTestingModule({
            imports: [
                ChannelDetailsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        epgParams: '',
                        group: { title: 'Music' },
                        http: { origin: '', referrer: '', 'user-agent': '' },
                        id: 'station-1',
                        name: 'Jazz FM',
                        radio: 'true',
                        tvg: { id: '', logo: '', name: '', rec: '', url: '' },
                        url: 'https://provider.example.com/jazz.mp3',
                    } satisfies Channel,
                },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(ChannelDetailsDialogComponent);
        fixture.detectChanges();

        const pills = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.channel-dialog__status-pill'
            ) as NodeListOf<HTMLElement>
        );
        expect(
            pills.some((pill) =>
                pill.className.includes('channel-dialog__status-pill--radio')
            )
        ).toBe(false);
        expect(fixture.nativeElement.textContent).not.toContain(
            'CHANNELS.DETAILS_DIALOG.RADIO'
        );
    });
});
