import type { ListRange } from '@angular/cdk/collections';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuTrigger } from '@angular/material/menu';
import { By } from '@angular/platform-browser';
import { afterTheImage } from '@iptvnator/pipes';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import type {
    EpgItemDialogAction,
    EpgItemDialogData,
} from '../epg-item-description/epg-item-description.component';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { EpgGuideComponent } from './epg-guide.component';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import {
    EPG_GUIDE_DENSITY_KEY,
    EPG_GUIDE_ONLY_WITH_EPG_KEY,
    EPG_GUIDE_SPAN_KEY,
} from './epg-guide-preferences';
import { EpgGuideToolbarComponent } from './epg-guide-toolbar.component';
import { EpgGuideViewportController } from './epg-guide-viewport.controller';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideChannel,
    EpgGuideSearchHit,
    EpgGuideSource,
} from './epg-guide-source';

function channel(
    id: string,
    epgKey: string | null = id,
    number = 1
): EpgGuideChannel {
    return { id, number, name: `Channel ${id}`, logoUrl: null, epgKey };
}

function nowProgram(channelId: string): EpgProgram {
    const start = new Date(Date.now() - 10 * 60_000);
    const stop = new Date(Date.now() + 20 * 60_000);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: channelId,
        title: `${channelId} now`,
        desc: null,
        category: null,
    };
}

function keydown(key: string, target?: EventTarget): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    if (target) {
        Object.defineProperty(event, 'target', { value: target });
    }
    return event;
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
}

describe('EpgGuideComponent', () => {
    let fixture: ComponentFixture<EpgGuideComponent>;
    let component: EpgGuideComponent;
    const channels = signal<EpgGuideChannel[]>([]);
    const activeChannelId = signal<string | null>(null);
    const livePlayback = signal(true);
    const offsetMinutes = signal(0);
    const searchHits = signal<EpgGuideSearchHit[]>([]);
    const revision = signal(0);
    let schedule: EpgProgram[];
    let covered: Set<string>;
    const activate = jest.fn();
    const setScope = jest.fn();
    const dialogOpen = jest.fn<
        Observable<EpgItemDialogAction | undefined>,
        [EpgItemDialogData]
    >(() => of(undefined));

    beforeEach(() => {
        localStorage.clear();
        offsetMinutes.set(0);
        searchHits.set([]);
        revision.set(0);
        schedule = [nowProgram('a')];
        covered = new Set(['a']);
        activate.mockReset();
        setScope.mockReset();
        dialogOpen.mockClear();
        channels.set([
            channel('a', 'a', 1),
            channel('b', null, 2),
            channel('c', 'c', 3),
        ]);
        activeChannelId.set('a');
        livePlayback.set(true);
        const source: EpgGuideSource = {
            channels,
            revision,
            scopes: signal([{ id: 'all', label: 'All channels', kind: 'all' }]),
            scopeId: signal('all'),
            setScope,
            loadPrograms: async (window) =>
                new Map(
                    window.channels.map((item) => [
                        item.id,
                        schedule.filter(
                            (program) => program.channel === item.id
                        ),
                    ])
                ),
            loadCoverage: async () => covered,
            activeChannelId,
            livePlayback,
            activate,
            searchPrograms: async () => searchHits(),
        };
        TestBed.configureTestingModule({
            imports: [EpgGuideComponent],
            providers: [
                { provide: EPG_GUIDE_SOURCE, useValue: source },
                {
                    provide: EpgProgrammeDialogService,
                    useValue: { open: dialogOpen },
                },
                { provide: MatDialog, useValue: { openDialogs: [] } },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: offsetMinutes },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        // Plain subjects: `TranslatePipe` reads `event.lang`
                        // off every emission, so a replayed `null` would throw
                        // inside its subscriber on the first render.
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
        fixture = TestBed.createComponent(EpgGuideComponent);
        component = fixture.componentInstance;
    });

    // 3R-LECTEURS-P18F-2-3: the guide no longer asks its host to replay the
    // playing row (retryActive, for an MPV/VLC launch the app could not
    // verify). Every host plays in the app: committing the playing row leaves
    // its playback alone and closes the guide, like Enter on it.
    it('commits the playing row without replaying it, and the guide closes', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        const row = component.rows()[0];
        // A host that still offered the old replay hook is never asked.
        const retry = jest.fn(() => true);
        Object.assign(fixture.debugElement.injector.get(EPG_GUIDE_SOURCE), {
            retryActive: retry,
        });

        component.activateRow(row);
        expect(close).not.toHaveBeenCalled();
        component.commitRow(row);
        expect(retry).not.toHaveBeenCalled();
        expect(activate).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('retunes the active channel on click while its previous stream is stopping', async () => {
        await settle(fixture);
        const row = component.rows()[0];
        const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
        const stopping = signal(false);
        Object.assign(source, {
            closeOnPlaybackConfirmation: true,
            canRetuneActive: stopping,
        });

        component.pointerRow(row);
        expect(activate).not.toHaveBeenCalled();
        stopping.set(true);
        component.pointerRow(row);
        expect(activate).toHaveBeenCalledWith(
            row.id,
            row.epgKey,
            component.rows(),
            expect.any(Function)
        );
    });

    it('passes the displayed row order when activating a filtered channel', async () => {
        await settle(fixture);
        component.setFilter('channel c');
        const rows = component.rows();
        component.activateRow(rows[0]);
        expect(activate).toHaveBeenCalledWith('c', rows[0].epgKey, rows);
        expect(rows.map((row) => row.id)).toEqual(['c']);
    });

    // « 2319 chaînes sur 2319 » sans l'espace des milliers, quand Direct écrit
    // « 2 319 chaînes » : vu dans l'exe, sur le profil de Hugo, le 20 nov. 2026
    // à 00:28 (`notes/ecrans-1322/verif-cases.md`, « Défauts croisés »).
    it('writes the corner count with the thousands grouped as the language does', async () => {
        // The app loads each language's data on demand (`app-date-locales.ts`).
        registerLocaleData(localeFr, 'fr');
        const translate = TestBed.inject(TranslateService) as unknown as {
            currentLang: string;
            get: (key: string, params?: Record<string, unknown>) => unknown;
        };
        translate.currentLang = 'fr';
        translate.get = (key, params) =>
            of(
                params
                    ? `${key} shown=${params['shown']} total=${params['total']}`
                    : key
            );
        channels.set(
            Array.from({ length: 2319 }, (_, index) =>
                channel(`ch${index}`, `ch${index}`, index + 1)
            )
        );
        await settle(fixture);

        const corner = (fixture.nativeElement as HTMLElement).querySelector(
            '.epg-guide__corner'
        );
        const shown = new Intl.NumberFormat('fr').format(
            component.rows().length
        );
        expect(corner?.textContent?.trim()).toBe(
            `EPG.GUIDE.CHANNELS_SHOWN shown=${shown} total=2\u202f319`
        );
    });

    // 3R-GUIDE-TOUCHES-FR (8 Dec 2026): the keys under the guide are named in
    // the app's language (« Entrée », « Échap »), not « Enter », « PgUp »,
    // « Esc » in French.
    it.each([
        ['fr', ['Entrée', 'Page préc.', 'Page suiv.', 'Échap']],
        ['en', ['Enter', 'Page Up', 'Page Down', 'Esc']],
    ])('names the keys under the guide in %s', async (lang, named) => {
        const strings: unknown = JSON.parse(
            readFileSync(
                resolve(process.cwd(), `apps/web/src/assets/i18n/${lang}.json`),
                'utf8'
            )
        );
        const text = (key: string): string => {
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
        const translate = TestBed.inject(TranslateService) as unknown as {
            instant: (key: string) => string;
            get: (key: string) => Observable<string>;
            stream: (key: string) => Observable<string>;
        };
        translate.instant = text;
        translate.get = (key) => of(text(key));
        translate.stream = (key) => of(text(key));
        await settle(fixture);

        const keys = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '.epg-guide__keys kbd'
            ),
            (kbd) => kbd.textContent?.trim()
        );
        const [enter, pageUp, pageDown, escape] = named;
        expect(keys).toEqual([
            '↑',
            '↓',
            '←',
            '→',
            enter,
            'I',
            'N',
            pageUp,
            pageDown,
            escape,
        ]);
    });

    // C65 A (5): at 00:03 the ruler's badge is drawn whole, its edge at the
    // lane's start, not centred half under the channel column.
    it('draws the ruler now badge where the view keeps it whole', async () => {
        await settle(fixture);
        const { view } = component;
        view.laneWidthPx.set(1092);
        view.spanHours.set(5);
        view.nowMs.set(view.axis().startMs + 3 * 60_000);
        view.scrollLeft.set(0);
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector(
            '.epg-guide__now-badge'
        ) as HTMLElement;
        expect(view.nowLeftPx()).toBeCloseTo(10.92, 5);
        expect(badge.style.left).toBe('24px');
    });

    it('lists the scope channels in order and marks the active one', async () => {
        await settle(fixture);
        expect(component.rows().map((row) => row.id)).toEqual(['a', 'b', 'c']);
        expect(component.activeRowIndex()).toBe(0);
    });

    it('emits activate on click and activate + close on double click / Enter', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        activate.mockImplementation((id: string) => activeChannelId.set(id));
        component.pointerRow(component.rows()[2]);
        expect(activate).toHaveBeenCalledWith(
            'c',
            component.rows()[2].epgKey,
            component.rows()
        );
        expect(close).not.toHaveBeenCalled();
        // The row reports the first click and then the double-click commit.
        component.pointerCommitRow(component.rows()[2]);
        expect(activate).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(1);
        // Enter plays the active row ('c' by now): it is already playing, so
        // only the close fires.
        component.onKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(activate).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(2);
    });

    // 3R-LECTEURS-P18F-2-3: the row's double-click reaches the guide through
    // its template — `channelCommitted` carries no value any more and lands on
    // `pointerCommitRow` — so a real click pair on a row that was not playing
    // plays it once and closes the guide.
    it('plays a row once and closes the guide on a real double-click', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        activate.mockImplementation((id: string) => activeChannelId.set(id));
        const cell = fixture.nativeElement
            .querySelectorAll('app-epg-guide-row')[2]
            .querySelector('.epg-guide-row__channel') as HTMLElement;
        for (const detail of [1, 2])
            cell.dispatchEvent(
                new MouseEvent('click', { detail, bubbles: true })
            );
        expect(close).not.toHaveBeenCalled();
        cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(activate).toHaveBeenCalledTimes(1);
        expect(activate).toHaveBeenCalledWith(
            'c',
            component.rows()[2].epgKey,
            component.rows()
        );
        expect(close).toHaveBeenCalledTimes(1);
    });

    it.each([0, 2])(
        'keeps a committed channel visible until its host confirms playback (%s)',
        async (index) => {
            await settle(fixture);
            const close = jest.fn();
            component.close.subscribe(close);
            const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
            Object.assign(source, { closeOnPlaybackConfirmation: true });
            const row = component.rows()[index];
            component.commitRow(row);
            expect(close).not.toHaveBeenCalled();
            const confirm = (
                activate.mock.lastCall as unknown[]
            )[3] as () => void;
            confirm();
            expect(close).toHaveBeenCalledTimes(1);
        }
    );

    it.each([false, true])(
        'uses the same tune for double-click, including when it confirms early (%s)',
        async (early) => {
            await settle(fixture);
            const close = jest.fn();
            component.close.subscribe(close);
            const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
            Object.assign(source, { closeOnPlaybackConfirmation: true });
            const row = component.rows()[2];
            component.pointerRow(row);
            const confirm = (
                activate.mock.lastCall as unknown[]
            )[3] as () => void;
            if (early) confirm();
            expect(close).not.toHaveBeenCalled();
            component.pointerCommitRow(row);
            expect(activate).toHaveBeenCalledTimes(1);
            if (!early) {
                expect(close).not.toHaveBeenCalled();
                confirm();
            }
            expect(close).toHaveBeenCalledTimes(1);
        }
    );

    it('hides only uncovered rows when "Only with EPG" is on, after coverage arrived', async () => {
        await settle(fixture);
        component.setOnlyWithEpg(true);
        await settle(fixture);
        expect(component.rows().map((row) => row.id)).toEqual(['a']);
        expect(localStorage.getItem(EPG_GUIDE_ONLY_WITH_EPG_KEY)).toBe('1');
    });

    it('filters by channel name and clears', async () => {
        await settle(fixture);
        component.setFilter('channel c');
        expect(component.rows().map((row) => row.id)).toEqual(['c']);
        expect(component.rows()[0].number).toBe(3);
        component.setFilter('');
        expect(component.rows()).toHaveLength(3);
    });

    it('numbers portal rows by their position in the queue after both filters', async () => {
        const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
        Object.assign(source, { numberByDisplayedOrder: true });
        covered = new Set(['c']);
        schedule = [nowProgram('c')];
        await settle(fixture);
        component.setFilter('channel c');
        expect(component.rows().map(({ id, number }) => [id, number])).toEqual([
            ['c', 1],
        ]);
        component.setFilter('');
        component.setOnlyWithEpg(true);
        await settle(fixture);
        expect(component.rows().map(({ id, number }) => [id, number])).toEqual([
            ['c', 1],
        ]);
    });

    // C65 A (1): the span replaces the zoom slider; jsdom measures no lane, so
    // the 600px fallback gives 2 h 30 → 240, 5 h → 120, 1 h → 600px/h.
    it('persists density and the chosen span, and fits the span into the lane', async () => {
        await settle(fixture);
        expect(component.spanHours()).toBe(2.5);
        expect(component.zoom()).toBe(240);
        component.setDensity('compact');
        component.setSpan(5);
        await settle(fixture);
        expect(localStorage.getItem(EPG_GUIDE_DENSITY_KEY)).toBe('compact');
        expect(localStorage.getItem(EPG_GUIDE_SPAN_KEY)).toBe('5');
        expect(component.zoom()).toBe(120);
        expect(component.rowHeightPx()).toBe(44);
        const toolbar = fixture.debugElement.query(
            By.directive(EpgGuideToolbarComponent)
        ).componentInstance as EpgGuideToolbarComponent;
        expect(toolbar.spanHours()).toBe(5);

        toolbar.spanChange.emit(1);
        await settle(fixture);
        expect(component.zoom()).toBe(600);
        expect(localStorage.getItem(EPG_GUIDE_SPAN_KEY)).toBe('1');
    });

    // « Now » lost by a span change, seen in the exe on 20 Nov 2026 at 00:03:
    // the viewport keeps it in place only if it knows where it is, before the
    // change and after.
    it('hands a span change where « now » sits before and after it', async () => {
        await settle(fixture);
        const controller = (
            component as unknown as {
                viewportController: { keepTimeAcrossZoom: () => void };
            }
        ).viewportController;
        const keep = jest.spyOn(controller, 'keepTimeAcrossZoom');
        const before = component.view.nowLeftPx();
        expect(typeof before).toBe('number');

        component.setSpan(5);

        expect(keep).toHaveBeenCalledWith(
            { zoom: 240, lanePx: 0, nowPx: before },
            { zoom: 120, lanePx: 0, nowPx: component.view.nowLeftPx() }
        );
        expect(component.view.nowLeftPx()).toBeCloseTo(
            (before as number) / 2,
            6
        );
    });

    it.each([0, 2])(
        'forwards Watch Live from programme details for row %s',
        async (index) => {
            await settle(fixture);
            dialogOpen.mockReturnValueOnce(of('live'));
            const row = component.rows()[index];
            if (index === 0) {
                const source =
                    fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
                source.canRetuneActive = (watchLive) => watchLive === true;
                component.activateRow(row);
                expect(activate).not.toHaveBeenCalled();
            }
            const item = {
                kind: 'block' as const,
                key: 'k',
                block: {
                    program: nowProgram('a'),
                    key: 'k',
                    startMs: 0,
                    stopMs: 1,
                    when: 'past' as const,
                    offsetMin: 0,
                    durationMin: 1,
                },
                leftPx: 0,
                widthPx: 10,
                tier: 'wide' as const,
                nowFillPercent: 0,
                canCatchUp: false,
            };
            component.openDetails(row, item);
            expect(dialogOpen).toHaveBeenCalledWith(
                expect.objectContaining({
                    channelName: row.name,
                    primaryAction: null,
                    archiveUnavailableNote: true,
                }),
                expect.any(AbortSignal)
            );
            expect(activate).toHaveBeenCalledWith(
                row.id,
                row.epgKey,
                component.rows()
            );
        }
    );

    it('re-activates the active row while catch-up plays, so the host can return to live', async () => {
        livePlayback.set(false);
        await settle(fixture);
        component.activateRow(component.rows()[0]);
        expect(activate).toHaveBeenCalledWith(
            'a',
            component.rows()[0].epgKey,
            component.rows()
        );
        livePlayback.set(true);
        activate.mockClear();
        component.activateRow(component.rows()[0]);
        expect(activate).not.toHaveBeenCalled();
    });

    it.each([false, true])(
        'preserves programme results only for a catalogue search on scope change (%s)',
        async (searchAcrossScopes) => {
            const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
            Object.assign(source, { searchAcrossScopes });
            const hit = {
                channelId: 'a',
                channelEpgKey: 'synthetic-exact-copy',
                program: nowProgram('a'),
            };
            searchHits.set([hit]);
            await settle(fixture);
            component.onSearchQueryChange('news');
            await new Promise((resolve) => setTimeout(resolve, 400));
            await settle(fixture);
            expect(component.searchQuery()).toBe('news');
            expect(component.searchResults()).toEqual([hit]);
            component.setScope('favorites');
            // C65 A (2): one field holds the words, so they stay; a scope-local
            // search drops its old hits and runs again in the new scope.
            expect(component.searchQuery()).toBe('news');
            expect(component.searchResults()).toEqual(
                searchAcrossScopes ? [hit] : []
            );
            expect(setScope).toHaveBeenCalledWith('favorites');
            await new Promise((resolve) => setTimeout(resolve, 400));
            expect(component.searchResults()).toEqual([hit]);
        }
    );

    // Idea 57: a programme to come, clicked on « À la télé ».
    it('opens on the programme it is asked for: its day, its hour, its sheet', async () => {
        const controller = EpgGuideViewportController.prototype;
        const follow = jest.spyOn(controller, 'follow');
        const scroll = jest.spyOn(controller, 'scrollToNow');
        const reveal = jest.spyOn(controller, 'revealFocus');
        try {
            scroll.mockImplementation(() => undefined);
            reveal.mockImplementation(() => undefined);
            const opened = TestBed.createComponent(EpgGuideComponent);
            const guide = opened.componentInstance;
            guide.view.stepDay('next');
            const { dayKey, startMs } = guide.view.axis();
            guide.view.goToToday();
            const program = {
                ...nowProgram('c'),
                start: new Date(startMs + 10 * 3_600_000).toISOString(),
                stop: new Date(startMs + 11 * 3_600_000).toISOString(),
            };
            opened.componentRef.setInput('arrival', {
                channelId: 'c',
                program,
            });
            await settle(opened);
            const arrive = follow.mock.calls[0][1];
            arrive();
            expect(guide.view.dayKey()).toBe(dayKey);
            expect(scroll).toHaveBeenLastCalledWith(10 * guide.zoom(), false);
            expect(dialogOpen).toHaveBeenCalledWith(
                expect.objectContaining({
                    start: program.start,
                    channelName: 'Channel c',
                }),
                expect.any(AbortSignal)
            );
            expect(guide.focus()).toEqual({ row: 2, block: null });

            // Opened by hand: now, and no sheet.
            dialogOpen.mockClear();
            opened.componentRef.setInput('arrival', null);
            arrive();
            expect(guide.view.isToday()).toBe(true);
            expect(scroll).toHaveBeenLastCalledWith(
                guide.view.nowLeftPx(),
                false
            );
            expect(dialogOpen).not.toHaveBeenCalled();
            opened.destroy();
        } finally {
            for (const spy of [follow, scroll, reveal]) spy.mockRestore();
        }
    });

    // 5-DIRECT-F5: opened at the top, then scrolled to the playing channel (or
    // to the programme asked for), the guide drew itself twice, and eighteen
    // rows nobody sees each time; another list too.
    it('draws a list once, where it is about to be: the rows on screen, then the ones near them after the image', async () => {
        const height = jest
            .spyOn(Element.prototype, 'clientHeight', 'get')
            .mockImplementation(function (this: Element) {
                return this.matches('cdk-virtual-scroll-viewport') ? 510 : 0;
            });
        try {
            channels.set(
                Array.from({ length: 100 }, (_unused, index) =>
                    channel(`c${index}`, `c${index}`, index + 1)
                )
            );
            activeChannelId.set('c60');
            const opened = TestBed.createComponent(EpgGuideComponent);
            const guide = opened.componentInstance;
            expect(guide.rowHeightPx()).toBe(51);
            opened.detectChanges();
            const image = async (guideFixture: typeof opened) => {
                await settle(guideFixture);
                await new Promise<void>((done) => afterTheImage(window, done));
                await settle(guideFixture);
            };
            const drawn: ListRange[] = [];
            guide
                .viewport()
                ?.renderedRangeStream.subscribe((range) => drawn.push(range));
            await image(opened);
            // Ten rows of 51 px in 510, from three above the playing one.
            expect(drawn).toEqual([
                { start: 57, end: 67 },
                { start: 45, end: 73 },
            ]);

            // A hit whose channel the words hide, in one render.
            const rowsDrawn = (): number[] =>
                Array.from(
                    (opened.nativeElement as HTMLElement).querySelectorAll(
                        'app-epg-guide-row'
                    ),
                    (row) => Number(row.getAttribute('aria-rowindex'))
                );
            const tenFrom = (first: number) =>
                Array.from({ length: 10 }, (_unused, index) => first + index);
            const loadPrograms = jest.spyOn(
                TestBed.inject(EPG_GUIDE_SOURCE),
                'loadPrograms'
            );
            const asked = () =>
                loadPrograms.mock.calls.flatMap(([window]) => window.channels);
            guide.setFilter('no such channel');
            await image(opened);
            expect(rowsDrawn()).toEqual([]);
            loadPrograms.mockClear();
            guide.openSearchResult({
                channelId: 'c90',
                program: nowProgram('c90'),
            });
            expect(dialogOpen).toHaveBeenCalledTimes(1);
            opened.detectChanges();
            expect(rowsDrawn()).toEqual(tenFrom(89));
            expect(guide.focus()).toEqual({ row: 90, block: null });
            // Its neighbours' programmes, not those of the top of the list.
            expect(asked().length).toBeGreaterThan(0);
            expect(asked().filter(({ number }) => number < 79)).toEqual([]);

            // Eleven channels keep these words: the last ten are on screen.
            guide.setFilter('channel c1');
            opened.detectChanges();
            expect(rowsDrawn()).toEqual(tenFrom(2));
            opened.destroy();

            // Idea 57: its row and its day at once, nothing asked for today.
            loadPrograms.mockClear();
            const noon = new Date();
            noon.setDate(noon.getDate() + 1);
            noon.setHours(12, 0, 0, 0);
            const arrived = TestBed.createComponent(EpgGuideComponent);
            arrived.componentRef.setInput('arrival', {
                channelId: 'c80',
                program: {
                    ...nowProgram('c80'),
                    start: noon.toISOString(),
                    stop: new Date(noon.getTime() + 3_600_000).toISOString(),
                },
            });
            arrived.detectChanges();
            const viewport = arrived.componentInstance.viewport();
            const element = viewport?.elementRef.nativeElement as HTMLElement;
            // jsdom has no scrollTo.
            element.scrollTo = ((to: ScrollToOptions) => {
                element.scrollTop = to.top ?? element.scrollTop;
                element.scrollLeft = to.left ?? element.scrollLeft;
            }) as HTMLElement['scrollTo'];
            const opens: ListRange[] = [];
            viewport?.renderedRangeStream.subscribe((range) =>
                opens.push(range)
            );
            await image(arrived);
            expect(opens).toEqual([
                { start: 78, end: 88 },
                { start: 66, end: 94 },
            ]);
            expect(element.scrollTop).toBe(78 * 51);
            expect(
                loadPrograms.mock.calls.filter(
                    ([{ fromMs }]) => fromMs < Date.now()
                )
            ).toEqual([]);
            arrived.destroy();
        } finally {
            height.mockRestore();
        }
    });

    it('places the new list once when the scope changes, not the offset of the old one', () => {
        // Found on 19 Nov 2026 at 20:36: from « News » to « All channels »,
        // the guide kept the old list's vertical offset and showed channels
        // unrelated to the one playing.
        const placeNewList = jest.spyOn(
            EpgGuideViewportController.prototype,
            'placeNewList'
        );
        try {
            component.setScope('favorites');
            expect(setScope).toHaveBeenCalledWith('favorites');
            expect(placeNewList).toHaveBeenCalledTimes(1);
        } finally {
            placeNewList.mockRestore();
        }
    });

    it('keeps the query and restarts search when the guide source is refreshed', async () => {
        await settle(fixture);
        component.onSearchQueryChange('synthetic');
        revision.update((value) => value + 1);
        fixture.detectChanges();
        expect(component.searchQuery()).toBe('synthetic');
        expect(component.searchStatus()).toBe('loading');
    });

    it('closes on Escape and steps days with PageUp/PageDown', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        const before = component.view.dayKey();
        component.onKeydown(new KeyboardEvent('keydown', { key: 'PageDown' }));
        expect(component.view.dayKey()).not.toBe(before);
        component.onKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(close).toHaveBeenCalled();
        expect(
            fixture.debugElement.query(By.css('app-epg-guide-toolbar'))
        ).toBeTruthy();
    });

    it('ignores guide keys aimed at a toolbar control', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        activate.mockClear();
        const button: HTMLButtonElement = fixture.debugElement.query(
            By.css('app-epg-guide-toolbar button')
        ).nativeElement;
        const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            cancelable: true,
        });
        Object.defineProperty(event, 'target', { value: button });

        component.onKeydown(event);

        expect(activate).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it('handles grid keys only for its own targets, but closes from anywhere', async () => {
        await settle(fixture);
        const viewportEl: HTMLElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        ).nativeElement;
        viewportEl.scrollTo = jest.fn() as unknown as HTMLElement['scrollTo'];
        const close = jest.fn();
        component.close.subscribe(close);
        const outside = document.createElement('div');
        document.body.appendChild(outside);

        // A non-interactive surface outside the guide — the docked player, the
        // header — keeps its keys: nothing moves, nothing is consumed.
        const foreign = keydown('ArrowDown', outside);
        component.onKeydown(foreign);
        expect(component.focus()).toBeNull();
        expect(foreign.defaultPrevented).toBe(false);

        // Nothing focused: the state right after the `G` shortcut opened it.
        component.onKeydown(keydown('ArrowDown', document.body));
        expect(component.focus()).toEqual({ row: 1, block: null });

        const cell: HTMLElement = fixture.debugElement.query(
            By.css('.epg-guide-row__channel')
        ).nativeElement;
        const own = keydown('ArrowDown', cell);
        component.onKeydown(own);
        expect(component.focus()).toEqual({ row: 2, block: null });
        expect(own.defaultPrevented).toBe(true);

        // Escape is the documented close key wherever the focus is.
        component.onKeydown(keydown('Escape', outside));
        expect(close).toHaveBeenCalled();
        outside.remove();
    });

    it('moves the roving focus with its channel and then to a surviving row', async () => {
        schedule.push(nowProgram('c'));
        covered.add('c');
        await settle(fixture);
        component.focusCell(2, 0);
        await settle(fixture);
        expect(component.focus()).toEqual({ row: 2, block: 0 });

        // An uncovered channel above 'c' disappears from the visible rows.
        component.setOnlyWithEpg(true);
        await settle(fixture);
        expect(component.rows().map((row) => row.id)).toEqual(['a', 'c']);
        expect(component.focus()).toEqual({ row: 1, block: 0 });
        const card = fixture.nativeElement.querySelector(
            '.epg-guide-row__block[tabindex="0"]'
        ) as HTMLElement;
        expect(document.activeElement).toBe(card);
        component.onKeydown(keydown('i', card));
        expect(dialogOpen).toHaveBeenCalledWith(
            expect.objectContaining({ channelName: 'Channel c' }),
            expect.any(AbortSignal)
        );

        // Move to a surviving channel when a filter hides the focused row.
        component.setOnlyWithEpg(false);
        component.setFilter('channel b');
        await settle(fixture);
        expect(component.rows().map((row) => row.id)).toEqual(['b']);
        expect(component.focus()).toEqual({ row: 0, block: null });

        // Undoing the filter follows the new focused channel.
        component.setFilter('');
        await settle(fixture);
        expect(component.focus()).toEqual({ row: 1, block: null });
    });

    it('opens a search hit with its own channel and focuses that row', async () => {
        await settle(fixture);
        // Revealing the row scrolls the CDK viewport; jsdom has no scrollTo.
        const viewportEl: HTMLElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        ).nativeElement;
        viewportEl.scrollTo = jest.fn() as unknown as HTMLElement['scrollTo'];

        component.openSearchResult({
            channelId: 'c',
            program: nowProgram('c'),
        });
        expect(dialogOpen).toHaveBeenCalledWith(
            expect.objectContaining({ channelName: 'Channel c' }),
            expect.any(AbortSignal)
        );
        expect(component.focus()).toEqual({ row: 2, block: null });

        dialogOpen.mockClear();
        component.openSearchResult({
            channelId: null,
            program: nowProgram('x'),
        });
        expect(dialogOpen).toHaveBeenCalledWith(
            expect.not.objectContaining({ channelName: expect.anything() }),
            expect.any(AbortSignal)
        );
    });

    // C65 A (2): one field filters the channels and searches the programmes,
    // so a hit's own channel is often hidden by the very words that found it.
    it('clears the one field to open a hit whose channel its words hide', async () => {
        await settle(fixture);
        const viewportEl: HTMLElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        ).nativeElement;
        viewportEl.scrollTo = jest.fn() as unknown as HTMLElement['scrollTo'];

        // Words that keep the hit's channel: nothing is cleared.
        component.setFilter('channel c');
        component.onSearchQueryChange('channel c');
        await settle(fixture);
        component.openSearchResult({
            channelId: 'c',
            program: nowProgram('c'),
        });
        expect(component.filter()).toBe('channel c');
        expect(dialogOpen).toHaveBeenCalledTimes(1);

        dialogOpen.mockClear();
        component.setFilter('c now');
        component.onSearchQueryChange('c now');
        await settle(fixture);
        expect(component.rows()).toEqual([]);

        component.openSearchResult({
            channelId: 'c',
            program: nowProgram('c'),
        });
        expect(component.filter()).toBe('');
        expect(component.searchQuery()).toBe('');
        await settle(fixture);
        expect(dialogOpen).toHaveBeenCalledWith(
            expect.objectContaining({ channelName: 'Channel c' }),
            expect.any(AbortSignal)
        );
        expect(component.focus()).toEqual({ row: 2, block: null });

        // A channel the words do not hide stays hidden: the field keeps them.
        dialogOpen.mockClear();
        component.setFilter('c now');
        await settle(fixture);
        component.openSearchResult({
            channelId: 'z',
            program: nowProgram('z'),
        });
        expect(component.filter()).toBe('c now');
        expect(dialogOpen).toHaveBeenCalledTimes(1);
    });

    it('empties the one field, programme search included, from the no-channel state', async () => {
        await settle(fixture);
        component.setFilter('zz');
        component.onSearchQueryChange('zz');
        await settle(fixture);
        expect(component.rows()).toEqual([]);

        const clear: HTMLButtonElement = fixture.debugElement.query(
            By.css('.epg-guide__no-rows button')
        ).nativeElement;
        clear.click();

        expect(component.filter()).toBe('');
        expect(component.searchQuery()).toBe('');
    });

    it('clears the channel filter on Escape inside the toolbar field, then lets Escape through', async () => {
        await settle(fixture);
        component.setFilter('channel c');
        await settle(fixture);
        const toolbar = fixture.debugElement.query(
            By.directive(EpgGuideToolbarComponent)
        );
        const input: HTMLInputElement = toolbar.query(
            By.css('.guide-toolbar__input input')
        ).nativeElement;
        const cleared = jest.fn();
        toolbar.componentInstance.filterChange.subscribe(cleared);
        const blur = jest.spyOn(input, 'blur');

        input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(cleared).toHaveBeenCalledWith('');
        expect(blur).not.toHaveBeenCalled();

        component.setFilter('');
        await settle(fixture);
        input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(blur).toHaveBeenCalled();
    });

    // C65 A (3): the round « Affichage » menu takes its own Escape (the menu
    // prevents it), so the guide behind it stays open.
    it('closes only the « Affichage » menu on Escape, not the guide', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        const toolbar = fixture.debugElement.query(
            By.directive(EpgGuideToolbarComponent)
        );
        const display = toolbar.query(By.css('.guide-toolbar__display'));
        const trigger = display.injector.get(MatMenuTrigger);
        (display.nativeElement as HTMLButtonElement).click();
        await settle(fixture);
        expect(trigger.menuOpen).toBe(true);
        const panel = document.querySelector(
            '.cdk-overlay-container .guide-toolbar__display-menu'
        ) as HTMLElement;
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        // MatMenu reads the legacy key code.
        Object.defineProperty(escape, 'keyCode', { value: 27 });

        panel.dispatchEvent(escape);
        await settle(fixture);

        expect(escape.defaultPrevented).toBe(true);
        expect(trigger.menuOpen).toBe(false);
        expect(close).not.toHaveBeenCalled();
    });

    // TESTS.md, Guide TV (seen in the app on 20 Nov 2026 at 00:04): the menu
    // hands the focus back to « Affichage », and the second Escape, aimed at
    // that button, must close the guide.
    it('closes the guide on the second Escape, from the « Affichage » button', async () => {
        await settle(fixture);
        const close = jest.fn();
        component.close.subscribe(close);
        const toolbar = fixture.debugElement.query(
            By.directive(EpgGuideToolbarComponent)
        );
        const display = toolbar.query(By.css('.guide-toolbar__display'));
        const button = display.nativeElement as HTMLButtonElement;
        button.click();
        await settle(fixture);
        const panel = document.querySelector(
            '.cdk-overlay-container .guide-toolbar__display-menu'
        ) as HTMLElement;
        const escape = (): KeyboardEvent => {
            const event = new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            });
            // MatMenu reads the legacy key code.
            Object.defineProperty(event, 'keyCode', { value: 27 });
            return event;
        };

        panel.dispatchEvent(escape());
        await settle(fixture);
        expect(close).not.toHaveBeenCalled();

        // The guide listens on the document; like the tests above, hand it
        // the key aimed at the button the menu gave the focus back to.
        const second = keydown('Escape', button);
        component.onKeydown(second);
        expect(close).toHaveBeenCalledTimes(1);
        expect(second.defaultPrevented).toBe(true);
    });

    it('keeps one tabbable grid cell and follows the keyboard with DOM focus', async () => {
        await settle(fixture);
        const viewportEl: HTMLElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        ).nativeElement;
        viewportEl.scrollTo = jest.fn() as unknown as HTMLElement['scrollTo'];
        const cells = (): HTMLElement[] =>
            fixture.debugElement
                .queryAll(By.css('.epg-guide-row__channel'))
                .map((cell) => cell.nativeElement as HTMLElement);

        // Nothing focused yet: the playing row is the grid's Tab stop.
        expect(cells().map((cell) => cell.getAttribute('tabindex'))).toEqual([
            '0',
            '-1',
            '-1',
        ]);

        component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
        await settle(fixture);

        expect(component.focus()).toEqual({ row: 1, block: null });
        expect(cells().map((cell) => cell.getAttribute('tabindex'))).toEqual([
            '-1',
            '0',
            '-1',
        ]);
        expect(document.activeElement).toBe(cells()[1]);

        // A filter that drops the focused row must not leave the grid without
        // a Tab stop: it falls back to the playing row.
        component.setOnlyWithEpg(true);
        await settle(fixture);
        expect(component.rows().map((row) => row.id)).toEqual(['a']);
        expect(cells().map((cell) => cell.getAttribute('tabindex'))).toEqual([
            '0',
        ]);
        expect(document.activeElement).toBe(cells()[0]);
        component.setFilter('synthetic unmatched channel');
        await settle(fixture);
        expect(viewportEl.getAttribute('tabindex')).toBe('0');
        expect(document.activeElement).toBe(viewportEl);
    });

    it.each([
        [true, false, false],
        [false, false, false],
        [true, true, false],
        [false, true, false],
        [true, false, true],
        [false, true, true],
    ] as const)(
        'restores focus after a programme reload (present: %s, row moved: %s, first load fails: %s)',
        async (present, moved, failed) => {
            await settle(fixture);
            const card = fixture.nativeElement.querySelector(
                '.epg-guide-row__block'
            ) as HTMLElement;
            component.focusCell(0, 0);
            await settle(fixture);
            card.focus();
            expect(document.activeElement).toBe(card);

            const source = fixture.debugElement.injector.get(EPG_GUIDE_SOURCE);
            const load = source.loadPrograms;
            let fail = failed;
            let release!: () => void;
            const reload = new Promise<void>((resolve) => {
                release = resolve;
            });
            jest.spyOn(source, 'loadPrograms').mockImplementation(
                async (window) => {
                    await reload;
                    if (fail) throw new Error('Synthetic schedule failure');
                    return load(window);
                }
            );
            if (!present) schedule = [];
            if (moved)
                channels.set([channels()[1], channels()[0], channels()[2]]);
            const row = moved ? 1 : 0;
            revision.update((value) => value + 1);
            fixture.detectChanges();
            expect(component.focus()).toEqual({ row, block: 0 });
            expect(component.focusedBlockFor(row)).toBeNull();
            release();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            await settle(fixture);
            if (failed) {
                expect(component.statusFor(channels()[row].id)).toBe('error');
                expect(component.focus()).toEqual({ row, block: 0 });
                expect(component.focusedBlockFor(row)).toBeNull();
                fail = false;
                revision.update((value) => value + 1);
                fixture.detectChanges();
                await new Promise<void>((resolve) => setTimeout(resolve, 0));
                await settle(fixture);
                expect(component.statusFor(channels()[row].id)).toBe('loaded');
            }

            const target = fixture.nativeElement
                .querySelectorAll('app-epg-guide-row')
                [row].querySelector(
                    present
                        ? '.epg-guide-row__block'
                        : '.epg-guide-row__channel'
                ) as HTMLElement;
            expect(card.isConnected).toBe(false);
            expect(target.getAttribute('tabindex')).toBe('0');
            expect(document.activeElement).toBe(target);
        }
    );

    it('jumps to now on N without scrolling back to a focus left off-screen', async () => {
        await settle(fixture);
        const viewportEl: HTMLElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        ).nativeElement;
        const scrollTo = jest.fn();
        viewportEl.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
        // jsdom reports a zero-sized lane, so this programme counts as hidden.
        component.focusCell(0, 0);
        await settle(fixture);
        scrollTo.mockClear();

        component.onKeydown(keydown('n'));

        // One combined smooth scroll; a reveal after it would cancel it. The
        // focus follows the jump to the playing row.
        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(scrollTo).toHaveBeenCalledWith(
            expect.objectContaining({ top: 0, behavior: 'smooth' })
        );
        expect(component.focus()).toEqual({ row: 0, block: null });
    });

    it('moves the roving focus to a clicked programme card', async () => {
        await settle(fixture);
        const card = fixture.debugElement.query(
            By.css('app-epg-guide-row .epg-guide-row__block')
        );
        expect(card).toBeTruthy();

        card.nativeElement.click();
        await settle(fixture);

        expect(component.focus()).toEqual({ row: 0, block: 0 });
        expect(card.nativeElement.getAttribute('tabindex')).toBe('0');
    });

    it('renders search hits at the display-offset time', async () => {
        offsetMinutes.set(60);
        const program = nowProgram('a');
        searchHits.set([{ channelId: 'a', program }]);
        await settle(fixture);

        expect(component.searchHitStartMs({ channelId: 'a', program })).toBe(
            Date.parse(program.start) + 60 * 60_000
        );

        // The host is asked at each letter: no pause is waited for.
        component.onSearchQueryChange('now');
        await new Promise((resolve) => setTimeout(resolve));
        await settle(fixture);

        const shifted = new Date(Date.parse(program.start) + 60 * 60_000);
        const pad = (value: number) => `${value}`.padStart(2, '0');
        expect(
            fixture.debugElement.query(By.css('.epg-guide__search-meta'))
                .nativeElement.textContent
        ).toContain(`${pad(shifted.getHours())}:${pad(shifted.getMinutes())}`);
    });

    // C65 A (4): while the tall sheet beside the image is on screen, a card
    // opens there; Escape closes it and leaves the guide open, and a click
    // that tunes a channel puts the playing programme back.
    describe('the sheet beside the image', () => {
        function laterCard(channelId: string) {
            const program = {
                ...nowProgram(channelId),
                title: `${channelId} later`,
            };
            return {
                kind: 'block' as const,
                key: 'later',
                block: {
                    program,
                    key: 'later',
                    startMs: 0,
                    stopMs: 1,
                    when: 'future' as const,
                    offsetMin: 0,
                    durationMin: 1,
                },
                leftPx: 0,
                widthPx: 10,
                tier: 'wide' as const,
                nowFillPercent: 0,
                canCatchUp: false,
            };
        }

        it('opens a card there instead of the dialog, and Escape closes only the sheet', async () => {
            schedule.push(nowProgram('c'));
            await settle(fixture);
            const sheet = TestBed.inject(EpgGuideSheetService);
            sheet.attach();
            const closed = jest.fn();
            component.close.subscribe(closed);

            component.openDetails(component.rows()[2], laterCard('c'));
            expect(dialogOpen).not.toHaveBeenCalled();
            expect(sheet.entry()?.data).toEqual(
                expect.objectContaining({
                    title: 'c later',
                    channelName: 'Channel c',
                    primaryAction: null,
                })
            );
            // Channel c's own programmes, for « Ensuite » — not none.
            expect(component.programsFor('c')).toHaveLength(1);
            expect(sheet.entry()?.schedule).toEqual(component.programsFor('c'));

            const escape = keydown('Escape');
            component.onKeydown(escape);
            expect(sheet.entry()).toBeNull();
            expect(closed).not.toHaveBeenCalled();
            expect(escape.defaultPrevented).toBe(true);
            component.onKeydown(keydown('Escape'));
            expect(closed).toHaveBeenCalledTimes(1);
        });

        // 3R-ECHAP-BULLE-FICHE-GUIDE-F4: a shown tooltip (« Maintenant », the
        // title of a short programme) takes Escape on <body> (Material).
        it('closes the sheet, then the guide, one Escape each although a tooltip shows', async () => {
            await settle(fixture);
            const sheet = TestBed.inject(EpgGuideSheetService);
            sheet.attach();
            const closed = jest.fn();
            component.close.subscribe(closed);
            component.openDetails(component.rows()[2], laterCard('c'));
            const pressEscape = (from: Element = document.body): void => {
                from.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        keyCode: 27,
                        bubbles: true,
                        cancelable: true,
                    })
                );
            };
            const hover = async (): Promise<void> => {
                for (const button of fixture.nativeElement.querySelectorAll(
                    'app-epg-guide-toolbar .mat-mdc-tooltip-trigger'
                )) {
                    button.dispatchEvent(new MouseEvent('mouseenter'));
                }
                await new Promise((resolve) => setTimeout(resolve, 20));
                expect(
                    document.querySelector('.mat-mdc-tooltip-show')
                ).not.toBeNull();
            };

            // Typed in the strip beside the image, the key is the strip's.
            await hover();
            const strip = document.createElement('app-epg-guide-now-playing');
            document.body.append(strip);
            pressEscape(strip);
            strip.remove();
            expect(sheet.entry()).not.toBeNull();

            await new Promise((resolve) => setTimeout(resolve, 20));
            await hover();
            pressEscape();
            expect(sheet.entry()).toBeNull();
            expect(closed).not.toHaveBeenCalled();

            pressEscape();
            expect(closed).toHaveBeenCalledTimes(1);
        });

        it('puts the playing programme back when a click tunes a channel, and when the guide goes', async () => {
            await settle(fixture);
            const sheet = TestBed.inject(EpgGuideSheetService);
            sheet.attach();

            component.openDetails(component.rows()[2], laterCard('c'));
            component.pointerRow(component.rows()[2]);
            expect(activate).toHaveBeenCalled();
            expect(sheet.entry()).toBeNull();

            // A click on the playing row tunes nothing, and still closes it.
            component.openDetails(component.rows()[2], laterCard('c'));
            activate.mockClear();
            component.pointerRow(component.rows()[0]);
            expect(activate).not.toHaveBeenCalled();
            expect(sheet.entry()).toBeNull();

            component.openDetails(component.rows()[2], laterCard('c'));
            fixture.destroy();
            expect(sheet.entry()).toBeNull();
        });

        // #27: « Revoir depuis le début » of what plays, in the strip, replays
        // with the rows on screen, filters applied — the I key's queue.
        it('hands the strip the rows on screen while it is open', async () => {
            await settle(fixture);
            const sheet = TestBed.inject(EpgGuideSheetService);
            expect(sheet.displayedRows()).toEqual(component.rows());

            component.setFilter('channel c');
            expect(sheet.displayedRows()?.map((row) => row.id)).toEqual(['c']);

            fixture.destroy();
            expect(sheet.displayedRows()).toBeNull();
        });
    });
});
