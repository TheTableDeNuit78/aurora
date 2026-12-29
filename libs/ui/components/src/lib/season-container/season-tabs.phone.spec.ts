import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService, type DownloadItem } from '@iptvnator/services';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { PHONE_UPRIGHT_MEDIA } from './phone-upright';
import { SeasonContainerComponent } from './season-container.component';
import {
    MAX_SEASON_CHIPS,
    SeasonTabsComponent,
    usesSeasonMenu,
} from './season-tabs.component';

// 3R-TEL-FICHE-SERIE-F5 (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres
// ecrans de telephone »): a series' seasons on a phone held upright, as
// fiche-serie.html — the mock-up's pills in a row that scrolls sideways,
// whatever their number, the chosen one brought into sight; one season, a
// title. The PC keeps its words over a sliding line, and its menu past four.

/** The device answers the phone's query (or not), as the shell's would. */
function fakeDevice(phone: boolean): typeof window.matchMedia {
    return ((query: string) => ({
        matches: phone && query === PHONE_UPRIGHT_MEDIA,
        media: query,
        onchange: null,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        addListener: jest.fn(),
        removeListener: jest.fn(),
        dispatchEvent: jest.fn(),
    })) as unknown as typeof window.matchMedia;
}

const keys = (count: number) =>
    Array.from({ length: count }, (_, index) => String(index + 1));

/** jsdom has no layout: a box placed by hand. */
const rect = (left: number, width: number) =>
    ({
        left,
        top: 0,
        width,
        height: 34,
        right: left + width,
        bottom: 34,
        x: left,
        y: 0,
        toJSON: () => ({}),
    }) as DOMRect;

describe('usesSeasonMenu', () => {
    it('opens a menu past four seasons with a mouse, never on a phone', () => {
        expect(usesSeasonMenu(MAX_SEASON_CHIPS, false)).toBe(false);
        expect(usesSeasonMenu(MAX_SEASON_CHIPS + 1, false)).toBe(true);
        expect(usesSeasonMenu(12, false)).toBe(true);
        expect(usesSeasonMenu(MAX_SEASON_CHIPS + 1, true)).toBe(false);
        expect(usesSeasonMenu(12, true)).toBe(false);
        expect(usesSeasonMenu(1, true)).toBe(false);
    });
});

describe('SeasonTabsComponent on a phone held upright', () => {
    const originalMatchMedia = window.matchMedia;

    function render(phone: boolean, count: number, selected = '1') {
        window.matchMedia = fakeDevice(phone);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput('seasonKeys', keys(count));
        fixture.componentRef.setInput('selectedSeason', selected);
        fixture.componentRef.setInput('look', 'text');
        fixture.detectChanges();
        return fixture;
    }

    const tabsOf = (fixture: ReturnType<typeof render>) =>
        Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '[role="tab"]'
            )
        ) as HTMLButtonElement[];
    const trackOf = (fixture: ReturnType<typeof render>) =>
        (fixture.nativeElement as HTMLElement).querySelector(
            '.season-tabs__track'
        ) as HTMLElement;

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        jest.restoreAllMocks();
    });

    it('keeps a pill for each of twelve seasons, without the menu', () => {
        const fixture = render(true, 12);
        expect(tabsOf(fixture)).toHaveLength(12);
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="season-dropdown"]'
            )
        ).toBeNull();
        expect(fixture.componentInstance.useDropdown()).toBe(false);
        fixture.destroy();
    });

    it('still opens the menu past four seasons on the PC', () => {
        const fixture = render(false, 5);
        expect(tabsOf(fixture)).toHaveLength(0);
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="season-dropdown"]'
            )
        ).not.toBeNull();
        fixture.destroy();
    });

    it('draws no sliding line: the chosen pill shows itself', () => {
        const fixture = render(true, 3);
        const root = fixture.nativeElement.querySelector(
            '.season-tabs'
        ) as HTMLElement;
        root.getBoundingClientRect = () => rect(0, 390);
        tabsOf(fixture)[0].getBoundingClientRect = () => rect(16, 96);
        fixture.componentInstance.measureLine();
        fixture.detectChanges();
        expect(fixture.componentInstance.line()).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="season-tabs-line"]'
            )
        ).toBeNull();
        fixture.destroy();
    });

    it('brings a chosen pill past the right edge into the row, inside its padding', () => {
        const fixture = render(true, 8, '7');
        const track = trackOf(fixture);
        track.style.paddingLeft = '16px';
        track.style.paddingRight = '16px';
        track.getBoundingClientRect = () => rect(0, 390);
        tabsOf(fixture)[6].getBoundingClientRect = () => rect(600, 95);
        track.scrollLeft = 0;
        fixture.componentInstance.revealChosenTab();
        // Its right edge (695) to the row's inner edge (390 − 16).
        expect(track.scrollLeft).toBe(321);
        fixture.destroy();
    });

    it('brings a chosen pill past the left edge back into the row', () => {
        const fixture = render(true, 8, '2');
        const track = trackOf(fixture);
        track.style.paddingLeft = '16px';
        track.style.paddingRight = '16px';
        track.getBoundingClientRect = () => rect(0, 390);
        tabsOf(fixture)[1].getBoundingClientRect = () => rect(-40, 95);
        track.scrollLeft = 300;
        fixture.componentInstance.revealChosenTab();
        // Its left edge (−40) to the row's inner edge (16): 56 back.
        expect(track.scrollLeft).toBe(244);
        fixture.destroy();
    });

    it('leaves the row where it is when the chosen pill shows whole', () => {
        const fixture = render(true, 8, '3');
        const track = trackOf(fixture);
        track.style.paddingLeft = '16px';
        track.style.paddingRight = '16px';
        track.getBoundingClientRect = () => rect(0, 390);
        // Exactly on both inner edges: nothing to move.
        tabsOf(fixture)[2].getBoundingClientRect = () => rect(16, 358);
        track.scrollLeft = 120;
        fixture.componentInstance.revealChosenTab();
        expect(track.scrollLeft).toBe(120);
        // Well inside them: nothing either.
        tabsOf(fixture)[2].getBoundingClientRect = () => rect(100, 95);
        fixture.componentInstance.revealChosenTab();
        expect(track.scrollLeft).toBe(120);
        fixture.destroy();
    });

    it('moves nothing, and never throws, for a choice it does not list', () => {
        const fixture = render(true, 3, '9');
        const track = trackOf(fixture);
        track.scrollLeft = 40;
        expect(() => fixture.componentInstance.revealChosenTab()).not.toThrow();
        expect(track.scrollLeft).toBe(40);
        fixture.destroy();
    });

    it('never throws behind the PC’s menu, which has no row', () => {
        const fixture = render(false, 6, '5');
        expect(trackOf(fixture)).toBeNull();
        expect(() => fixture.componentInstance.revealChosenTab()).not.toThrow();
        fixture.destroy();
    });

    it('reveals the chosen pill when the choice changes, on a phone only', () => {
        const phone = render(true, 8, '1');
        const reveal = jest.spyOn(phone.componentInstance, 'revealChosenTab');
        phone.componentRef.setInput('selectedSeason', '6');
        phone.detectChanges();
        expect(reveal).toHaveBeenCalled();
        phone.destroy();
        TestBed.resetTestingModule();

        const pc = render(false, 3, '1');
        const notOnPc = jest.spyOn(pc.componentInstance, 'revealChosenTab');
        pc.componentRef.setInput('selectedSeason', '2');
        pc.detectChanges();
        expect(notOnPc).not.toHaveBeenCalled();
        pc.destroy();
    });
});

describe('SeasonContainerComponent: the seasons’ count on a phone', () => {
    const originalMatchMedia = window.matchMedia;

    const episode = (season: number): XtreamSerieEpisode =>
        ({
            id: String(season * 100 + 1),
            episode_num: 1,
            title: 'Pilot',
            container_extension: 'mp4',
            info: { duration: '45 min' },
            custom_sid: '',
            added: '',
            season,
            direct_source: '',
        }) as XtreamSerieEpisode;

    async function mount(phone: boolean) {
        window.matchMedia = fakeDevice(phone);
        await TestBed.configureTestingModule({
            imports: [
                NoopAnimationsModule,
                SeasonContainerComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(false),
                        hasAuthoritativeDownloadList: signal(false),
                        hasLoadedDownloads: signal(false),
                        downloads: signal<DownloadItem[]>([]),
                        loadDownloads: jest.fn().mockResolvedValue(undefined),
                    },
                },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                SeasonDownloadCoordinator,
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(SeasonContainerComponent);
        const seasons: Record<string, XtreamSerieEpisode[]> = {};
        for (let season = 1; season <= 6; season++) {
            seasons[String(season)] = [episode(season)];
        }
        fixture.componentRef.setInput('seasons', seasons);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.componentRef.setInput('isLoading', false);
        fixture.detectChanges();
        return fixture;
    }

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
    });

    it('lets six seasons’ pills say their size, the header none, the search’s hint short enough for larger letters (3.36)', async () => {
        const fixture = await mount(true);
        const el = fixture.nativeElement as HTMLElement;
        expect(el.querySelectorAll('.season-tabs__pill')).toHaveLength(6);
        expect(
            el.querySelectorAll('[data-testid="season-tab-count"]')
        ).toHaveLength(6);
        expect(fixture.componentInstance.seasonTabsCarryCounts()).toBe(true);
        expect(el.querySelector('.section-header__count')).toBeNull();
        expect(
            el.querySelector<HTMLInputElement>('.episode-search input')
                ?.placeholder
        ).toBe('PORTALS.DETAIL.EPISODE_SEARCH_PHONE');
        fixture.destroy();
    });

    it('keeps the PC’s menu for six seasons, the header counting', async () => {
        const fixture = await mount(false);
        const el = fixture.nativeElement as HTMLElement;
        expect(el.querySelectorAll('.season-tabs__pill')).toHaveLength(0);
        expect(fixture.componentInstance.seasonTabsCarryCounts()).toBe(false);
        expect(el.querySelector('.section-header__count')).not.toBeNull();
        fixture.destroy();
    });
});

// The sheet itself, compiled as `season-container.phone.spec.ts` does.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const css = compile(
    resolve(
        ROOT,
        'libs/ui/components/src/lib/season-container/season-tabs.component.scss'
    ),
    { loadPaths: [resolve(ROOT, 'node_modules')], quietDeps: true }
)
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');
const PHONE_MEDIA =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {';

function split(): { phone: string; outside: string } {
    const start = css.indexOf(PHONE_MEDIA);
    if (start < 0) return { phone: '', outside: css };
    let depth = 1;
    let end = start + PHONE_MEDIA.length;
    for (; end < css.length && depth > 0; end++) {
        if (css[end] === '{') depth++;
        if (css[end] === '}') depth--;
    }
    return {
        phone: css.slice(start + PHONE_MEDIA.length, end - 1),
        outside: css.slice(0, start) + css.slice(end),
    };
}

/** Every declaration of the rules of `sheet` naming exactly `selector`. */
function declarations(sheet: string, selector: string): string {
    return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.trim())
        .join(' ');
}

describe('the seasons’ sheet on a phone held upright', () => {
    const { phone, outside } = split();
    const T = '.season-tabs--text';

    it('runs the pills in one row that scrolls sideways to the screen’s edges, without a bar', () => {
        const track = declarations(phone, `${T} .season-tabs__track`);
        for (const rule of [
            'flex-wrap: nowrap;',
            'gap: 8px;',
            'margin: -7px calc(-1 * var(--detail-gutter, 16px)) -5px;',
            'padding: 7px var(--detail-gutter, 16px);',
            'overflow-x: auto;',
            'scrollbar-width: none;',
        ]) {
            expect(track).toContain(rule);
        }
        expect(
            declarations(phone, `${T} .season-tabs__track::-webkit-scrollbar`)
        ).toContain('display: none;');
    });

    it('draws each pill as the mock-up’s, the chosen one violet, its count in the dimmest grey', () => {
        const pill = declarations(phone, `${T} .season-tabs__pill`);
        for (const rule of [
            'height: 34px;',
            'padding: 0 14px;',
            'gap: 6px;',
            'border: 1px solid #2a2a36;',
            'background: #16161f;',
            'color: #a3a3b3;',
            'font-size: 14px;',
        ]) {
            expect(pill).toContain(rule);
        }
        // A touch leaves `:hover` on: the same pill.
        expect(declarations(phone, `${T} .season-tabs__pill:hover`)).toBe(pill);
        const chosen = declarations(phone, `${T} .season-tabs__pill--active`);
        expect(chosen).toContain('border-color: rgba(124, 92, 255, 0.55);');
        expect(chosen).toContain('background: rgba(124, 92, 255, 0.2);');
        expect(chosen).toContain('color: #f1f1f5;');
        expect(chosen).toContain('font-weight: 650;');
        const count = declarations(phone, `${T} .season-tabs__count`);
        expect(count).toContain('color: #6f6f7d;');
        expect(count).toContain('opacity: 1;');
    });

    it('titles a single season 18 px bold over a 2 px violet line, its count 15 px', () => {
        const only = declarations(phone, `${T} .season-tabs__pill:only-child`);
        for (const rule of [
            'padding: 0 0 6px;',
            'border: 0;',
            'background: none;',
            'font-size: 18px;',
            'font-weight: 700;',
        ]) {
            expect(only).toContain(rule);
        }
        const line = declarations(
            phone,
            `${T} .season-tabs__pill:only-child::after`
        );
        expect(line).toContain('height: 2px;');
        expect(line).toContain('border-radius: 2px;');
        expect(line).toContain('background: #7c5cff;');
        const count = declarations(
            phone,
            `${T} .season-tabs__pill:only-child .season-tabs__count`
        );
        expect(count).toContain('font-size: 15px;');
        expect(count).toContain('font-weight: 600;');
        expect(
            declarations(
                phone,
                `${T} .season-tabs__track:has(> .season-tabs__pill:only-child)`
            )
        ).toContain('margin: 0;');
    });

    it('leaves the PC’s words and line as they were', () => {
        const pill = declarations(outside, `${T} .season-tabs__pill`);
        expect(pill).toContain('padding: 8px 12px;');
        expect(pill).toContain('background: none;');
        expect(pill).toContain('font-size: 14px;');
        expect(declarations(outside, `${T} .season-tabs__track`)).toBe(
            'gap: 6px;'
        );
        expect(declarations(outside, `${T} .season-tabs__line`)).toContain(
            'height: 3px;'
        );
        expect(outside).not.toContain('#16161f');
    });
});
