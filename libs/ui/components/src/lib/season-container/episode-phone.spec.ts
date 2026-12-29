import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    SeasonDownloadCoordinator,
    type SeasonEpisodeDownloadAdapter,
} from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService, type DownloadItem } from '@iptvnator/services';
import {
    PcDownloadsService,
    PcFilmsService,
} from '@iptvnator/services/pc-films';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { EpisodeItemComponent } from './episode-item.component';
import { openingEpisodeViewMode } from './episode-view-mode';
import { PHONE_UPRIGHT_MEDIA } from './phone-upright';
import { SeasonContainerComponent } from './season-container.component';
import { SeasonDownloadPresenter } from './season-download-presenter';

// A series' episodes on a phone held upright, as its mock-up (Hugo, 7 Dec
// 2026 at 19:53, #2170: « fait les autres ecrans de telephone »; 21:07, C393
// b and C394 b): the list only, whatever the device kept; each row with
// « ⋯ » only, « Marquer comme vu » in that menu; the PC keeps its toggle,
// its grid and its ✓.

const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/components/src/lib/season-container');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** A sheet as Sass compiles it, comments and charset out, one space each. */
const compiled = (name: string): string =>
    compile(resolve(DIR, name), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/@charset "UTF-8";/, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .trim();

const PHONE_MEDIA =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {';

/**
 * What lies outside the phone's blocks, by balanced braces: Sass also hoists
 * a mixin's reduced-motion rule into a block of its own, the phone's query
 * « and (prefers-reduced-motion: reduce) ».
 */
function outsidePhone(css: string): string {
    const query = PHONE_MEDIA.slice(0, -2);
    let rest = css;
    for (let start = rest.indexOf(query); start >= 0;) {
        let depth = 1;
        let end = rest.indexOf('{', start) + 1;
        for (; end < rest.length && depth > 0; end++) {
            if (rest[end] === '{') depth++;
            if (rest[end] === '}') depth--;
        }
        rest = rest.slice(0, start) + rest.slice(end);
        start = rest.indexOf(query);
    }
    return rest.replace(/\s+/g, ' ').trim();
}

const episode = (id: string, num: number): XtreamSerieEpisode =>
    ({
        id,
        episode_num: num,
        title: `Episode ${num}`,
        container_extension: 'mp4',
        info: {
            plot: 'A plot',
            duration_secs: 1800,
            movie_image: `https://example.com/${id}.jpg`,
        },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
    }) as XtreamSerieEpisode;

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

describe('the phone query', () => {
    it('is the shell’s TOUCH_PHONE_MEDIA, word for word', () => {
        const shell = readFileSync(
            resolve(ROOT, 'libs/workspace/shell/util/src/lib/touch-phone.ts'),
            'utf8'
        );
        const match = /TOUCH_PHONE_MEDIA =\s*'([^']+)'/.exec(shell);
        expect(match?.[1]).toBe(PHONE_UPRIGHT_MEDIA);
    });
});

describe('a series’ episodes on a phone held upright', () => {
    const originalMatchMedia = window.matchMedia;

    let fixture: ComponentFixture<SeasonContainerComponent>;

    async function mount(
        phone: boolean,
        toPc: SeasonEpisodeDownloadAdapter | null = null
    ) {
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
        if (toPc)
            jest.spyOn(
                TestBed.inject(PcDownloadsService),
                'available'
            ).mockReturnValue(true);
        fixture = TestBed.createComponent(SeasonContainerComponent);
        fixture.componentRef.setInput('downloadAdapter', toPc);
        fixture.componentRef.setInput('seasons', {
            '1': [episode('101', 1), episode('102', 2)],
        });
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.componentRef.setInput('isLoading', false);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    beforeEach(() => {
        // This device once chose the grid.
        localStorage.setItem('iptvnator_episode_view_mode', 'grid');
    });

    afterEach(() => {
        localStorage.removeItem('iptvnator_episode_view_mode');
        window.matchMedia = originalMatchMedia;
    });

    it('lists the episodes, without the grid/list toggle, whatever the device kept', async () => {
        const el = await mount(true);

        expect(el.querySelector('.view-toggle')).toBeNull();
        expect(el.querySelector('.episodes-grid')).toBeNull();
        expect(
            el.querySelectorAll('.episodes-list .episode-list-item')
        ).toHaveLength(2);
    });

    it('gives each row « ⋯ » only: no ✓ on the row', async () => {
        const el = await mount(true);

        expect(
            el.querySelector('[data-testid="episode-watched-toggle"]')
        ).toBeNull();
        expect(
            el.querySelectorAll('[data-testid="episode-more-button"]')
        ).toHaveLength(2);
    });

    // Idea 143: « Télécharger » on its PC, in « ⋯ »; how far, on the row.
    it('has the PC download an episode from « ⋯ », pause it and go on, and writes on its row how far it is', async () => {
        const order = {
            playlistId: 'playlist-1',
            xtreamId: 101,
            contentType: 'episode' as const,
            title: 'Episode 1',
            url: 'http://synthetic.invalid/series/u/p/101.mp4',
            seriesXtreamId: 20,
        };
        const el = await mount(true, {
            createCandidate: ({ id, episode_num }) => ({
                identity: {
                    playlistId: 'playlist-1',
                    contentType: 'episode',
                    xtreamId: Number(id),
                    seriesXtreamId: 20,
                    seasonNumber: 1,
                    episodeNumber: episode_num,
                    // The second is a Stalker portal's: its server has none.
                    ...(id === '102'
                        ? { episodeIdentityScope: 'stalker-lazy-vod' }
                        : {}),
                },
                prepare: () => Promise.resolve(order),
            }),
        });
        const pc = TestBed.inject(PcDownloadsService);
        const start = jest
            .spyOn(pc, 'start')
            // A PC answers after a while: until then its line is greyed.
            .mockImplementationOnce(
                () =>
                    new Promise((answer) =>
                        setTimeout(() => answer({ success: false }), 20)
                    )
            )
            .mockResolvedValue({
                success: false,
                reason: 'already-in-progress',
            });
        const pause = jest.spyOn(pc, 'pause').mockResolvedValue(null);
        const resume = jest
            .spyOn(pc, 'resume')
            .mockResolvedValueOnce({ success: true })
            .mockResolvedValue({ success: false });
        const comes = (status: 'downloading' | 'paused' | 'failed') =>
            pc['list'].set([
                {
                    id: 18,
                    playlistId: 'playlist-1',
                    contentType: 'episode',
                    xtreamId: 101,
                    status,
                    percent: 43,
                },
            ]);
        /** The menu closes and the PC answers on a later turn of the page. */
        const until = async (done: () => boolean) => {
            fixture.detectChanges();
            for (let turn = 0; turn < 200 && !done(); turn++) {
                await new Promise((next) => setTimeout(next));
                fixture.detectChanges();
            }
            expect(done()).toBe(true);
        };
        const menu = () => document.querySelector('.mat-mdc-menu-panel');
        const line = () =>
            document.querySelector<HTMLButtonElement>(
                '[data-testid="episode-menu-to-pc"]'
            );
        /** What the episode's « ⋯ » offers for the PC, pressed. */
        const press = async (row = 0) => {
            fixture.detectChanges();
            el.querySelectorAll<HTMLButtonElement>(
                '[data-testid="episode-more-button"]'
            )[row].click();
            await until(() => !!menu() && !line()?.disabled);
            const said = line()?.textContent?.trim();
            const backdrops = document.querySelectorAll<HTMLElement>(
                '.cdk-overlay-backdrop'
            );
            (line() ?? backdrops[backdrops.length - 1]).click();
            await until(() => !menu());
            return said;
        };
        const written = () => {
            fixture.detectChanges();
            return [
                ...el.querySelectorAll('[data-testid="episode-on-pc"]'),
            ].map((mark) => mark.textContent?.trim());
        };

        expect(written()).toEqual([]);
        expect(await press()).toBe('DOWNLOADS.TO_PC');
        // Already in the PC's queue: its row says it, it is no failure.
        expect(await press()).toBe('DOWNLOADS.TO_PC');
        expect(start.mock.calls).toEqual([[order], [order]]);
        comes('downloading');
        expect(written()).toEqual(['DOWNLOADS.PC_DOWNLOADING']);
        expect(await press()).toBe('DOWNLOADS.PAUSE');
        expect(pause.mock.calls).toEqual([[18]]);
        comes('paused');
        expect(written()).toEqual(['DOWNLOADS.PC_PAUSED']);
        // Never « Resume », which would read as the episode's own.
        expect(await press()).toBe('DOWNLOADS.TO_PC');
        comes('failed');
        expect(await press()).toBe('DOWNLOADS.RETRY');
        expect(resume.mock.calls).toEqual([[18], [18]]);
        expect(
            (TestBed.inject(MatSnackBar).open as jest.Mock).mock.calls.map(
                ([text]) => text
            )
        ).toEqual([
            'DOWNLOADS.EPISODE_DOWNLOAD_FAILED',
            'DOWNLOADS.PC_SILENT',
            'DOWNLOADS.ACTION_FAILED',
        ]);

        // On the PC: the row says it, nothing is left to ask.
        pc['list'].set([]);
        TestBed.inject(PcFilmsService)['list'].set([
            {
                id: 18,
                playlistId: 'playlist-1',
                contentType: 'episode',
                xtreamId: 101,
                categoryId: 1,
                title: 'Episode 1',
            },
        ]);
        expect(written()).toEqual(['DOWNLOADS.ON_PC']);
        expect(await press()).toBeUndefined();
        expect(await press(1)).toBeUndefined();
    });

    it('keeps the PC’s toggle, its saved grid and its ✓', async () => {
        const el = await mount(false);

        expect(el.querySelector('.view-toggle')).not.toBeNull();
        expect(el.querySelector('.episodes-grid')).not.toBeNull();
        expect(
            el.querySelectorAll('[data-testid="episode-watched-toggle"]')
        ).toHaveLength(2);
    });
});

describe('« Marquer comme vu » in an episode’s « ⋯ »', () => {
    async function mount(phone: boolean, watched = false) {
        await TestBed.configureTestingModule({
            imports: [
                EpisodeItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: SeasonDownloadPresenter,
                    useValue: {
                        presentationVisible: () => false,
                        rowFor: () => null,
                        pc: { of: () => null },
                    },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(EpisodeItemComponent);
        fixture.componentRef.setInput('episode', episode('101', 1));
        fixture.componentRef.setInput('phone', phone);
        if (watched) {
            fixture.componentRef.setInput('position', {
                contentXtreamId: 101,
                contentType: 'episode',
                positionSeconds: 1800,
                durationSeconds: 1800,
            });
        }
        fixture.detectChanges();
        const toggled = jest.fn();
        fixture.componentInstance.watchedToggled.subscribe(toggled);
        const more = fixture.nativeElement.querySelector(
            '[data-testid="episode-more-button"]'
        ) as HTMLButtonElement;
        more.click();
        fixture.detectChanges();
        await fixture.whenStable();
        return { fixture, toggled };
    }

    const menuItem = () =>
        document.querySelector(
            '[data-testid="episode-menu-watched"]'
        ) as HTMLButtonElement | null;

    afterEach(() => {
        document
            .querySelectorAll('.cdk-overlay-container')
            .forEach((overlay) => (overlay.innerHTML = ''));
    });

    it('on a phone, marks the episode watched from the menu, without playing', async () => {
        const { fixture, toggled } = await mount(true);
        const played = jest.fn();
        fixture.componentInstance.played.subscribe(played);

        expect(menuItem()?.textContent).toContain('XTREAM.MARK_WATCHED');
        const more = fixture.nativeElement.querySelector(
            '[data-testid="episode-more-button"]'
        ) as HTMLButtonElement;
        expect(more.getAttribute('aria-expanded')).toBe('true');
        menuItem()?.click();
        fixture.detectChanges();

        // Chosen, the menu closes.
        expect(more.getAttribute('aria-expanded')).not.toBe('true');
        expect(toggled).toHaveBeenCalledTimes(1);
        expect(played).not.toHaveBeenCalled();
    });

    it('on a phone, says « non vu » for a watched episode', async () => {
        await mount(true, true);

        expect(menuItem()?.textContent).toContain('XTREAM.MARK_UNWATCHED');
    });

    it('on the PC, the menu has no such line: the ✓ stays on the row', async () => {
        const { fixture } = await mount(false);

        expect(menuItem()).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="episode-watched-toggle"]'
            )
        ).not.toBeNull();
    });
});

describe('the phone’s sheet of an episode’s row', () => {
    const phoneCss = compiled('episode-item.phone.scss');
    const pcCss = compiled('episode-item.component.scss');

    it('loads after the PC’s sheet', () => {
        const source = readFileSync(
            resolve(DIR, 'episode-item.component.ts'),
            'utf8'
        );
        expect(source).toContain(
            "styleUrls: ['./episode-item.component.scss', './episode-item.phone.scss']"
        );
    });

    it('lays a row out as the mock-up, inside the phone’s query only', () => {
        expect(phoneCss).toContain(PHONE_MEDIA);
        expect(outsidePhone(phoneCss)).toBe('');
        expect(phoneCss).toContain(
            'grid-template-areas: "thumb title title actions" "thumb date time actions" "desc desc desc desc"'
        );
        expect(phoneCss).toContain('display: contents;');
        expect(phoneCss).toContain('width: 128px; height: 72px;');
        expect(phoneCss).toContain('-webkit-line-clamp: 2;');
        expect(phoneCss).toMatch(/content: "·";/);
    });

    // 3R-TEL-FICHE-SERIE-F5: the mock-up's `.episode-titre` 650, its
    // `.episode-boutons` 4 px apart without a surface, the plot 8 px under.
    it('weighs the title 650, draws « ⋯ » as a line without a surface, the plot 8 px under', () => {
        expect(phoneCss).toMatch(
            /\.episode-item__title \{ grid-area: title; align-self: end; color: #f1f1f5; font-size: 15px; font-weight: 650;/
        );
        expect(phoneCss).toMatch(
            /\.episode-item__actions \{ grid-area: actions; gap: 4px;/
        );
        expect(phoneCss).toMatch(
            /\.episode-item__action \{ position: relative; width: 40px; height: 40px; padding: 0; border: 1px solid #2a2a36; border-radius: 50%; background: none;/
        );
        // 48 px under the finger, its 38 px inside the frame included.
        expect(phoneCss).toMatch(
            /\.episode-item__action::after \{ content: ""; position: absolute; inset: -5px;/
        );
        expect(phoneCss).toMatch(
            /\.episode-item__description \{ display: -webkit-box; grid-area: desc; margin-top: 8px;/
        );
    });

    it('leaves bare rows and the PC’s sheet as they were', () => {
        expect(phoneCss).not.toMatch(/:host\(\.episode-list-item\) \{/);
        expect(phoneCss).toContain(
            ':host(.episode-list-item:not(.episode-item--bare)) {'
        );
        expect(pcCss).not.toContain('pointer: coarse) and (max-width: 699px)');
        expect(pcCss).toContain(
            'grid-template-columns: 148px minmax(0, 1fr) 96px 58px auto;'
        );
    });
});

describe('the episodes’ placeholders on a phone held upright', () => {
    const originalMatchMedia = window.matchMedia;

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        localStorage.clear();
    });

    it('open as a list on a phone, even with the grid kept', () => {
        localStorage.setItem('iptvnator_episode_view_mode', 'grid');
        window.matchMedia = fakeDevice(true);
        expect(openingEpisodeViewMode()).toBe('list');
    });

    it('open as the kept grid on the PC', () => {
        localStorage.setItem('iptvnator_episode_view_mode', 'grid');
        window.matchMedia = fakeDevice(false);
        expect(openingEpisodeViewMode()).toBe('grid');
    });

    it('take the phone’s row form inside its query, the PC’s as before', () => {
        const css = compiled('episode-skeleton.component.scss');
        expect(css).toContain(PHONE_MEDIA);
        expect(css).toContain(
            'grid-template-areas: "thumb main actions" "desc desc desc";'
        );
        expect(css).toContain('width: 128px; height: 72px;');
        const pc = outsidePhone(css);
        expect(pc).not.toContain('thumb main actions');
        expect(pc).toContain('grid-template-columns: 148px minmax(0, 1fr);');
        expect(pc).toContain('grid-template-columns: 96px minmax(0, 1fr);');
    });
});
