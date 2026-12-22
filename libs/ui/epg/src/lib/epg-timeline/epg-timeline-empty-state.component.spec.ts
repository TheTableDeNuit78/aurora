import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, NEVER } from 'rxjs';
import { EpgTimelineEmptyStateComponent } from './epg-timeline-empty-state.component';

describe('EpgTimelineEmptyStateComponent', () => {
    function render(reason: string) {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            imports: [EpgTimelineEmptyStateComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        get: () => new BehaviorSubject(''),
                        stream: () => new BehaviorSubject(''),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgTimelineEmptyStateComponent);
        fixture.componentRef.setInput('reason', reason);
        return fixture;
    }

    function create(reason: string) {
        return render(reason).componentInstance;
    }

    it('returns no preset for the "none" reason', () => {
        expect(create('none').preset()).toBeNull();
    });

    it('uses the action tone + plug icon for m3u setup', () => {
        const preset = create('m3u-needs-setup').preset();
        expect(preset?.tone).toBe('action');
        expect(preset?.icon).toBe('cable');
    });

    it('uses the warn tone for errors', () => {
        expect(create('error').preset()?.tone).toBe('warn');
    });

    it('uses a neutral tone for informational states', () => {
        expect(create('provider-no-epg').preset()?.tone).toBe('neutral');
        expect(create('channel-unmapped').preset()?.tone).toBe('neutral');
        expect(create('empty-day').preset()?.tone).toBe('neutral');
    });

    // C531 A (A2): the old app's own buttons, no longer Material's. Each
    // still does its own thing, in the same order.
    it.each([
        ['empty-day', ['jumpToday', 'jumpNearest']],
        ['m3u-needs-setup', ['openSettings']],
        ['error', ['retry']],
        ['provider-no-epg', []],
        ['channel-unmapped', []],
    ] as const)('keeps the actions of « %s »', (reason, expected) => {
        const fixture = render(reason);
        fixture.componentRef.setInput('hasOtherDays', true);
        fixture.detectChanges();
        const fired: string[] = [];
        for (const name of [
            'jumpToday',
            'jumpNearest',
            'openSettings',
            'retry',
        ] as const) {
            fixture.componentInstance[name].subscribe(() => fired.push(name));
        }
        const host = fixture.nativeElement as HTMLElement;
        const buttons = [...host.querySelectorAll('button')];
        buttons.forEach((button) => button.click());
        expect(fired).toEqual(expected);
        expect(
            buttons.every((button) => button.className === 'epg-empty__button')
        ).toBe(true);
        expect(
            host
                .querySelector('.epg-empty')
                ?.classList.contains(
                    `tone-${fixture.componentInstance.preset()?.tone}`
                )
        ).toBe(true);
    });
});
