import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import type { EpgItemDialogData } from '../epg-item-description/epg-item-description.component';
import { EpgGuideNowPlayingComponent } from './epg-guide-now-playing.component';
import { EpgGuideSheetService } from './epg-guide-sheet.service';

const MINUTE = 60_000;

/** The key, then its parameters, so a test can read what was asked for. */
function label(key: string, params?: Record<string, unknown>): string {
    return params && Object.keys(params).length
        ? `${key} ${JSON.stringify(params)}`
        : key;
}

function programme(
    startOffsetMin: number,
    stopOffsetMin: number,
    extra: Partial<EpgProgram> = {}
): EpgProgram {
    const now = Date.now();
    return {
        start: new Date(now + startOffsetMin * MINUTE).toISOString(),
        stop: new Date(now + stopOffsetMin * MINUTE).toISOString(),
        channel: 'nova',
        title: 'Le Grand Débat du mardi',
        desc: 'Trois maires et deux économistes.',
        category: 'Débat',
        ...extra,
    };
}

function render(
    program: EpgProgram | null,
    collapsed = false,
    extra: {
        schedule?: EpgProgram[];
        channelLogo?: string;
        /** The words shown for a key; the key itself by default. */
        translate?: (key: string, params?: Record<string, unknown>) => string;
    } = {}
) {
    const translate = extra.translate ?? label;
    TestBed.configureTestingModule({
        imports: [EpgGuideNowPlayingComponent],
        providers: [
            {
                provide: TranslateService,
                useValue: {
                    currentLang: 'en',
                    defaultLang: 'en',
                    onLangChange: NEVER,
                    onTranslationChange: NEVER,
                    onDefaultLangChange: NEVER,
                    instant: translate,
                    get: (key: string, params?: Record<string, unknown>) =>
                        of(translate(key, params)),
                    stream: (key: string, params?: Record<string, unknown>) =>
                        of(translate(key, params)),
                },
            },
        ],
    });
    const fixture = TestBed.createComponent(EpgGuideNowPlayingComponent);
    fixture.componentRef.setInput('channelName', 'Nova Info');
    fixture.componentRef.setInput('program', program);
    fixture.componentRef.setInput('collapsed', collapsed);
    if (extra.schedule) {
        fixture.componentRef.setInput('schedule', extra.schedule);
    }
    if (extra.channelLogo !== undefined) {
        fixture.componentRef.setInput('channelLogo', extra.channelLogo);
    }
    fixture.detectChanges();
    return {
        component: fixture.componentInstance,
        host: fixture.nativeElement as HTMLElement,
        fixture,
    };
}

const text = (element: Element | null) =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

// Idée 2 « La frise sous l'image » (`notes/maquettes-validees/guide-tv.html`,
// `.i2-fiche`): the sheet beside the image reads « Nova Info · 20:45 – 22:15 ·
// il reste 1 h 03 », then its pills. The tall layout itself is CSS (a
// container query on the strip's height); these tests pin what it shows.
describe('EpgGuideNowPlayingComponent, Idée 2', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('says how long the programme on now has left, in whole minutes rounded up', () => {
        expect(render(programme(-20, 63)).component.remaining()).toEqual({
            key: 'EPG.GUIDE.LEFT_HOURS_MINUTES',
            params: { hours: 1, minutes: '03' },
        });
        TestBed.resetTestingModule();
        expect(render(programme(-5, 24.5)).component.remaining()).toEqual({
            key: 'EPG.GUIDE.LEFT_MINUTES',
            params: { minutes: 25 },
        });
        TestBed.resetTestingModule();
        expect(render(programme(-5, 120)).component.remaining()).toEqual({
            key: 'EPG.GUIDE.LEFT_HOURS',
            params: { hours: 2 },
        });
        TestBed.resetTestingModule();
        // Over, or not started: nothing is left to count.
        expect(render(programme(-90, -10)).component.remaining()).toBeNull();
        TestBed.resetTestingModule();
        expect(render(programme(10, 70)).component.remaining()).toBeNull();
    });

    it('lines up the channel, the hours and the time left above the title, then the pills', () => {
        const { host } = render(programme(-20, 63));
        const eyebrow = Array.from(
            host.querySelectorAll('.now-playing__eyebrow > span')
        ).map((span) => span.className || 'channel');
        expect(eyebrow).toEqual([
            'channel',
            'now-playing__hours',
            'now-playing__left',
            'now-playing__on',
        ]);
        expect(text(host.querySelector('.now-playing__hours'))).toMatch(
            /^\d\d:\d\d – \d\d:\d\d$/
        );
        expect(text(host.querySelector('.now-playing__left'))).toBe(
            'EPG.GUIDE.LEFT_HOURS_MINUTES {"hours":1,"minutes":"03"}'
        );
        const inside = (selector: string) =>
            Array.from(host.querySelector(selector)!.children).map(
                (child) => child.className
            );
        expect(inside('.now-playing__body')).toEqual([
            'now-playing__eyebrow',
            'now-playing__title',
            'now-playing__tags',
            'now-playing__rest',
        ]);
        expect(inside('.now-playing__rest')).toEqual([
            'now-playing__desc',
            'now-playing__progress',
        ]);
        expect(
            Array.from(host.querySelectorAll('.now-playing__tag')).map(text)
        ).toEqual(['Débat', 'EPG.GUIDE.LIVE_TAG']);
    });

    it('drops the pills when collapsed, the category pill without a category, and the hours without a programme', () => {
        // The lock of the cause: the click asks at once, and the strip is
        // folded at that same drawing.
        const open = render(programme(-20, 63));
        open.component.collapsedChange.subscribe((collapsed) =>
            open.fixture.componentRef.setInput('collapsed', collapsed)
        );
        const press = () => {
            open.host
                .querySelector<HTMLButtonElement>('[aria-expanded]')
                ?.click();
            open.fixture.detectChanges();
            return open.host.querySelector('.now-playing__tags');
        };
        expect(press()).toBeNull();
        expect(press()).not.toBeNull();
        TestBed.resetTestingModule();
        expect(
            Array.from(
                render(
                    programme(-20, 63, { category: null })
                ).host.querySelectorAll('.now-playing__tag')
            ).map(text)
        ).toEqual(['EPG.GUIDE.LIVE_TAG']);
        TestBed.resetTestingModule();
        const empty = render(null).host;
        expect(empty.querySelector('.now-playing__hours')).toBeNull();
        expect(empty.querySelector('.now-playing__left')).toBeNull();
        expect(text(empty.querySelector('.now-playing__title'))).toBe(
            'EPG.GUIDE.NO_PROGRAMME_INFO'
        );
    });

    it('shows the programme loading, not « no programme information », while the host still loads it', () => {
        // #17: the playing channel's programmes were not there yet and the
        // strip already said there were none.
        const { fixture, host } = render(null);
        fixture.componentRef.setInput('loading', true);
        fixture.detectChanges();

        const loading = host.querySelector('.now-playing__title--loading');
        expect(loading).not.toBeNull();
        expect(loading?.getAttribute('role')).toBe('status');
        expect(loading?.getAttribute('aria-label')).toBe('EPG.LOADING');
        expect(host.textContent).not.toContain('EPG.GUIDE.NO_PROGRAMME_INFO');

        // Loaded with nothing: IPTVnator's words again.
        fixture.componentRef.setInput('loading', false);
        fixture.detectChanges();
        expect(host.querySelector('.now-playing__title--loading')).toBeNull();
        expect(host.textContent).toContain('EPG.GUIDE.NO_PROGRAMME_INFO');
    });

    it('names what comes next: the earliest programme starting when this one ends', () => {
        const current = programme(-20, 63);
        const later = programme(120, 180, { title: 'Nova Nuit' });
        const next = programme(63, 120, { title: 'Nova Soir' });
        const earlier = programme(-80, -20, { title: 'Nova 20 h' });
        const { component, host } = render(current, false, {
            // Out of order on purpose, and with the current programme in it.
            schedule: [later, earlier, current, next],
        });
        expect(component.nextProgram()?.program.title).toBe('Nova Soir');
        const nextLine = host.querySelector('.now-playing__next');
        expect(text(nextLine)).toMatch(
            /^EPG\.GUIDE\.NEXT_UP \d\d:\d\d · Nova Soir$/
        );
        // It sits with the actions, after the buttons (`.i2-fiche .actions`).
        expect(nextLine?.parentElement?.className).toBe('now-playing__actions');
        expect(nextLine?.previousElementSibling?.tagName).toBe('BUTTON');
    });

    it('names nothing next without a schedule, at the end of it, or for a programme that is not on now', () => {
        expect(
            render(programme(-20, 63)).host.querySelector('.now-playing__next')
        ).toBeNull();
        TestBed.resetTestingModule();
        const last = programme(-20, 63);
        expect(
            render(last, false, {
                schedule: [programme(-80, -20), last],
            }).component.nextProgram()
        ).toBeNull();
        TestBed.resetTestingModule();
        // A catch-up programme from earlier today: « Ensuite » would be false.
        const archive = programme(-180, -120);
        expect(
            render(archive, false, {
                schedule: [archive, programme(-120, -60)],
            }).component.nextProgram()
        ).toBeNull();
    });

    it('puts the channel logo before its name, and drops it if it fails to load', () => {
        const { host, fixture } = render(programme(-20, 63), false, {
            channelLogo: 'https://logos.example.test/nova.png',
        });
        const eyebrow = host.querySelector('.now-playing__eyebrow')!;
        const logo = eyebrow.firstElementChild as HTMLImageElement;
        expect(logo.tagName).toBe('IMG');
        expect(logo.className).toBe('now-playing__logo');
        expect(logo.getAttribute('src')).toBe(
            'https://logos.example.test/nova.png'
        );
        expect(logo.getAttribute('alt')).toBe('');
        // The channel name is still the first span (the e2e reads it so).
        expect(text(eyebrow.querySelector(':scope > span'))).toBe('Nova Info');
        // 5-GUIDE-BANDEAU-LOGO-D-AVANT-F5: another channel, another picture;
        // the same one kept the last logo beside the new name.
        fixture.componentRef.setInput(
            'channelLogo',
            'https://logos.example.test/orbit.png'
        );
        fixture.detectChanges();
        const next = host.querySelector('.now-playing__logo')!;
        expect(next).not.toBe(logo);
        expect(host.querySelectorAll('.now-playing__logo')).toHaveLength(1);
        const onLine = jest.spyOn(navigator, 'onLine', 'get');
        const network = (there: boolean) => {
            onLine.mockReturnValue(there);
            window.dispatchEvent(new Event(there ? 'online' : 'offline'));
            TestBed.tick();
            fixture.detectChanges();
        };
        network(false);
        next.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host.querySelector('.now-playing__logo')).toBeNull();
        // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7
        network(true);
        expect(
            host.querySelector('.now-playing__logo')?.getAttribute('src')
        ).toBe('https://logos.example.test/orbit.png');
        onLine.mockRestore();
        TestBed.resetTestingModule();
        expect(
            render(programme(-20, 63)).host.querySelector('.now-playing__logo')
        ).toBeNull();
    });
});

/** A button's words, without its icon's ligature. */
function words(button: Element): string {
    const copy = button.cloneNode(true) as Element;
    copy.querySelectorAll('mat-icon').forEach((icon) => icon.remove());
    return text(copy);
}

function picked(
    startOffsetMin: number,
    stopOffsetMin: number,
    extra: Partial<EpgItemDialogData> = {}
): EpgItemDialogData {
    return {
        ...programme(startOffsetMin, stopOffsetMin, {
            channel: 'nova',
            title: 'Le Grand Débat',
            desc: 'Trois maires de villes moyennes.',
            category: 'Débat',
        }),
        channelName: 'Nova Info',
        channelLogo: 'https://logos.example.test/nova.png',
        primaryAction: 'live',
        ...extra,
    };
}

// C65 A (4), Idée 2 (`guide-tv.html`, `.i2-fiche`): a programme picked in the
// guide opens its sheet here, beside the image, instead of in a dialog —
// « Regarder Nova Info » when it is on now, « Ensuite » of its own channel.
describe('EpgGuideNowPlayingComponent, the picked programme (C65 A (4))', () => {
    afterEach(() => TestBed.resetTestingModule());

    function playing() {
        const rendered = render(programme(-20, 63), false, {
            channelLogo: 'https://logos.example.test/horizon.png',
        });
        rendered.fixture.componentRef.setInput('channelName', 'Horizon 1');
        rendered.fixture.detectChanges();
        return { ...rendered, sheet: TestBed.inject(EpgGuideSheetService) };
    }

    it('offers itself to the guide only while it is drawn tall', () => {
        const { component, fixture, sheet } = playing();
        expect(sheet.available()).toBe(false);
        component.setTallSheet(true);
        component.setTallSheet(true);
        expect(sheet.available()).toBe(true);
        component.setTallSheet(false);
        expect(sheet.available()).toBe(false);
        component.setTallSheet(true);
        fixture.destroy();
        expect(sheet.available()).toBe(false);
    });

    it('reads « tall » from the layout its container query gives it', () => {
        const callbacks: ResizeObserverCallback[] = [];
        const real = globalThis.ResizeObserver;
        globalThis.ResizeObserver = class {
            constructor(callback: ResizeObserverCallback) {
                callbacks.push(callback);
            }
            observe(): void {
                /* the test calls back by hand */
            }
            disconnect(): void {
                /* nothing to release */
            }
        } as unknown as typeof ResizeObserver;
        try {
            const { host, fixture, sheet } = playing();
            fixture.autoDetectChanges();
            const strip = host.querySelector('.now-playing') as HTMLElement;
            strip.style.setProperty('--epg-guide-sheet-tall', '1');
            callbacks.forEach((callback) => callback([], {} as ResizeObserver));
            expect(sheet.available()).toBe(true);
            strip.style.removeProperty('--epg-guide-sheet-tall');
            callbacks.forEach((callback) => callback([], {} as ResizeObserver));
            expect(sheet.available()).toBe(false);
        } finally {
            globalThis.ResizeObserver = real;
        }
    });

    // Idea 57: the guide opens on a programme found in the search; its sheet
    // came after it, and the dialog took its place.
    it('is tall from its first drawing, before the observer says it', () => {
        const styles = jest.spyOn(window, 'getComputedStyle').mockReturnValue({
            getPropertyValue: () => ' 1',
        } as unknown as CSSStyleDeclaration);
        try {
            expect(playing().sheet.available()).toBe(true);
        } finally {
            styles.mockRestore();
        }
    });

    it('shows the picked programme instead of the playing one, then the playing one again once it is watched', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        const seen: unknown[] = [];
        sheet
            .open(picked(-15, 75, { episodeNum: 'S1E2', rating: '12' }), [
                picked(75, 120, { title: 'Nova Soir' }),
            ])
            .subscribe((action) => seen.push(action));
        fixture.detectChanges();

        expect(text(host.querySelector('.now-playing__title'))).toBe(
            'Le Grand Débat'
        );
        const eyebrow = host.querySelector('.now-playing__eyebrow') as Element;
        expect(text(eyebrow.querySelector(':scope > span'))).toBe('Nova Info');
        expect(
            host.querySelector('.now-playing__logo')?.getAttribute('src')
        ).toBe('https://logos.example.test/nova.png');
        expect(
            Array.from(host.querySelectorAll('.now-playing__tag')).map(text)
        ).toEqual([
            'Débat',
            'EPG.GUIDE.LIVE_TAG',
            'EPG.PROGRAM_DIALOG.EPISODE S1E2',
            'EPG.PROGRAM_DIALOG.PARENTAL_RATING_SYSTEM 12',
        ]);
        expect(text(host.querySelector('.now-playing__desc'))).toBe(
            'Trois maires de villes moyennes.'
        );
        expect(host.querySelector('.now-playing__progress')).not.toBeNull();
        const buttons = Array.from(
            host.querySelectorAll('.now-playing__actions button')
        );
        expect(buttons.map(words)).toEqual([
            'EPG.GUIDE.WATCH_CHANNEL {"channel":"Nova Info"}',
            'EPG.GUIDE.CLOSE_DETAILS WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
        ]);
        expect(text(host.querySelector('.now-playing__next'))).toMatch(
            /^EPG\.GUIDE\.NEXT_UP \d\d:\d\d · Nova Soir$/
        );
        // Announced, since the focus stays on the card in the guide.
        expect(text(host.querySelector('[role="status"]'))).toBe(
            'Le Grand Débat'
        );

        (buttons[0] as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(seen).toEqual(['live']);
        expect(sheet.entry()).toBeNull();
        expect(text(host.querySelector('.now-playing__title'))).toBe(
            'Le Grand Débat du mardi'
        );
        expect(text(eyebrow.querySelector(':scope > span'))).toBe('Horizon 1');
        expect(
            Array.from(
                host.querySelectorAll('.now-playing__actions button')
            ).map(words)
        ).toEqual([
            'EPG.GUIDE.CLOSE WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
            'EPG.GUIDE.COLLAPSE_PLAYER',
        ]);
    });

    // 3R-GUIDE-FERMER-ECHAP-F1 (15 Dec 2026): « Fermer le guide » and « Fermer
    // la fiche » name Escape as the keys under the guide do since 18df83452
    // (3R-GUIDE-TOUCHES-FR) — not « Esc » written in the page, in French too.
    it.each([
        ['fr', 'Échap'],
        ['en', 'Esc'],
    ])('names Escape on its two close buttons in %s', (lang, escape) => {
        const strings: unknown = JSON.parse(
            readFileSync(
                resolve(process.cwd(), `apps/web/src/assets/i18n/${lang}.json`),
                'utf8'
            )
        );
        const translate = (key: string): string => {
            const found = key
                .split('.')
                .reduce<unknown>(
                    (node, part) =>
                        typeof node === 'object' && node !== null
                            ? (node as Record<string, unknown>)[part]
                            : undefined,
                    strings
                );
            return typeof found === 'string' ? found : key;
        };
        const { component, host, fixture } = render(programme(-20, 63), false, {
            translate,
        });
        const sheet = TestBed.inject(EpgGuideSheetService);
        const closing = () =>
            Array.from(
                host.querySelectorAll('.now-playing__actions button'),
                words
            ).filter((said) => said.endsWith(` ${escape}`));
        expect(closing()).toEqual([
            `${translate('EPG.GUIDE.CLOSE')} ${escape}`,
        ]);

        component.setTallSheet(true);
        sheet.open(picked(-15, 75), []).subscribe();
        fixture.detectChanges();
        expect(closing()).toEqual([
            `${translate('EPG.GUIDE.CLOSE_DETAILS')} ${escape}`,
        ]);
        expect(
            Array.from(host.querySelectorAll('.now-playing__actions kbd'), text)
        ).toEqual([escape]);
    });

    // Idea 17 (CHOISIES.md:82; window 4's request, 22 Nov 2026 at 19:17).
    it('offers « Revoir depuis le début » after « Regarder » on a programme on air the guide can replay', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        const seen: unknown[] = [];
        const ahead = jest.fn();
        sheet
            .open(picked(-15, 75, { startOver: true, ahead }), [])
            .subscribe((action) => seen.push(action));
        fixture.detectChanges();
        const buttons = () =>
            Array.from(
                host.querySelectorAll('.now-playing__actions button')
            ) as HTMLButtonElement[];

        expect(buttons().map(words)).toEqual([
            'EPG.GUIDE.WATCH_CHANNEL {"channel":"Nova Info"}',
            'EPG.GUIDE.START_OVER',
            'EPG.GUIDE.CLOSE_DETAILS WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
        ]);
        expect(buttons()[1].dataset['testid']).toBe('start-over');
        // Told as the button goes down on it, never on the two others
        // (5-EMISSION-PASSEE-DEMARRE-F5).
        const presses = buttons().map((button) => {
            const press = new MouseEvent('pointerdown', { bubbles: true });
            button.dispatchEvent(press);
            return press;
        });
        expect(ahead.mock.calls).toEqual([[presses[1]]]);
        buttons()[1].click();
        expect(seen).toEqual(['start-over']);

        sheet.open(picked(-15, 75, { startOver: false }), []).subscribe();
        fixture.detectChanges();
        expect(host.querySelector('[data-testid="start-over"]')).toBeNull();
    });

    it('plays a recorded past programme from its start, offers nothing to play later on, and notes a past one without archive', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        const seen: unknown[] = [];
        const ahead = jest.fn();
        sheet
            .open(picked(-180, -120, { primaryAction: 'timeshift', ahead }), [])
            .subscribe((action) => seen.push(action));
        fixture.detectChanges();
        const first = () =>
            host.querySelector(
                '.now-playing__actions button'
            ) as HTMLButtonElement;
        expect(words(first())).toBe('EPG.TIMELINE.WATCH_FROM_START');
        // Over: no bar, no « En direct », no « Ensuite ».
        expect(host.querySelector('.now-playing__progress')).toBeNull();
        expect(
            Array.from(host.querySelectorAll('.now-playing__tag')).map(text)
        ).toEqual(['Débat']);
        const press = new MouseEvent('pointerdown', { bubbles: true });
        first().dispatchEvent(press);
        expect(ahead.mock.calls).toEqual([[press]]);
        first().click();
        expect(seen).toEqual(['timeshift']);

        sheet.open(picked(120, 180, { primaryAction: null }), []).subscribe();
        fixture.detectChanges();
        expect(
            Array.from(
                host.querySelectorAll('.now-playing__actions button')
            ).map(words)
        ).toEqual([
            'EPG.GUIDE.CLOSE_DETAILS WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
        ]);
        expect(host.querySelector('.now-playing__note')).toBeNull();

        sheet
            .open(
                picked(-180, -120, {
                    primaryAction: null,
                    archiveUnavailableNote: true,
                }),
                []
            )
            .subscribe();
        fixture.detectChanges();
        expect(text(host.querySelector('.now-playing__note'))).toBe(
            'EPG.TIMELINE.ARCHIVE_UNAVAILABLE_NOTE'
        );
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora, so the sheet beside the image
    // offers no recording action, even when old data still asks for one.
    it('offers no recording action on the sheet, to come or on air', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        const buttons = () =>
            Array.from(
                host.querySelectorAll<HTMLButtonElement>(
                    '.now-playing__actions button'
                )
            );
        const oldData = (recording: string, extra: object = {}) =>
            ({ recording, ...extra }) as unknown as Partial<EpgItemDialogData>;

        sheet
            .open(
                picked(120, 180, oldData('schedule', { primaryAction: null })),
                []
            )
            .subscribe();
        fixture.detectChanges();
        expect(buttons().map(words)).toEqual([
            'EPG.GUIDE.CLOSE_DETAILS WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
        ]);

        sheet.open(picked(-15, 75, oldData('scheduled')), []).subscribe();
        fixture.detectChanges();
        expect(buttons().map(words)).toEqual([
            'EPG.GUIDE.WATCH_CHANNEL {"channel":"Nova Info"}',
            'EPG.GUIDE.CLOSE_DETAILS WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE',
        ]);
        expect(
            host.querySelector(
                '[data-testid="schedule-recording"], [data-testid="recording-scheduled"], [data-testid="cancel-recording"], .now-playing__rec-dot, .now-playing__scheduled'
            )
        ).toBeNull();
        expect(host.textContent).not.toContain('RECORDING');
        expect(host.textContent).not.toContain('SCHEDULED_TAG');
    });

    it('says the day of a programme that is not on today', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        // The playing one keeps its line, even a catch-up from yesterday.
        fixture.componentRef.setInput('program', programme(-25 * 60, -24 * 60));
        fixture.detectChanges();
        expect(host.querySelector('.now-playing__day')).toBeNull();
        sheet.open(picked(25 * 60, 26 * 60), []).subscribe();
        fixture.detectChanges();
        const day = host.querySelector('.now-playing__day');
        expect(day?.previousElementSibling?.textContent?.trim()).toBe(
            'Nova Info'
        );
        expect(text(day)).toMatch(/^\w{3} \d{1,2} \w{3}$/);
    });

    it('reads the clock again for each programme shown, so one that began since its last tick has its bar and what is left at once', () => {
        const opened = Date.now();
        const clock = jest.spyOn(Date, 'now').mockReturnValue(opened);
        try {
            const { component, host, fixture, sheet } = playing();
            component.setTallSheet(true);
            // 10 s later, before the strip's 30 s tick: the guide, whose own
            // clock is newer, picks the programme on now — begun 5 s ago.
            clock.mockReturnValue(opened + 10_000);
            sheet.open(picked(-5 / 60, 30), []).subscribe();
            fixture.detectChanges();
            expect(host.querySelector('.now-playing__progress')).not.toBeNull();
            expect(host.querySelector('.now-playing__left')).not.toBeNull();

            // The same for the playing one, when the next one takes over.
            sheet.close();
            clock.mockReturnValue(opened + 20_000);
            fixture.componentRef.setInput('program', programme(-5 / 60, 30));
            fixture.detectChanges();
            expect(host.querySelector('.now-playing__progress')).not.toBeNull();
        } finally {
            clock.mockRestore();
        }
    });

    it('closes with « Fermer la fiche » or Escape, gives the focus back to the card, and keeps Escape from the host', () => {
        const { component, host, fixture, sheet } = playing();
        component.setTallSheet(true);
        const card = document.createElement('button');
        document.body.appendChild(card);
        card.focus();
        sheet.open(picked(120, 180, { primaryAction: null }), []).subscribe();
        fixture.detectChanges();
        const close = host.querySelector(
            '.now-playing__actions button'
        ) as HTMLButtonElement;
        close.focus();
        close.click();
        fixture.detectChanges();
        expect(sheet.entry()).toBeNull();
        expect(document.activeElement).toBe(card);

        sheet.open(picked(120, 180, { primaryAction: null }), []).subscribe();
        fixture.detectChanges();
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        (
            host.querySelector('.now-playing__actions button') as Element
        ).dispatchEvent(escape);
        expect(sheet.entry()).toBeNull();
        expect(escape.defaultPrevented).toBe(true);
        // With nothing picked, Escape is left to the host (it closes the guide).
        const free = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        fixture.detectChanges();
        (
            host.querySelector('.now-playing__actions button') as Element
        ).dispatchEvent(free);
        expect(free.defaultPrevented).toBe(false);
        card.remove();
    });

    it('leaves a programme picked for another, tall sheet to that one', () => {
        const { host, fixture, sheet } = playing();
        sheet.attach();
        sheet.open(picked(120, 180), []).subscribe();
        fixture.detectChanges();
        expect(text(host.querySelector('.now-playing__title'))).toBe(
            'Le Grand Débat du mardi'
        );
    });
});
