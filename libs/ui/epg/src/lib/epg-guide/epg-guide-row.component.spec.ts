import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NEVER, of } from 'rxjs';
import { buildGuideDayAxis, EpgGuideDayAxis } from './epg-guide-layout.util';
import { EpgGuideRowComponent } from './epg-guide-row.component';
import type { EpgGuideRowStatus } from './epg-guide-rows';
import { EpgGuideChannel } from './epg-guide-source';

const MINUTE_MS = 60_000;

const CHANNEL: EpgGuideChannel = {
    id: 'a',
    number: 1,
    name: 'Channel a',
    logoUrl: null,
    epgKey: 'a',
};

function todayDateKey(): string {
    const now = new Date();
    const pad = (value: number) => `${value}`.padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
        now.getDate()
    )}`;
}

describe('EpgGuideRowComponent', () => {
    let fixture: ComponentFixture<EpgGuideRowComponent>;
    let component: EpgGuideRowComponent;
    let axis: EpgGuideDayAxis;
    /** Fixed "now" in the middle of the rendered day, so no case is clock-dependent. */
    let nowMs: number;
    const ahead = jest.fn();

    function program(
        title: string,
        fromNowMin: number,
        toNowMin: number
    ): EpgProgram {
        return {
            start: new Date(nowMs + fromNowMin * MINUTE_MS).toISOString(),
            stop: new Date(nowMs + toNowMin * MINUTE_MS).toISOString(),
            channel: 'a',
            title,
            desc: null,
            category: null,
        };
    }

    function render(
        programs: readonly EpgProgram[],
        overrides: {
            status?: EpgGuideRowStatus;
            catchUpAvailable?: boolean;
            rowFocused?: boolean;
            focusedBlock?: number | null;
            tabbable?: boolean;
        } = {}
    ): void {
        fixture.componentRef.setInput('channel', CHANNEL);
        fixture.componentRef.setInput('axis', axis);
        fixture.componentRef.setInput('programs', programs);
        fixture.componentRef.setInput('status', overrides.status ?? 'loaded');
        fixture.componentRef.setInput('nowMs', nowMs);
        fixture.componentRef.setInput('hourWidthPx', 240);
        fixture.componentRef.setInput(
            'catchUp',
            overrides.catchUpAvailable
                ? { canWatch: () => true, watch: jest.fn(), ahead }
                : undefined
        );
        fixture.componentRef.setInput(
            'rowFocused',
            overrides.rowFocused ?? false
        );
        fixture.componentRef.setInput(
            'focusedBlock',
            overrides.focusedBlock ?? null
        );
        fixture.componentRef.setInput('tabbable', overrides.tabbable ?? false);
        fixture.detectChanges();
    }

    function tabIndexes(): (string | null)[] {
        return fixture.debugElement
            .queryAll(By.css('[data-epg-guide-grid]'))
            .map((element) =>
                (element.nativeElement as HTMLElement).getAttribute('tabindex')
            );
    }

    beforeEach(() => {
        axis = buildGuideDayAxis(todayDateKey());
        nowMs = axis.startMs + 12 * 60 * MINUTE_MS;
        TestBed.configureTestingModule({
            imports: [EpgGuideRowComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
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
        fixture = TestBed.createComponent(EpgGuideRowComponent);
        component = fixture.componentInstance;
    });

    // 3R-LECTEURS-P18F-2-3: a double-click used to say whether the row was
    // already playing on its first click (an MPV/VLC launch could then be
    // replayed). Every row plays in the app now: a double-click commits,
    // nothing more, whether the row was playing or not.
    it('commits each double-click alike, whether or not the row was already playing', () => {
        render([]);
        const committed = jest.fn();
        const activated = jest.fn();
        component.channelCommitted.subscribe(committed);
        component.channelActivated.subscribe(activated);
        const channel = fixture.nativeElement.querySelector(
            '.epg-guide-row__channel'
        ) as HTMLElement;
        // What Direct reads as the button goes down (`askListAhead`).
        expect(channel.dataset['liveChannel']).toBe(CHANNEL.id);
        const click = (detail: number) =>
            channel.dispatchEvent(
                new MouseEvent('click', { detail, bubbles: true })
            );
        click(1);
        fixture.componentRef.setInput('active', true);
        fixture.detectChanges();
        click(2);
        channel.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        click(1);
        click(2);
        channel.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(committed.mock.calls).toEqual([[undefined], [undefined]]);
        expect(activated).toHaveBeenCalledTimes(2);
    });

    it('activates the channel when the on-now card is clicked', () => {
        render([program('on now', -20, 40)]);
        const activated = jest.fn();
        const details = jest.fn();
        component.channelActivated.subscribe(activated);
        component.detailsRequested.subscribe(details);

        const card = fixture.debugElement.query(
            By.css('.epg-guide-row__block')
        );
        expect(card.nativeElement.classList).toContain('is-now');
        // It starts the channel, as its cell does: `askListAhead` hears it too
        // (5-CHAINE-VERSIONS-DES-L-APPUI-F5).
        expect(card.nativeElement.dataset['liveChannel']).toBe(CHANNEL.id);
        card.nativeElement.click();

        expect(activated).toHaveBeenCalled();
        expect(details).not.toHaveBeenCalled();
    });

    it('opens details for a past card instead of switching channel', () => {
        render([program('earlier', -180, -120)]);
        const activated = jest.fn();
        const details = jest.fn();
        component.channelActivated.subscribe(activated);
        component.detailsRequested.subscribe(details);

        const card: HTMLElement = fixture.debugElement.query(
            By.css('.epg-guide-row__block')
        ).nativeElement;
        card.click();

        expect(details).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'block' })
        );
        expect(activated).not.toHaveBeenCalled();
        // No channel starts: none is told as the button goes down.
        expect(card.closest('[data-live-channel]')).toBeNull();
    });

    it('reports a catch-up click as watch only, not as details, told before as the button goes down', () => {
        const earlier = program('earlier', -180, -120);
        render([earlier], { catchUpAvailable: true });
        const details = jest.fn();
        const watch = jest.fn();
        component.detailsRequested.subscribe(details);
        component.watchRequested.subscribe(watch);

        const button = fixture.debugElement.query(
            By.css('.epg-guide-row__watch')
        );
        expect(button).toBeTruthy();
        // 5-EMISSION-PASSEE-DEMARRE-F5: the button alone, not its card.
        const press = new MouseEvent('pointerdown', { bubbles: true });
        ahead.mockClear();
        button.nativeElement
            .closest('.epg-guide-row__block')
            .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        button.nativeElement.dispatchEvent(press);
        expect(ahead.mock.calls).toEqual([[press, CHANNEL, earlier]]);
        expect(watch).not.toHaveBeenCalled();
        button.nativeElement.click();

        expect(watch).toHaveBeenCalledWith(
            expect.objectContaining({ canCatchUp: true })
        );
        expect(details).not.toHaveBeenCalled();
    });

    it('keeps room for the replay button on the programmes that have it only', () => {
        render([program('earlier', -180, -120), program('on', -30, 30)], {
            catchUpAvailable: true,
        });

        const blocks = fixture.debugElement.queryAll(
            By.css('.epg-guide-row__block')
        );
        expect(
            blocks.map(({ nativeElement }) => ({
                title: nativeElement.getAttribute('aria-label'),
                room: nativeElement.classList.contains('has-replay'),
                button: !!nativeElement.querySelector('.epg-guide-row__watch'),
            }))
        ).toEqual([
            { title: 'earlier', room: true, button: true },
            { title: 'on', room: false, button: false },
        ]);
    });

    it('renders the empty note when the host says there is no EPG', () => {
        render([], { status: 'none' });

        expect(
            fixture.debugElement.query(By.css('.epg-guide-row__empty'))
        ).toBeTruthy();
        expect(
            fixture.debugElement.queryAll(By.css('.epg-guide-row__skeleton'))
        ).toHaveLength(0);
    });

    it('renders skeletons while programmes are loading', () => {
        render([], { status: 'loading' });

        expect(
            fixture.debugElement.queryAll(By.css('.epg-guide-row__skeleton'))
                .length
        ).toBeGreaterThan(0);
        expect(
            fixture.debugElement.query(By.css('.epg-guide-row__empty'))
        ).toBeNull();
    });

    it('keeps the loading skeletons in one lane-wide band, beside the channel column', () => {
        // #16: drawn from the lane's start (midnight), they were out of view
        // once the guide scrolled to now; the band keeps them by the channels.
        render([], { status: 'loading' });

        const band = fixture.debugElement.query(
            By.css('.epg-guide-row__loading')
        );
        expect(band).toBeTruthy();
        const skeletons = band.queryAll(By.css('.epg-guide-row__skeleton'));
        expect(skeletons).toHaveLength(3);
        for (const skeleton of skeletons) {
            expect((skeleton.nativeElement as HTMLElement).style.left).toBe('');
        }
    });

    it('moves the roving tabindex between the channel cell and the focused card', () => {
        // [channel cell, card] — a row nobody points at is fully untabbable.
        render([program('on now', -20, 40)]);
        expect(tabIndexes()).toEqual(['-1', '-1']);

        // The shell's fallback row: Tab lands on the channel cell.
        render([program('on now', -20, 40)], { tabbable: true });
        expect(tabIndexes()).toEqual(['0', '-1']);

        // Keyboard focus on the row itself keeps it on the channel cell...
        render([program('on now', -20, 40)], { rowFocused: true });
        expect(tabIndexes()).toEqual(['0', '-1']);

        // ...and moves to the card once a programme is focused.
        render([program('on now', -20, 40)], {
            rowFocused: true,
            focusedBlock: 0,
        });
        expect(tabIndexes()).toEqual(['-1', '0']);
    });

    it('reports the clicked cell so the roving focus follows the mouse', () => {
        render([program('on now', -20, 40)]);
        const focused: (number | null)[] = [];
        component.focusRequested.subscribe((block) => focused.push(block));

        fixture.debugElement
            .query(By.css('.epg-guide-row__channel'))
            .nativeElement.click();
        fixture.debugElement
            .query(By.css('.epg-guide-row__block'))
            .nativeElement.click();

        expect(focused).toEqual([null, 0]);
    });

    it('exposes the grid roles the guide viewport announces', () => {
        render([program('on now', -20, 40)]);

        expect(fixture.nativeElement.getAttribute('role')).toBe('row');
        expect(
            fixture.debugElement
                .queryAll(By.css('[role="gridcell"]'))
                .map((cell) => (cell.nativeElement as HTMLElement).className)
        ).toEqual(['epg-guide-row__channel-cell', 'epg-guide-row__lane']);
    });

    it('marks its channel cell and cards as guide-owned keyboard surfaces', () => {
        render([program('on now', -20, 40)]);

        expect(
            fixture.debugElement.queryAll(By.css('[data-epg-guide-grid]'))
        ).toHaveLength(2);
    });

    // 3R-GUIDE-CHAINE-SANS-LOGO-INITIALES-F1 (`guide-tv.html` `.logo.l28`):
    // a channel without a logo shows its letters, as the Direct list does —
    // not the same TV icon on every row.
    describe('the logo slot', () => {
        function showChannel(channel: Partial<EpgGuideChannel>): void {
            fixture.componentRef.setInput('channel', {
                ...CHANNEL,
                ...channel,
            });
            fixture.detectChanges();
        }
        const slot = () =>
            fixture.nativeElement.querySelector(
                '.epg-guide-row__logo'
            ) as HTMLElement;

        beforeEach(() => render([]));

        it('shows the letters of a channel without a logo, not a TV icon', () => {
            showChannel({ name: 'FR: TF1 HEVC', logoUrl: null });

            expect(slot().textContent?.trim()).toBe('TF1');
            expect(slot().querySelector('mat-icon')).toBeNull();
            expect(slot().querySelector('img')).toBeNull();

            showChannel({ name: 'DAZN 1 FHD', logoUrl: '' });
            expect(slot().textContent?.trim()).toBe('DA1');
        });

        // 5-GUIDE-LETTRES-AVANT-LOGO-F5: the style hides the letters that
        // come right after a painted logo.
        it('shows the letters until the logo has painted, then the logo alone', () => {
            showChannel({ name: 'TF1', logoUrl: 'https://logo.test/tf1.png' });
            const logo = slot().querySelector('img') as HTMLImageElement;
            const letters = slot().querySelector('.epg-guide-row__initials');

            expect(logo.getAttribute('src')).toBe('https://logo.test/tf1.png');
            expect(letters?.getAttribute('data-initials')).toBe('TF1');
            expect(logo.matches('.is-loaded')).toBe(false);

            logo.dispatchEvent(new Event('load'));
            expect(slot().querySelector('img.is-loaded + .is-waiting')).toBe(
                letters
            );

            // The guide reuses the row: not this logo under the next name.
            showChannel({ name: 'C8', logoUrl: 'https://logo.test/c8.png' });
            expect(slot().querySelectorAll('img')).toHaveLength(1);
            expect(slot().querySelector('img')).not.toBe(logo);
            expect(slot().querySelector('img.is-loaded')).toBeNull();
        });

        it('shows the letters when the logo fails to load, and the next channel its own logo', () => {
            showChannel({
                name: 'M6 HD',
                logoUrl: 'https://logo.test/gone.png',
            });
            slot().querySelector('img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();

            expect(slot().querySelector('img')).toBeNull();
            expect(slot().textContent?.trim()).toBe('M6');

            showChannel({ name: 'C8', logoUrl: 'https://logo.test/c8.png' });
            expect(slot().querySelector('img')?.getAttribute('src')).toBe(
                'https://logo.test/c8.png'
            );

            // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: broken by a missing
            // network, asked again once it is back.
            const onLine = jest.spyOn(navigator, 'onLine', 'get');
            const network = (there: boolean) => {
                onLine.mockReturnValue(there);
                window.dispatchEvent(new Event(there ? 'online' : 'offline'));
                TestBed.tick();
                fixture.detectChanges();
            };
            network(false);
            slot().querySelector('img')?.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            expect(slot().querySelector('img')).toBeNull();
            network(true);
            expect(slot().querySelector('img')?.getAttribute('src')).toBe(
                'https://logo.test/c8.png'
            );
            onLine.mockRestore();
        });
    });

    // T11, Idée 2 « La frise sous l'image » (notes/maquettes-validees/guide-tv.html).
    describe('Idée 2', () => {
        const text = (selector: string) =>
            (
                fixture.nativeElement.querySelector(selector) as HTMLElement
            )?.textContent
                ?.replace(/\s+/g, ' ')
                .trim();

        it('hatches the lane after the last programme, from its end to the end of the day', () => {
            render([
                program('earlier', -180, -120),
                program('on now', -20, 40),
            ]);

            const blocks = component.blocks();
            const last = blocks[blocks.length - 1];
            const left = last.leftPx + last.widthPx + 4;
            expect(component.tail()).toEqual({
                leftPx: left,
                widthPx: component.trackWidthPx() - left,
                afterMs: nowMs + 40 * MINUTE_MS,
            });
            const band = fixture.nativeElement.querySelector(
                '.epg-guide-row__tail'
            ) as HTMLElement;
            expect(band.style.left).toBe(`${left}px`);
            expect(band.style.width).toBe(
                `${component.trackWidthPx() - left}px`
            );
            expect(band.textContent?.trim()).toBe('EPG.GUIDE.NOTHING_AFTER');
        });

        // guide-tv.html:292, « 22:40 – 23:05 › »: only the programme across the
        // visible lane's right edge, and only its class changes as it scrolls.
        it('marks the programme that goes on past the visible lane', () => {
            render([
                program('earlier', -120, -60),
                program('on now', -20, 40),
                program('later', 40, 100),
            ]);
            const cut = () =>
                Array.from(
                    (fixture.nativeElement as HTMLElement).querySelectorAll(
                        '.epg-guide-row__block.is-cut-right'
                    )
                ).map((element) => element.getAttribute('aria-label'));
            expect(cut()).toEqual([]);

            const visibleEnd = signal(0);
            fixture.componentRef.setInput('visibleEnd', visibleEnd);
            fixture.detectChanges();
            expect(cut()).toEqual([]);

            const [, onNow, later] = component.blocks();
            visibleEnd.set(onNow.leftPx + 30);
            fixture.detectChanges();
            expect(cut()).toEqual(['on now']);

            visibleEnd.set(later.leftPx + 30);
            fixture.detectChanges();
            expect(cut()).toEqual(['later']);

            visibleEnd.set(later.leftPx + later.widthPx);
            fixture.detectChanges();
            expect(cut()).toEqual([]);
        });

        // guide-tv.html:289, « ‹ 20:00 – 20:45 »: only the programme begun
        // before the visible lane, and only its class changes as it scrolls.
        it('marks the programme begun before the visible lane', () => {
            const cut = () =>
                Array.from(
                    (fixture.nativeElement as HTMLElement).querySelectorAll(
                        '.epg-guide-row__block.is-cut-left'
                    )
                ).map((element) => element.getAttribute('aria-label'));
            const visibleStart = signal(0);
            const visibleEnd = signal(0);
            fixture.componentRef.setInput('visibleStart', visibleStart);
            fixture.componentRef.setInput('visibleEnd', visibleEnd);
            render([
                program('earlier', -120, -60),
                program('on now', -20, 40),
                program('later', 40, 100),
            ]);
            const [, onNow, later] = component.blocks();
            visibleStart.set(onNow.leftPx + 30);
            fixture.detectChanges();
            expect(cut()).toEqual([]);

            visibleEnd.set(onNow.leftPx + 1000);
            fixture.detectChanges();
            expect(cut()).toEqual(['on now']);
            const before = component.leftCut();
            visibleStart.set(onNow.leftPx + 35);
            expect(component.leftCut()).toBe(before);

            visibleStart.set(later.leftPx);
            fixture.detectChanges();
            expect(cut()).toEqual([]);
        });

        // The lock of the cost sideways (5-GUIDE-MOLETTE-PAS-MESUREE-F4): read
        // in the template, an edge crossed had the whole row checked again.
        it('marks both edges without checking its row again', () => {
            const visibleStart = signal(0);
            const visibleEnd = signal(0);
            fixture.componentRef.setInput('visibleStart', visibleStart);
            fixture.componentRef.setInput('visibleEnd', visibleEnd);
            render([program('on now', -20, 40), program('later', 40, 100)]);
            const marks = () =>
                Array.from(
                    (fixture.nativeElement as HTMLElement).querySelectorAll(
                        '.epg-guide-row__block'
                    )
                ).map(({ classList }) =>
                    ['is-cut-left', 'is-cut-right'].filter((mark) =>
                        classList.contains(mark)
                    )
                );
            const [onNow, later] = component.blocks();
            visibleEnd.set(later.leftPx + 30);
            fixture.detectChanges();
            expect(marks()).toEqual([[], ['is-cut-right']]);

            const checked = jest.spyOn(component, 'blockTabIndex');
            visibleStart.set(onNow.leftPx + 30);
            visibleEnd.set(later.leftPx + later.widthPx);
            fixture.detectChanges();
            expect(marks()).toEqual([['is-cut-left'], []]);
            expect(checked).not.toHaveBeenCalled();
        });

        // 5-GUIDE-MOLETTE-PAS-MESUREE-F4: where the lane rests, not where a
        // slide has it now: the browser holds them on the way.
        it('holds the words of that programme beside the column, where the lane rests', () => {
            const held = (edge = '--epg-guide-held') =>
                Array.from(
                    (
                        fixture.nativeElement as HTMLElement
                    ).querySelectorAll<HTMLElement>('.epg-guide-row__block')
                ).map((element) => element.style.getPropertyValue(edge));
            const restStart = signal(0);
            fixture.componentRef.setInput('restStart', restStart);
            fixture.componentRef.setInput('visibleStart', signal(0));
            render([program('on now', -20, 40), program('later', 40, 100)]);
            expect(held()).toEqual(['', '']);

            const [onNow, later] = component.blocks();
            restStart.set(onNow.leftPx + 30);
            fixture.detectChanges();
            expect(held()).toEqual(['42px', '']);

            // A fraction of a pixel away, the row is not drawn again.
            const before = component.held();
            restStart.set(onNow.leftPx + 30.4);
            expect(component.held()).toBe(before);
            restStart.set(onNow.leftPx + 30);

            // Compact rows centre them: from the middle of 236px.
            fixture.componentRef.setInput('density', 'compact');
            fixture.detectChanges();
            expect(held()).toEqual(['-76px', '']);

            // 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8: once the lane is
            // measured, before its end too. The next one, 30px of it in view,
            // goes back to its first letter at most (9px in).
            const ends = () => held('--epg-guide-held-end');
            expect(ends()).toEqual(['', '']);
            const restEnd = signal(later.leftPx + 30);
            fixture.componentRef.setInput('restEnd', restEnd);
            fixture.detectChanges();
            expect(held()).toEqual(['-76px', '-109px']);
            expect(ends()).toEqual(['140px', '-100px']);
            restEnd.set(later.leftPx + 60);
            fixture.detectChanges();
            expect(ends()).toEqual(['170px', '-70px']);
            const measured = component.held();
            restEnd.set(later.leftPx + 60.4);
            expect(component.held()).toBe(measured);
        });

        // The lock of the cause (5-GUIDE-MOLETTE-PAS-MESUREE-F4): a box the
        // browser must hold, or ask « are you held? », for each programme on
        // each frame of the wheel.
        it('leaves the words to the browser only while the lane slides', () => {
            const sheet = readFileSync(
                resolve(
                    process.cwd(),
                    'libs/ui/epg/src/lib/epg-guide/epg-guide-row.component.scss'
                ),
                'utf8'
            )
                .replace(/\r\n/g, '\n')
                .replace(/^\s*\/\/.*$/gm, '');
            const from = (head: string) => {
                const start = sheet.indexOf(`\n${head} {\n`);
                expect(start).toBeGreaterThan(-1);
                return { start, rule: sheet.slice(start).split('\n}\n')[0] };
            };
            const atRest = from('.epg-guide-row__words');
            const sliding = from(
                ':host-context(.is-sliding) .epg-guide-row__words'
            );
            expect(atRest.rule).toContain('position: relative;');
            expect(atRest.rule).not.toContain('sticky');
            expect(sliding.rule).toContain('position: sticky;');
            // At both edges, as the guide itself holds them at rest.
            expect(sliding.rule).toMatch(/\n {4}left: .+;\n {4}right: 12px;/);
            // As heavy as the compact rule: the last one wins.
            expect(sliding.start).toBeGreaterThan(atRest.start);
            expect(sheet).not.toMatch(/container-type|@container/);
        });

        // 5-GUIDE-ROUVERT-LIGNES-VIDES-F5: every row drew its whole day in
        // the one image that opens the guide. 4 px a minute, now at 2880 px.
        it('draws the programmes near the visible lane, those a scroll reaches, and the one that holds the keyboard', () => {
            const day = [
                program('dawn', -600, -540),
                program('before', -120, -60),
                program('on now', 0, 60),
                program('after', 120, 180),
                program('night', 600, 660),
            ];
            const drawn = () =>
                Array.from(
                    (fixture.nativeElement as HTMLElement).querySelectorAll(
                        '.epg-guide-row__block'
                    )
                ).map((element) => element.getAttribute('aria-label'));
            const visibleStart = signal(0);
            const visibleEnd = signal(0);
            fixture.componentRef.setInput('visibleStart', visibleStart);
            fixture.componentRef.setInput('visibleEnd', visibleEnd);
            render(day);
            // The lane is not measured yet: nothing is left out.
            expect(drawn()).toEqual(day.map(({ title }) => title));

            visibleStart.set(2800);
            visibleEnd.set(3400);
            fixture.detectChanges();
            expect(drawn()).toEqual(['before', 'on now', 'after']);

            visibleStart.set(5000);
            visibleEnd.set(5600);
            fixture.detectChanges();
            expect(drawn()).toEqual(['night']);

            render(day, { rowFocused: true, focusedBlock: 1 });
            expect(drawn()).toEqual(['before', 'night']);
            const focused: (number | null)[] = [];
            component.focusRequested.subscribe((block) => focused.push(block));
            fixture.debugElement
                .queryAll(By.css('.epg-guide-row__block'))
                .forEach(({ nativeElement }) => nativeElement.click());
            expect(focused).toEqual([1, 4]);
        });

        it('keeps the same answer while the scroll stays inside one programme', () => {
            render([program('on now', -20, 40)]);
            const [onNow] = component.blocks();
            const visibleEnd = signal(onNow.leftPx + 30);
            fixture.componentRef.setInput('visibleEnd', visibleEnd);
            fixture.detectChanges();
            const before = component.rightCut();
            visibleEnd.set(onNow.leftPx + 38);
            expect(component.rightCut()).toBe(before);
        });

        it('draws no band when the day is filled to its end, nor before the row is loaded', () => {
            render([program('all night', -20, 24 * 60)]);
            expect(component.tail()).toBeNull();
            expect(
                fixture.nativeElement.querySelector('.epg-guide-row__tail')
            ).toBeNull();

            render([program('on now', -20, 40)], { status: 'loading' });
            expect(component.tail()).toBeNull();

            render([], { status: 'none' });
            expect(component.tail()).toBeNull();
            expect(text('.epg-guide-row__empty')).toBe(
                'EPG.GUIDE.NO_PROGRAMME_INFO_LONG'
            );
        });

        // C65 A (5): a provider that answered without this channel is not
        // a failure to load; only a real failure still says so.
        it('says the provider gives no programme once it answered without one, and keeps the failure for a failure', () => {
            render([], { status: 'loaded' });
            expect(text('.epg-guide-row__empty')).toBe(
                'EPG.GUIDE.NO_PROVIDER_PROGRAMME'
            );

            render([], { status: 'error' });
            expect(text('.epg-guide-row__empty')).toBe('EPG.ERROR');

            // A channel the host has no guide key for was never asked.
            render([], { status: 'none' });
            expect(text('.epg-guide-row__empty')).toBe(
                'EPG.GUIDE.NO_PROGRAMME_INFO_LONG'
            );
        });

        it('says « Tu regardes » above the watched channel only, without its number', () => {
            render([program('on now', -20, 40)]);
            expect(
                fixture.nativeElement.querySelector(
                    '.epg-guide-row__name small'
                )
            ).toBeNull();
            expect(text('.epg-guide-row__name')).toBe('Channel a');

            fixture.componentRef.setInput('active', true);
            fixture.detectChanges();
            const name = fixture.nativeElement.querySelector(
                '.epg-guide-row__name'
            ) as HTMLElement;
            expect(
                [...name.children].map((child) => child.tagName.toLowerCase())
            ).toEqual(['small', 'b']);
            expect(text('.epg-guide-row__name small')).toBe(
                'EPG.GUIDE.PLAYING'
            );
            expect(
                fixture.nativeElement.querySelector('.epg-guide-row__num')
            ).toBeNull();
        });

        it('puts the title first, then the hours and the category, with no « on now » tag', () => {
            render([
                {
                    ...program('Les Veilleurs du port', -20, 40),
                    category: 'Série',
                },
            ]);
            const card = fixture.nativeElement.querySelector(
                '.epg-guide-row__block'
            ) as HTMLElement;
            // One box holds the words, kept beside the channel column
            // (#19 of window 5): the title, then the hours.
            expect([...card.children].map((child) => child.className)).toEqual([
                'epg-guide-row__words',
            ]);
            expect(
                [...card.children[0].children].map((child) => child.className)
            ).toEqual(['epg-guide-row__title', 'epg-guide-row__time']);
            expect(text('.epg-guide-row__title')).toBe('Les Veilleurs du port');
            expect(text('.epg-guide-row__time')).toMatch(
                /^\d\d:\d\d – \d\d:\d\d · Série$/
            );
            expect(
                card.querySelector('.epg-guide-row__tag, .epg-guide-row__fill')
            ).toBeNull();
        });
    });
});
