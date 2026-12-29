import { OverlayContainer } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { SettingsStore } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { EpgGuideKeptDirective } from './epg-guide-kept.directive';
import { guideNowScrollLeft } from './epg-guide-scroll.util';
import {
    EPG_GUIDE_SOURCE,
    type EpgGuideChannel,
    type EpgGuideSource,
} from './epg-guide-source';
import { EpgGuideComponent } from './epg-guide.component';
import {
    channel,
    nowProgram,
    pastTheImage,
    rowsDrawn,
    settle,
    untranslated,
} from './epg-guide.component.spec-fixtures';

const LIST_WIDTH_PX = 1_200;
/** Ten rows of 51 px. */
const LIST_HEIGHT_PX = 510;

@Component({
    imports: [EpgGuideComponent, EpgGuideKeptDirective],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <app-epg-guide
            *appEpgGuideKept="open(); for: owner(); ready: ready(); let shown"
            [shown]="shown"
            (close)="open.set(false)"
        />
    `,
})
class DirectComponent {
    readonly open = signal(true);
    readonly owner = signal<string | null>('account');
    readonly ready = signal(false);
}

// 5-GUIDE-ROUVRIR-PLEIN-F5: opened again, the guide was built again whole, as
// slowly as the first time.
describe('EpgGuideKeptDirective', () => {
    const channels = signal<EpgGuideChannel[]>([]);
    const activeChannelId = signal<string | null>(null);
    const activate = jest.fn<void, Parameters<EpgGuideSource['activate']>>();
    const known = jest.fn<EpgProgram[] | undefined, [string]>();
    const held = signal(0);
    const loadPrograms = jest.fn(
        async ({ channels: asked }: { channels: readonly EpgGuideChannel[] }) =>
            new Map(asked.map(({ id }) => [id, [nowProgram(id)]]))
    );
    const measures: jest.SpyInstance[] = [];
    let fixture: ComponentFixture<DirectComponent>;

    const direct = () => fixture.componentInstance;
    const page = () => fixture.nativeElement as HTMLElement;
    const guide = () =>
        fixture.debugElement.query(By.directive(EpgGuideComponent))
            ?.componentInstance as EpgGuideComponent;
    const list = () =>
        guide().viewport()?.elementRef.nativeElement as HTMLElement;
    const rowsOf = (element: Element) =>
        Array.from(element.querySelectorAll('app-epg-guide-row'));

    async function close(): Promise<void> {
        direct().open.set(false);
        await pastTheImage(fixture);
    }

    /** As far as its first image. */
    function reopen(): void {
        direct().open.set(true);
        fixture.detectChanges();
    }

    /**
     * The date alone: what waits goes on for real. Never for the whole file:
     * rxjs's `debounceTime`, a closed guide's wait on the window, reads the
     * date and would not end.
     */
    function holdTheDate(now: Date): void {
        jest.useFakeTimers({
            now,
            doNotFake: [
                'nextTick',
                'setImmediate',
                'clearImmediate',
                'setTimeout',
                'clearTimeout',
                'setInterval',
                'clearInterval',
                'requestAnimationFrame',
                'cancelAnimationFrame',
                'queueMicrotask',
                'performance',
            ],
        });
    }

    /** As its clock does at each whole minute. */
    const readTheTime = () =>
        (guide().view as unknown as { tick(): void }).tick();

    beforeEach(async () => {
        localStorage.clear();
        // An element off the page measures nothing.
        const measured = (px: number) =>
            function (this: Element): number {
                return this.isConnected &&
                    this.matches('cdk-virtual-scroll-viewport')
                    ? px
                    : 0;
            };
        measures.push(
            jest
                .spyOn(Element.prototype, 'clientHeight', 'get')
                .mockImplementation(measured(LIST_HEIGHT_PX)),
            jest
                .spyOn(Element.prototype, 'clientWidth', 'get')
                .mockImplementation(measured(LIST_WIDTH_PX))
        );
        activate.mockReset();
        known.mockReset();
        loadPrograms.mockClear();
        channels.set(
            Array.from({ length: 100 }, (_unused, index) =>
                channel(`c${index}`, `c${index}`, index + 1)
            )
        );
        activeChannelId.set('c60');
        const source: EpgGuideSource = {
            channels,
            scopes: signal([{ id: 'all', label: 'All channels', kind: 'all' }]),
            scopeId: signal('all'),
            setScope: jest.fn(),
            loadPrograms,
            knownPrograms: known,
            held,
            loadCoverage: async () => new Set(),
            activeChannelId,
            livePlayback: signal(true),
            activate,
            closeOnPlaybackConfirmation: true,
            searchPrograms: async () => [],
        };
        TestBed.configureTestingModule({
            imports: [DirectComponent],
            providers: [
                { provide: EPG_GUIDE_SOURCE, useValue: source },
                {
                    provide: EpgProgrammeDialogService,
                    useValue: { open: jest.fn() },
                },
                { provide: MatDialog, useValue: { openDialogs: [] } },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(0) },
                },
                { provide: TranslateService, useValue: untranslated() },
            ],
        });
        fixture = TestBed.createComponent(DirectComponent);
        await pastTheImage(fixture);
    });

    afterEach(() => {
        for (const measure of measures.splice(0)) measure.mockRestore();
        jest.useRealTimers();
    });

    it('opens again on the very rows it closed with, those on screen first', async () => {
        const element = page().querySelector('app-epg-guide') as Element;
        const drawn = rowsDrawn(fixture);
        expect(drawn).toHaveLength(28);
        await close();
        expect(page().querySelector('app-epg-guide')).toBeNull();
        // The twelve over them and the six under would cost their styles and
        // their place too.
        expect(rowsOf(element)).toHaveLength(10);

        // A browser forgets the offset of an element off the page, and finds
        // no size there: the window resized, the CDK draws the first rows.
        list().scrollTop = 0;
        window.dispatchEvent(new Event('resize'));
        await new Promise((done) => setTimeout(done, 350));
        await settle(fixture);
        const kept = rowsOf(element);
        expect(
            kept.map((row) => Number(row.getAttribute('aria-rowindex')))
        ).toEqual(drawn.slice(12, 22));
        loadPrograms.mockClear();
        reopen();
        expect(rowsOf(page()).map((row) => kept.indexOf(row))).toEqual(
            kept.map((_row, index) => index)
        );
        expect(list().scrollTop).toBe(57 * 51);
        await pastTheImage(fixture);
        expect(rowsDrawn(fixture)).toEqual(drawn);
        expect(loadPrograms).not.toHaveBeenCalled();
    });

    it('opens as a new guide would: now, every channel, on the one that plays', async () => {
        // A minute that passed between its opening and what is checked moved
        // « now ».
        const midMinute = new Date();
        midMinute.setSeconds(30, 0);
        holdTheDate(midMinute);
        readTheTime();
        const opened = guide();
        opened.setFilter('channel c1');
        opened.stepDay('next');
        opened.onSearchQueryChange('synthetic');
        opened.focusCell(3, null);
        await pastTheImage(fixture);
        await close();
        activeChannelId.set('c20');
        list().scrollTop = 0;

        reopen();
        expect(guide()).toBe(opened);
        expect([
            opened.view.isToday(),
            opened.filter(),
            opened.searchQuery(),
            opened.focus(),
        ]).toEqual([true, '', '', null]);
        expect(rowsDrawn(fixture)).toEqual(
            Array.from({ length: 10 }, (_unused, index) => 18 + index)
        );
        await pastTheImage(fixture);
        expect(opened.view.scrollLeft()).toBe(
            guideNowScrollLeft(
                LIST_WIDTH_PX,
                opened.view.nowLeftPx() ?? NaN,
                opened.channelColumnPx
            )
        );
    });

    // DEFAUT-GUIDE-RECHERCHE-LISTE-PAS-A-SA-PLACE-F8: both stayed in their
    // middle, where the list before was.
    it('opens what the words find at its top, and the words gone, on the one that plays', async () => {
        const opened = guide();
        const words = (typed: string) => () => opened.setFilter(typed);
        const place = (change: () => void) => {
            change();
            fixture.detectChanges();
            return [list().scrollTop / 51, rowsDrawn(fixture)[0]];
        };
        // Eleven channels keep these, and every one the next.
        expect(place(words('channel c1'))).toEqual([0, 1]);
        await pastTheImage(fixture);
        list().scrollTop = 51;
        expect(place(words('channel c'))).toEqual([0, 1]);
        // Gone, they leave as many rows.
        expect(place(words(''))).toEqual([57, 58]);
        await pastTheImage(fixture);
        list().scrollTop = 20 * 51;
        for (const typed of [' ', 'c', 'ch', 'channel']) words(typed)();
        expect(list().scrollTop).toBe(20 * 51);
        words('no such channel')();
        await pastTheImage(fixture);
        expect(place(() => opened.clearField())).toEqual([57, 58]);
    });

    it('takes no key and asks for nothing once closed, and only its own channel closes it', async () => {
        const opened = guide();
        const confirm = () => activate.mock.lastCall?.[3]?.();
        opened.commitRow(opened.rows()[61]);
        await close();
        loadPrograms.mockClear();
        const day = opened.view.dayKey();
        // From the page itself: aimed at the document, no guide takes it.
        document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })
        );
        channels.update((all) => [...all]);
        await pastTheImage(fixture);
        expect(opened.view.dayKey()).toBe(day);
        expect(loadPrograms).not.toHaveBeenCalled();

        reopen();
        await pastTheImage(fixture);
        expect(loadPrograms).toHaveBeenCalled();
        // Open, the keys are its own: → enters the row on what the lane shows.
        const entry = jest.spyOn(opened.view, 'entryBlock');
        document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        expect(entry).toHaveBeenCalledTimes(1);
        expect(opened.focus()).toEqual({ row: 60, block: 0 });
        // The channel asked for before starts only now.
        confirm();
        expect(direct().open()).toBe(true);
        opened.commitRow(opened.rows()[62]);
        confirm();
        expect(direct().open()).toBe(false);
    });

    it('asks again for a logo that failed, as a new guide does', async () => {
        channels.update((all) =>
            all.map((row) => ({
                ...row,
                logoUrl: `https://logos.example/${row.id}.png`,
            }))
        );
        await pastTheImage(fixture);
        const logo = () =>
            page().querySelector('app-epg-guide-row.is-active img');
        logo()?.dispatchEvent(new Event('error'));
        await settle(fixture);
        expect(logo()).toBeNull();
        await close();
        reopen();
        expect(logo()).not.toBeNull();
    });

    // 5-GUIDE-MOLETTE-PAS-MESUREE-F4: the rows' sheet reads that class.
    it('says on its list that the lane slides, and opens again at rest', async () => {
        const slides = () => list().classList.contains('is-sliding');
        expect(slides()).toBe(false);
        guide().view.putLane(40, true);
        fixture.detectChanges();
        expect(slides()).toBe(true);
        await close();
        reopen();
        await pastTheImage(fixture);
        expect(slides()).toBe(false);
    });

    // DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: left open past midnight, it kept
    // the day before, where nothing is on air any more.
    it('goes on with now past midnight, on the rows it shows, unless moved away or closed', async () => {
        const { view } = guide();
        const night = new Date();
        holdTheDate(night);
        const passMidnight = async () => {
            night.setHours(24, 0, 0, 0);
            jest.setSystemTime(night);
            readTheTime();
            await pastTheImage(fixture);
        };
        expect(view.isToday()).toBe(true);
        // Far from c60, which plays.
        list().scrollTop = 20 * 51;
        await passMidnight();
        expect(view.isToday()).toBe(true);
        expect(view.nowLineLeftPx()).toBe(0);
        expect(list().scrollTop).toBe(20 * 51);
        expect(rowsDrawn(fixture)).toEqual(
            Array.from({ length: 28 }, (_unused, index) => 9 + index)
        );

        const day = view.dayKey();
        view.putLane(5000);
        await passMidnight();
        expect(view.dayKey()).toBe(day);
        expect(view.isToday()).toBe(false);

        await close();
        view.putLane(0);
        const closedOn = view.dayKey();
        expect(view.isToday()).toBe(true);
        await passMidnight();
        expect(view.dayKey()).toBe(closedOn);
        reopen();
        expect(view.isToday()).toBe(true);
    });

    // 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: its first opening built it whole, at
    // the click, while a channel played.
    it('is built off the page once ready: its first opening only puts it there', async () => {
        direct().owner.set(null);
        await close();
        await settle(fixture);
        expect(guide()).toBeUndefined();
        loadPrograms.mockClear();
        known.mockImplementation((id) =>
            id === 'c61' ? undefined : [nowProgram(id)]
        );

        direct().ready.set(true);
        await pastTheImage(fixture);
        // Nothing plays: there is no guide to open.
        expect(guide()).toBeUndefined();
        direct().owner.set('account');
        await pastTheImage(fixture);
        const built = guide();
        const rows = rowsOf(list());
        expect(page().querySelector('app-epg-guide')).toBeNull();
        expect(rows[0].getAttribute('aria-rowindex')).toBe('58');
        expect(built.statusFor('c60')).toBe('loaded');
        // Unknown, it is asked for once the guide is there, not before.
        expect(built.statusFor('c61')).toBe('idle');
        expect(loadPrograms).not.toHaveBeenCalled();

        reopen();
        expect(guide()).toBe(built);
        // The very rows built before, and none made at the click.
        const shown = rowsOf(page());
        expect(shown).toHaveLength(10);
        expect(shown.every((row) => rows.includes(row))).toBe(true);
        expect(list().scrollTop).toBe(57 * 51);
        await pastTheImage(fixture);
        expect(rowsDrawn(fixture)).toHaveLength(28);
        expect(built.statusFor('c61')).toBe('loaded');
        // Within a minute of it: one that passes since it was put there moves
        // « now », not the guide.
        const isOnNow = ({ view, channelColumnPx }: EpgGuideComponent) =>
            Math.abs(
                view.scrollLeft() -
                    guideNowScrollLeft(
                        LIST_WIDTH_PX,
                        view.nowLeftPx() ?? NaN,
                        channelColumnPx
                    )
            ) <=
            view.zoom() / 60;
        expect(isOnNow(built)).toBe(true);

        // The next one is built at the size this one closed with, on now.
        await close();
        direct().owner.set(null);
        await settle(fixture);
        direct().owner.set('account');
        await pastTheImage(fixture);
        expect(guide()).not.toBe(built);
        expect(rowsOf(list())).toHaveLength(10);
        expect(guide().view.laneWidthPx()).toBe(
            LIST_WIDTH_PX - built.channelColumnPx
        );
        expect(isOnNow(guide())).toBe(true);
    });

    // 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: closed, then another channel opened in
    // Direct, it kept the rows around the one before: drawn anew at the click.
    it('waits on the channel opened since, once its rows are there, whatever the list', async () => {
        known.mockImplementation((id) => [nowProgram(id)]);
        const waiting = () =>
            rowsOf(list()).map((row) =>
                Number(row.getAttribute('aria-rowindex'))
            );
        const tenFrom = (first: number) =>
            Array.from({ length: 10 }, (_unused, index) => first + index);
        await close();
        loadPrograms.mockClear();

        activeChannelId.set('c20');
        await pastTheImage(fixture);
        // Nothing is drawn with that channel's first image.
        expect(waiting()).toEqual(tenFrom(58));
        held.set(1);
        await pastTheImage(fixture);
        expect(waiting()).toEqual(tenFrom(18));

        // Another category, as long.
        channels.update((all) =>
            [...all]
                .reverse()
                .map((row, index) => ({ ...row, number: index + 1 }))
        );
        held.set(2);
        await pastTheImage(fixture);
        expect(waiting()).toEqual(tenFrom(77));
        expect(guide().statusFor('c20')).toBe('loaded');
        expect(loadPrograms).not.toHaveBeenCalled();

        const kept = rowsOf(list());
        reopen();
        const shown = rowsOf(page());
        expect(shown).toHaveLength(10);
        expect(shown.every((row, index) => row === kept[index])).toBe(true);
        expect(list().scrollTop).toBe(76 * 51);
    });

    it('is kept for one account, and never under a menu of its own', async () => {
        const isKept = async (
            before: () => void,
            whileClosed: () => void = () => undefined
        ) => {
            const opened = guide();
            before();
            await close();
            whileClosed();
            await settle(fixture);
            reopen();
            await pastTheImage(fixture);
            return guide() === opened;
        };
        const over = (panel: string) => () => {
            const pane = document.createElement('div');
            pane.className = `cdk-overlay-pane ${panel}`;
            TestBed.inject(OverlayContainer)
                .getContainerElement()
                .replaceChildren(pane);
        };
        const nothing = () => undefined;

        expect(await isKept(nothing)).toBe(true);
        expect(await isKept(nothing, () => direct().owner.set('another'))).toBe(
            false
        );
        // The button that closes the guide has a tooltip too.
        expect(await isKept(over('mat-mdc-tooltip-panel'))).toBe(true);
        expect(await isKept(over('mat-mdc-menu-panel'))).toBe(false);
        // Nothing plays any more.
        TestBed.inject(OverlayContainer)
            .getContainerElement()
            .replaceChildren();
        expect(await isKept(() => direct().owner.set(null))).toBe(false);
    });
});
