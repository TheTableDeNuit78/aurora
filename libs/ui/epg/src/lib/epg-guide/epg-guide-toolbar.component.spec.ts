import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import { TestBed } from '@angular/core/testing';
import { MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { EpgGuideScope } from './epg-guide-source';
import { EpgGuideToolbarComponent } from './epg-guide-toolbar.component';

const SCOPES: EpgGuideScope[] = [
    { id: 'all', label: 'All channels', kind: 'all' },
    { id: 'favorites', label: 'Favorites', kind: 'favorites' },
    { id: 'group:news', label: 'News', kind: 'group' },
];

describe('EpgGuideToolbarComponent scope menu', () => {
    function render(scopeId: string) {
        TestBed.configureTestingModule({
            imports: [EpgGuideToolbarComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgGuideToolbarComponent);
        fixture.componentRef.setInput('dayMs', Date.UTC(2026, 9, 14));
        fixture.componentRef.setInput('scopes', SCOPES);
        fixture.componentRef.setInput('scopeId', scopeId);
        fixture.detectChanges();
        // C65 A (3): the scope is behind the round « Affichage » button, in
        // a submenu of its own.
        (
            fixture.nativeElement.querySelector(
                '.guide-toolbar__display'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        const trigger = document.querySelector(
            '.cdk-overlay-container .guide-toolbar__menu-scope'
        ) as HTMLButtonElement;
        trigger.click();
        fixture.detectChanges();
        const rows = Array.from(
            document.querySelectorAll<HTMLElement>(
                '.cdk-overlay-container .guide-toolbar__scope-menu [mat-menu-item]'
            )
        );
        return { fixture, rows, trigger };
    }

    it('marks the chosen scope as the checked single-choice row', () => {
        const { rows } = render('favorites');

        expect(rows.map((row) => row.getAttribute('role'))).toEqual([
            'menuitemradio',
            'menuitemradio',
            'menuitemradio',
        ]);
        expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual([
            'false',
            'true',
            'false',
        ]);
        // Each row's check is the registry's icon (C99 A: no icon font, so
        // no ligature text before the label).
        expect(rows.map((row) => row.textContent?.trim())).toEqual([
            'All channels',
            'Favorites',
            'News',
        ]);
        expect(
            rows.map((row) =>
                row
                    .querySelector('.app-menu-item-radio-check')
                    ?.getAttribute('data-mat-icon-name')
            )
        ).toEqual(['check', 'check', 'check']);
    });

    it('shows the check on the chosen row only, keeping every label on one edge', () => {
        const { rows } = render('group:news');

        const checks = rows.map(
            (row) =>
                (row.querySelector('.app-menu-item-radio-check') as HTMLElement)
                    .style.visibility
        );
        expect(checks).toEqual(['hidden', 'hidden', '']);
    });

    it('names the trigger with the scope it shows', () => {
        const { trigger } = render('favorites');

        expect(trigger.getAttribute('aria-label')).toBe(
            'EPG.GUIDE.SCOPE: Favorites'
        );
        expect(trigger.textContent).toContain('Favorites');
    });

    it('reports the picked scope', () => {
        const { fixture, rows } = render('all');
        const picked: string[] = [];
        fixture.componentInstance.scopeChange.subscribe((id) =>
            picked.push(id)
        );

        rows[2].click();

        expect(picked).toEqual(['group:news']);
    });
});

// T11, Idée 2 « La frise sous l'image » (notes/maquettes-validees/guide-tv.html,
// `.i2-outils`): « Guide TV », the day pill, then « Revenir à maintenant » and
// the round button on the right; IPTVnator's filters grouped after them.
describe('EpgGuideToolbarComponent, Idée 2', () => {
    function render(isToday: boolean) {
        TestBed.configureTestingModule({
            imports: [EpgGuideToolbarComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgGuideToolbarComponent);
        fixture.componentRef.setInput(
            'dayMs',
            new Date(2026, 9, 14, 12).getTime()
        );
        fixture.componentRef.setInput('isToday', isToday);
        fixture.componentRef.setInput('scopes', SCOPES);
        fixture.componentRef.setInput('scopeId', 'all');
        fixture.detectChanges();
        return fixture;
    }
    const classes = (root: HTMLElement) =>
        Array.from(root.children).map(
            (child) =>
                Array.from(child.classList).find((name) =>
                    name.startsWith('guide-toolbar__')
                ) ?? child.tagName.toLowerCase()
        );

    // C65 A (3) (Hugo, 18 Nov 2026 at 12:55): IPTVnator's scope, « Only with
    // EPG » and density move behind the maquette's round button, so the bar
    // holds on one line (`guide-tv.html:270-276`).
    it('lays the bar out as the maquette, the round « Affichage » button last', () => {
        const fixture = render(true);
        const bar = fixture.nativeElement.querySelector(
            '.guide-toolbar'
        ) as HTMLElement;

        expect(classes(bar)).toEqual([
            'guide-toolbar__title',
            'guide-toolbar__day',
            'guide-toolbar__span',
            'guide-toolbar__input',
            'guide-toolbar__spacer',
            'guide-toolbar__now',
            'guide-toolbar__display',
            // The menus' empty hosts: their rows live in the overlay.
            'mat-menu',
            'mat-menu',
            'guide-toolbar__status',
        ]);
        expect(bar.querySelector('.guide-toolbar__filters')).toBeNull();
        expect(
            bar.querySelector('.guide-toolbar__title')?.textContent?.trim()
        ).toBe('EPG.GUIDE.HEADING');
    });

    it('reads « Aujourd’hui » alone today and the date on any other day, the full date in its title', () => {
        const today = render(true).nativeElement.querySelector(
            '.guide-toolbar__date'
        ) as HTMLElement;
        expect(today.textContent?.trim()).toBe('EPG.GUIDE.TODAY');
        expect(today.getAttribute('title')).toBe('Wednesday 14 October');

        TestBed.resetTestingModule();
        const other = render(false).nativeElement.querySelector(
            '.guide-toolbar__date'
        ) as HTMLElement;
        expect(other.textContent?.trim()).toBe('Wed, 14 Oct');
    });

    it('jumps back to now from « Revenir à maintenant »', () => {
        const fixture = render(true);
        const jumps = jest.fn();
        fixture.componentInstance.jumpNow.subscribe(jumps);
        const now = fixture.nativeElement.querySelector(
            '.guide-toolbar__now'
        ) as HTMLButtonElement;

        // The clock is the registry's icon (C99 A: no ligature text).
        expect(now.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'EPG.GUIDE.BACK_TO_NOW'
        );
        expect(
            now.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')
        ).toBe('schedule');
        now.click();

        expect(jumps).toHaveBeenCalledTimes(1);
    });

    // C65 A (1) (Hugo, 18 Nov 2026 at 12:55): the maquette's `.i2-groupe` of
    // spans in place of the zoom slider, the chosen one pressed.
    it('offers 1 h, 2 h 30 and 5 h in place of the zoom slider, the chosen one pressed', () => {
        const fixture = render(true);
        const spans = () =>
            Array.from(
                fixture.nativeElement.querySelectorAll(
                    '.guide-toolbar__span button'
                )
            ) as HTMLButtonElement[];
        const picked: number[] = [];
        fixture.componentInstance.spanChange.subscribe((hours) =>
            picked.push(hours)
        );

        expect(
            fixture.nativeElement.querySelector('input[type="range"]')
        ).toBeNull();
        const group = fixture.nativeElement.querySelector(
            '.guide-toolbar__span'
        ) as HTMLElement;
        expect(group.getAttribute('role')).toBe('group');
        expect(group.getAttribute('aria-label')).toBe('EPG.GUIDE.SPAN');
        expect(spans().map((span) => span.textContent?.trim())).toEqual([
            'EPG.GUIDE.SPAN_1H',
            'EPG.GUIDE.SPAN_2H30',
            'EPG.GUIDE.SPAN_5H',
        ]);
        expect(spans().map((span) => span.type)).toEqual([
            'button',
            'button',
            'button',
        ]);
        expect(
            spans().map((span) => span.getAttribute('aria-pressed'))
        ).toEqual(['false', 'true', 'false']);
        expect(
            spans().map((span) => span.classList.contains('is-chosen'))
        ).toEqual([false, true, false]);

        spans()[0].click();
        spans()[2].click();
        expect(picked).toEqual([1, 5]);

        fixture.componentRef.setInput('spanHours', 5);
        fixture.detectChanges();
        expect(
            spans().map((span) => span.getAttribute('aria-pressed'))
        ).toEqual(['false', 'false', 'true']);
    });
});

// C65 A (2) (Hugo, 18 Nov 2026 at 12:55): the maquette's one `.i2-cherche`
// (`guide-tv.html:274`) in place of « Filter channels » and « Search
// programmes »: its words filter the channels by name and, when the host can,
// search the programmes, whose hits still hang below the bar.
describe('EpgGuideToolbarComponent, one search field', () => {
    function render(searchEnabled: boolean) {
        TestBed.configureTestingModule({
            imports: [EpgGuideToolbarComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgGuideToolbarComponent);
        fixture.componentRef.setInput('dayMs', Date.UTC(2026, 9, 14));
        fixture.componentRef.setInput('scopes', SCOPES);
        fixture.componentRef.setInput('scopeId', 'all');
        fixture.componentRef.setInput('searchEnabled', searchEnabled);
        fixture.detectChanges();
        const filters: string[] = [];
        const queries: string[] = [];
        fixture.componentInstance.filterChange.subscribe((value) =>
            filters.push(value)
        );
        fixture.componentInstance.searchQueryChange.subscribe((value) =>
            queries.push(value)
        );
        return { fixture, filters, queries };
    }
    const fields = (root: HTMLElement) =>
        Array.from(
            root.querySelectorAll<HTMLInputElement>('input[type="text"]')
        );
    const type = (field: HTMLInputElement, value: string) => {
        field.value = value;
        field.dispatchEvent(new Event('input'));
    };
    const escape = (field: HTMLInputElement) =>
        field.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );

    it('shows one field, named for what it finds', () => {
        const searching = render(true).fixture.nativeElement as HTMLElement;
        expect(fields(searching).map((field) => field.placeholder)).toEqual([
            'EPG.GUIDE.SEARCH_ALL',
        ]);
        expect(
            searching.querySelectorAll('.guide-toolbar > .guide-toolbar__input')
        ).toHaveLength(1);

        TestBed.resetTestingModule();
        const channelsOnly = render(false).fixture.nativeElement as HTMLElement;
        expect(fields(channelsOnly).map((field) => field.placeholder)).toEqual([
            'EPG.GUIDE.FILTER_CHANNELS',
        ]);
    });

    it('filters the channels and searches the programmes with the same words', () => {
        const { fixture, filters, queries } = render(true);
        type(fields(fixture.nativeElement)[0], 'news');

        expect(filters).toEqual(['news']);
        expect(queries).toEqual(['news']);
    });

    it('only filters the channels when the host has no programme search', () => {
        const { fixture, filters, queries } = render(false);
        type(fields(fixture.nativeElement)[0], 'news');

        expect(filters).toEqual(['news']);
        expect(queries).toEqual([]);
    });

    it('clears both on Escape or its clear button, then lets Escape through', () => {
        const { fixture, filters, queries } = render(true);
        fixture.componentRef.setInput('filter', 'news');
        fixture.componentRef.setInput('searchQuery', 'news');
        fixture.detectChanges();
        const [field] = fields(fixture.nativeElement);
        const blur = jest.spyOn(field, 'blur');
        expect(field.value).toBe('news');

        escape(field);
        expect(filters).toEqual(['']);
        expect(queries).toEqual(['']);
        expect(blur).not.toHaveBeenCalled();

        const clear = fixture.nativeElement.querySelector(
            '.guide-toolbar__input button'
        ) as HTMLButtonElement;
        expect(clear.getAttribute('aria-label')).toBe('CLEAR_SEARCH');
        clear.click();
        expect(filters).toEqual(['', '']);
        expect(queries).toEqual(['', '']);

        fixture.componentRef.setInput('filter', '');
        fixture.componentRef.setInput('searchQuery', '');
        fixture.detectChanges();
        escape(field);
        expect(blur).toHaveBeenCalled();
        expect(filters).toEqual(['', '']);
    });

    // « 2319 » sans l'espace des milliers, quand Direct écrit « 2 319 »
    // (20 nov. 2026, `notes/ecrans-1322/verif-cases.md`, « Défauts croisés »).
    it('counts what the field leaves with the thousands grouped as the language does', () => {
        // The app loads each language's data on demand (`app-date-locales.ts`).
        registerLocaleData(localeFr, 'fr');
        const { fixture } = render(true);
        fixture.componentRef.setInput('currentLocale', 'fr');
        fixture.componentRef.setInput('filter', 'fr');
        fixture.componentRef.setInput('shownCount', 1234);
        fixture.componentRef.setInput('totalCount', 2319);
        fixture.detectChanges();
        const count = (fixture.nativeElement as HTMLElement).querySelector(
            '.guide-toolbar__count'
        );
        expect(count?.textContent?.trim()).toBe('1\u202f234 / 2\u202f319');

        fixture.componentRef.setInput('currentLocale', 'en');
        fixture.detectChanges();
        expect(count?.textContent?.trim()).toBe('1,234 / 2,319');
    });
});

// C65 A (3) (Hugo, 18 Nov 2026 at 12:55): the maquette's round `.btn-rond.r36`
// (`guide-tv.html:275`) opens « Affichage » — the scope, « Only with EPG » and
// the density, which had no place in its one-line bar.
describe('EpgGuideToolbarComponent, the « Affichage » menu', () => {
    function render(inputs: Record<string, unknown> = {}) {
        TestBed.configureTestingModule({
            imports: [EpgGuideToolbarComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        // Plain subjects: `TranslatePipe` reads `event.lang`
                        // off every emission, and a replayed `null` throws in
                        // its subscriber, reported later by a timeout — which
                        // the Escape test below runs.
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgGuideToolbarComponent);
        fixture.componentRef.setInput('dayMs', Date.UTC(2026, 9, 14));
        fixture.componentRef.setInput('scopes', SCOPES);
        fixture.componentRef.setInput('scopeId', 'all');
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector(
            '.guide-toolbar__display'
        ) as HTMLButtonElement;
        const trigger = () =>
            fixture.debugElement
                .query(By.css('.guide-toolbar__display'))
                .injector.get(MatMenuTrigger);
        const open = () => {
            button.click();
            fixture.detectChanges();
            return Array.from(
                document.querySelectorAll<HTMLElement>(
                    '.cdk-overlay-container .guide-toolbar__display-menu > .mat-mdc-menu-content > [mat-menu-item]'
                )
            );
        };
        return { fixture, button, trigger, open };
    }
    const text = (element: HTMLElement) =>
        element.textContent?.replace(/\s+/g, ' ').trim();
    const lines = (item: HTMLElement) =>
        Array.from(
            item.querySelectorAll<HTMLElement>('.guide-toolbar__menu-text > *')
        ).map(text);

    it('is the round button, named « Affichage », with the maquette chevron', () => {
        const { button } = render();

        expect(button.getAttribute('aria-label')).toBe('EPG.GUIDE.DISPLAY');
        expect(button.getAttribute('aria-haspopup')).toBe('menu');
        // The chevron is the registry's icon, its only content (C99 A: no
        // icon font, so no ligature text).
        expect(text(button)).toBe('');
        expect(
            button.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')
        ).toBe('expand_more');
    });

    it('holds the scope, « Only with EPG » and the density, in that order', () => {
        const { open } = render();
        const items = open();

        expect(items.map((item) => item.getAttribute('role'))).toEqual([
            'menuitem',
            'menuitemcheckbox',
            'menuitemcheckbox',
        ]);
        // Each row's name, then the scope's value and what « Only with EPG »
        // does (the bar's old tooltip), on a second line.
        expect(items.map(lines)).toEqual([
            ['EPG.GUIDE.SCOPE', 'All channels'],
            ['EPG.GUIDE.ONLY_WITH_EPG', 'EPG.GUIDE.ONLY_WITH_EPG_HINT'],
            ['EPG.GUIDE.DENSITY_COMPACT'],
        ]);
        expect(items[0].getAttribute('aria-haspopup')).toBe('menu');
        // Named by its first line alone, described by its second.
        const epg = items[1];
        const note = epg.querySelector('small') as HTMLElement;
        expect(epg.getAttribute('aria-label')).toBe('EPG.GUIDE.ONLY_WITH_EPG');
        expect(note.id).toMatch(/^guide-toolbar-epg-note-\d+$/);
        expect(epg.getAttribute('aria-describedby')).toBe(note.id);
        expect(document.querySelector('.mat-mdc-tooltip')).toBeNull();
    });

    it('switches « Only with EPG » and the density without closing the menu', () => {
        const { fixture, trigger, open } = render({ coverageLoaded: true });
        const onlyWithEpg: boolean[] = [];
        const density: string[] = [];
        fixture.componentInstance.onlyWithEpgChange.subscribe((value) =>
            onlyWithEpg.push(value)
        );
        fixture.componentInstance.densityChange.subscribe((value) =>
            density.push(value)
        );
        const [, epg, compact] = open();
        expect(epg.getAttribute('aria-checked')).toBe('false');
        expect(compact.getAttribute('aria-checked')).toBe('false');

        epg.click();
        compact.click();
        fixture.detectChanges();

        expect(onlyWithEpg).toEqual([true]);
        expect(density).toEqual(['compact']);
        expect(trigger().menuOpen).toBe(true);

        fixture.componentRef.setInput('onlyWithEpg', true);
        fixture.componentRef.setInput('density', 'compact');
        fixture.detectChanges();
        expect(epg.getAttribute('aria-checked')).toBe('true');
        expect(epg.classList).toContain('is-on');
        expect(compact.getAttribute('aria-checked')).toBe('true');
        expect(compact.classList).toContain('is-on');
    });

    // Since Material 22 the menu panel has no keydown listener of its own:
    // Escape reaches it through the CDK overlays, which hand it to the topmost
    // one only. A tooltip shown on a row, the pointer resting there after a
    // switch, took it, and the menu, then the guide, stayed open (the e2e of
    // epg-guide and xtream-epg, 19 Nov 2026 at 19:55).
    it('closes on Escape right after a switch, the pointer still on the row', () => {
        const { fixture, trigger, open } = render({ coverageLoaded: true });
        const [, epg] = open();
        // Anything the resting pointer shows comes after a timeout, even at 0.
        jest.useFakeTimers();
        try {
            epg.dispatchEvent(new MouseEvent('mouseenter'));
            epg.focus();
            epg.click();
            fixture.detectChanges();
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
        } finally {
            jest.useRealTimers();
        }
        expect(trigger().menuOpen).toBe(true);

        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        // The CDK and MatMenu read the legacy key code.
        Object.defineProperty(escape, 'keyCode', { value: 27 });
        epg.dispatchEvent(escape);
        fixture.detectChanges();

        // Closed, and prevented, so the guide behind stays open.
        expect(trigger().menuOpen).toBe(false);
        expect(escape.defaultPrevented).toBe(true);
    });

    function pressEscape(target: HTMLElement): KeyboardEvent {
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        // The CDK, MatMenu and MatTooltip read the legacy key code.
        Object.defineProperty(escape, 'keyCode', { value: 27 });
        target.dispatchEvent(escape);
        return escape;
    }

    // The menu hands the focus back to « Affichage » as it closes and, the
    // pointer resting there, Chrome sends the button a `mouseenter` — no
    // `mousemove` (measured in the app on 20 Nov 2026 at 01:07). Its tooltip
    // came back and took the next Escape (MatTooltip prevents and stops it),
    // so closing the guide took three (TESTS.md, Guide TV, « Échap deux fois »).
    it('keeps its tooltip quiet as the menu closes under the resting pointer, so the next Escape reaches the guide', () => {
        const { fixture, button, trigger, open } = render();
        const tooltip = () =>
            fixture.debugElement
                .query(By.css('.guide-toolbar__display'))
                .injector.get(MatTooltip);
        const reached = jest.fn();
        document.addEventListener('keydown', reached);
        jest.useFakeTimers();
        try {
            const [scope] = open();
            pressEscape(scope);
            fixture.detectChanges();
            expect(trigger().menuOpen).toBe(false);

            button.dispatchEvent(new MouseEvent('mouseenter'));
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
            expect(tooltip()._isTooltipVisible()).toBe(false);
            // The template's `[matTooltipDisabled]` (the menu's `menuOpen` or
            // the quiet) does not turn it back on as the menu closes.
            expect(tooltip().disabled).toBe(true);

            const second = pressEscape(button);
            expect(second.defaultPrevented).toBe(false);
            expect(reached).toHaveBeenLastCalledWith(second);

            // A real move on the button shows it, as any hover does.
            button.dispatchEvent(new MouseEvent('mousemove'));
            jest.runOnlyPendingTimers();
            fixture.detectChanges();
            expect(tooltip()._isTooltipVisible()).toBe(true);
            expect(
                text(document.querySelector('.mat-mdc-tooltip') as HTMLElement)
            ).toBe('EPG.GUIDE.DISPLAY');
        } finally {
            jest.useRealTimers();
            document.removeEventListener('keydown', reached);
        }
    });

    it('wakes its tooltip once the menu is closed and the pointer leaves « Affichage », or the focus does', () => {
        const { fixture, button, trigger, open } = render();
        const tooltip = () =>
            fixture.debugElement
                .query(By.css('.guide-toolbar__display'))
                .injector.get(MatTooltip);
        jest.useFakeTimers();
        try {
            for (const leave of [
                new MouseEvent('mouseleave'),
                new FocusEvent('focusout', { bubbles: true }),
            ]) {
                const [scope] = open();
                // Leaving while the menu is open (its backdrop covers the
                // button, the focus goes into the panel) does not wake it.
                button.dispatchEvent(new MouseEvent('mouseleave'));
                button.dispatchEvent(
                    new FocusEvent('focusout', { bubbles: true })
                );
                pressEscape(scope);
                fixture.detectChanges();
                expect(trigger().menuOpen).toBe(false);
                button.dispatchEvent(new MouseEvent('mouseenter'));
                jest.runOnlyPendingTimers();
                expect(tooltip()._isTooltipVisible()).toBe(false);

                button.dispatchEvent(leave);
                button.dispatchEvent(new MouseEvent('mouseenter'));
                jest.runOnlyPendingTimers();
                fixture.detectChanges();
                expect(tooltip()._isTooltipVisible()).toBe(true);
                tooltip().hide(0);
                jest.runOnlyPendingTimers();
                fixture.detectChanges();
            }
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps « Only with EPG » off while the coverage loads, and says so inside and to assistive technology', () => {
        const { fixture, open } = render({
            coverageLoaded: false,
            coverageStatus: 'loading',
        });
        const status = fixture.nativeElement.querySelector(
            '.guide-toolbar > .guide-toolbar__status'
        ) as HTMLElement;
        expect(status.getAttribute('role')).toBe('status');
        expect(text(status)).toBe('EPG.FETCH_EPG');

        const emitted: boolean[] = [];
        fixture.componentInstance.onlyWithEpgChange.subscribe((value) =>
            emitted.push(value)
        );
        // Off as the bar's checkbox was (`disabled`, out of the keyboard's
        // way), its state read under its name.
        const [, epg] = open();
        expect((epg as HTMLButtonElement).disabled).toBe(true);
        expect(lines(epg)).toEqual([
            'EPG.GUIDE.ONLY_WITH_EPG',
            'EPG.FETCH_EPG',
        ]);
        epg.click();
        expect(emitted).toEqual([]);

        fixture.componentRef.setInput('coverageStatus', 'error');
        fixture.detectChanges();
        expect(text(status)).toBe('EPG.ERROR');
        expect(lines(epg)).toEqual(['EPG.GUIDE.ONLY_WITH_EPG', 'EPG.ERROR']);

        fixture.componentRef.setInput('coverageLoaded', true);
        fixture.componentRef.setInput('coverageStatus', 'idle');
        fixture.detectChanges();
        expect(text(status)).toBe('');
        expect(lines(epg)).toEqual([
            'EPG.GUIDE.ONLY_WITH_EPG',
            'EPG.GUIDE.ONLY_WITH_EPG_HINT',
        ]);
        expect((epg as HTMLButtonElement).disabled).toBe(false);
    });
});
