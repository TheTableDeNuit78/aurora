import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import {
    EPG_GUIDE_SOURCE,
    type EpgGuideChannel,
    type EpgGuideSource,
} from './epg-guide-source';
import { EpgGuideNowPlayingComponent } from './epg-guide-now-playing.component';
import { EpgGuideSheetService } from './epg-guide-sheet.service';

// #27 (the fenêtre 4, 22 Nov 2026 at 20:33): a click on the programme on air
// in the guide tunes its channel, and the sheet then shows what plays — with
// « Fermer le guide » and « Réduire », never « Revoir depuis le début », which
// only the I key's sheet offered (idea 17, CHOISIES.md:82). What plays offers
// it too, through the guide's own source: the hosts stay as they are.

const MINUTE = 60_000;

function programme(startOffsetMin: number, stopOffsetMin: number): EpgProgram {
    const now = Date.now();
    return {
        start: new Date(now + startOffsetMin * MINUTE).toISOString(),
        stop: new Date(now + stopOffsetMin * MINUTE).toISOString(),
        channel: 'nova',
        title: 'Global Headlines',
        desc: '',
        category: null,
    };
}

const NOVA: EpgGuideChannel = {
    id: 'nova',
    number: 1,
    name: 'Nova Info',
    logoUrl: null,
    epgKey: 'nova',
};
const HORIZON: EpgGuideChannel = { ...NOVA, id: 'horizon', number: 2 };

function render(options: {
    program: EpgProgram | null;
    canStartOver?: boolean;
    live?: boolean;
    withStartOver?: boolean;
    activeChannelId?: string | null;
    source?: boolean;
}) {
    const startOver = jest.fn();
    const ahead = jest.fn();
    const canStartOver = jest.fn(() => options.canStartOver ?? true);
    const source = {
        channels: signal([NOVA, HORIZON]),
        activeChannelId: signal(
            options.activeChannelId === undefined
                ? 'nova'
                : options.activeChannelId
        ),
        livePlayback: signal(options.live ?? true),
        catchUp: {
            canWatch: () => true,
            watch: jest.fn(),
            canStartOver,
            ahead,
            ...(options.withStartOver === false ? {} : { startOver }),
        },
    } as unknown as EpgGuideSource;
    TestBed.configureTestingModule({
        imports: [EpgGuideNowPlayingComponent],
        providers: [
            ...(options.source === false
                ? []
                : [{ provide: EPG_GUIDE_SOURCE, useValue: source }]),
            {
                provide: TranslateService,
                useValue: {
                    currentLang: 'fr',
                    defaultLang: 'fr',
                    onLangChange: NEVER,
                    onTranslationChange: NEVER,
                    onDefaultLangChange: NEVER,
                    instant: (key: string) => key,
                    get: (key: string) => of(key),
                    stream: (key: string) => of(key),
                },
            },
        ],
    });
    const fixture = TestBed.createComponent(EpgGuideNowPlayingComponent);
    fixture.componentRef.setInput('channelName', 'Nova Info');
    fixture.componentRef.setInput('program', options.program);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    return {
        fixture,
        host,
        startOver,
        ahead,
        canStartOver,
        button: () =>
            host.querySelector(
                '[data-testid="start-over"]'
            ) as HTMLButtonElement | null,
    };
}

describe('EpgGuideNowPlayingComponent, start over what plays (#27)', () => {
    it('offers « Revoir depuis le début » for the programme on air of the playing channel', () => {
        const on = programme(-20, 40);
        const { button, startOver, ahead, canStartOver } = render({
            program: on,
        });

        expect(button()?.textContent).toContain('EPG.GUIDE.START_OVER');
        expect(canStartOver).toHaveBeenCalledWith(NOVA, on);

        // As the button goes down on it (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = new MouseEvent('pointerdown', { bubbles: true });
        button()?.dispatchEvent(press);
        expect(ahead.mock.calls).toEqual([[press, NOVA, on]]);
        expect(startOver).not.toHaveBeenCalled();

        button()?.click();

        expect(startOver).toHaveBeenCalledWith(NOVA, on, [NOVA, HORIZON]);
    });

    // The I key's sheet replays with the guide's rows on screen, filters
    // applied, which the host turns into the zapping queue: the same here.
    it('replays with the rows the open guide shows, as the I key does', () => {
        const on = programme(-20, 40);
        const { button, startOver } = render({ program: on });
        const leave = TestBed.inject(EpgGuideSheetService).showRows(() => [
            HORIZON,
        ]);

        button()?.click();

        expect(startOver).toHaveBeenCalledWith(NOVA, on, [HORIZON]);
        leave();
    });

    it('leaves the focus on « Fermer le guide » once it replays', () => {
        const { host, button } = render({ program: programme(-20, 40) });
        button()?.focus();

        button()?.click();

        expect(document.activeElement?.textContent).toContain(
            'EPG.GUIDE.CLOSE'
        );
        expect(host.contains(document.activeElement)).toBe(true);
    });

    it('marks the actions, which the 48px strip lays in a row', () => {
        const { host } = render({ program: programme(-20, 40) });

        expect(
            host
                .querySelector('.now-playing__actions')
                ?.classList.contains('now-playing__actions--start-over')
        ).toBe(true);
    });

    it('keeps « Fermer le guide » as the first action', () => {
        const { host } = render({ program: programme(-20, 40) });
        const actions = Array.from(
            host.querySelectorAll('.now-playing__actions button')
        ).map((button) => button.textContent?.trim());

        expect(actions[0]).toContain('EPG.GUIDE.CLOSE');
    });

    it.each([
        ['the archive cannot take it back', { canStartOver: false }],
        ['the host cannot start over', { withStartOver: false }],
        ['it already plays from the archive', { live: false }],
        ['no channel plays', { activeChannelId: null }],
        ['the host has no guide source', { source: false }],
    ])('offers nothing when %s', (_, options) => {
        const { button } = render({ program: programme(-20, 40), ...options });

        expect(button()).toBeNull();
    });

    it('offers nothing for a programme not on air', () => {
        const { button } = render({ program: programme(10, 60) });

        expect(button()).toBeNull();
    });
});
