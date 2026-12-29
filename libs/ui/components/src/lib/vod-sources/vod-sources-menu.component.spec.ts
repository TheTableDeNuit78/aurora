import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
} from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import {
    VodSourceDescriptor,
    VodSourceProbeStatus,
} from '@iptvnator/shared/interfaces';
import { SHEET_PREFETCH_DWELL_MS } from '../sheet-prefetch/sheet-prefetch.directive';
import { VOD_SOURCE_AHEAD } from './vod-source-ahead';
import { VodSourcesMenuComponent } from './vod-sources-menu.component';

class FakeTranslateLoader implements TranslateLoader {
    getTranslation(): Observable<Record<string, unknown>> {
        return of({
            PORTALS: {
                MULTI_SOURCE: {
                    SOURCE: 'Source',
                    SOURCES_FOR: 'Sources for “{{title}}”',
                    MATCH_BY_TITLE: 'by title',
                    AUTO_FAILOVER: 'Auto-switch on error',
                    PLAYING: 'Playing',
                    CURRENT: 'Current',
                    PLAY_HERE: 'Play here',
                    PIN: 'Pin',
                    PINNED: 'Pinned',
                    PIN_SOURCE: 'Make this the main source',
                    UNPIN_SOURCE: 'Unpin this source',
                    CHECK: 'check',
                    CHECK_TOOLTIP: 'Check availability',
                    PROBE_OK: 'available',
                    PROBE_FAIL: 'unavailable',
                    PROBE_CHECKING: 'checking',
                    PROBE_PLACE_TAKEN: 'account in use',
                    PROBE_PLACE_TAKEN_TITLE: 'Not checked: try again later',
                    OPEN_SOURCES: 'Show alternative sources',
                    CHECK_ALL: 'check all',
                    FILTER_PLACEHOLDER: 'Filter by playlist',
                    NO_MATCHES: 'No playlists match that filter',
                    NOT_CONFIRMED: 'Availability not confirmed',
                    COPIES: '{{count}} copies in this playlist',
                    FILTER_ALL: 'All',
                    FILTER_AVAILABLE: 'Available',
                    FILTER_HD: 'HD+',
                    ALL_LANGUAGES: 'All languages',
                    LANGUAGE: 'Language',
                    SAME_AS_ABOVE: 'same as above',
                    SHOWING_OF_TOTAL: '{{visible}} of {{total}}',
                },
            },
        });
    }
}

function createSource(
    overrides: Partial<VodSourceDescriptor> = {}
): VodSourceDescriptor {
    return {
        id: 'playlist-1:xtream:42',
        playlistId: 'playlist-1',
        playlistName: 'SharkTV',
        portalType: 'xtream',
        contentId: 42,
        rawTitle: 'Dune Part Two 2160p',
        matchConfidence: 'exact',
        year: 2024,
        isActive: false,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
        ...overrides,
    };
}

describe('VodSourcesMenuComponent', () => {
    let fixture: ComponentFixture<VodSourcesMenuComponent>;
    const askAhead = jest.fn();
    const ahead: { askAhead: jest.Mock; canCheck?: boolean } = { askAhead };

    beforeEach(async () => {
        askAhead.mockClear();
        delete ahead.canCheck;
        await TestBed.configureTestingModule({
            providers: [{ provide: VOD_SOURCE_AHEAD, useValue: ahead }],
            imports: [
                VodSourcesMenuComponent,
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useClass: FakeTranslateLoader,
                    },
                }),
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setDefaultLang('en');
        translate.use('en');

        fixture = TestBed.createComponent(VodSourcesMenuComponent);
    });

    function render(sources: VodSourceDescriptor[]): void {
        fixture.componentRef.setInput('sources', sources);
        fixture.detectChanges();
    }

    /** Metadata tags only — the actionable check chip is not a value. */
    function tagTexts(): string[] {
        return fixture.debugElement
            .queryAll(By.css('.source-tag:not(.source-tag--action)'))
            .map((tag) => (tag.nativeElement.textContent ?? '').trim());
    }

    function checkChip() {
        return fixture.debugElement.query(By.css('.source-tag--action'));
    }

    it('renders a stated value as a plain tag, without the guess marker', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
            }),
        ]);

        const qualityTag = tagTexts().find((text) => text.includes('1080p'));
        expect(qualityTag).toBeDefined();
        expect(qualityTag).not.toContain('~');
        expect(
            fixture.debugElement.queryAll(By.css('.source-tag--warn')).length
        ).toBe(0);
    });

    it('marks a parsed value as a guess with ~ and the warn tone', () => {
        render([
            createSource({
                quality: { value: '2160p', provenance: 'parsed' },
            }),
        ]);

        const warnTags = fixture.debugElement.queryAll(
            By.css('.source-tag--warn')
        );
        expect(warnTags.length).toBe(1);

        const text = (warnTags[0].nativeElement.textContent ?? '').trim();
        expect(text).toContain('~');
        expect(text).toContain('2160p');
    });

    it('renders no tag for an unknown field and offers the check chip instead', () => {
        render([
            createSource({
                quality: undefined,
                codec: undefined,
                container: { value: 'mkv', provenance: 'api' },
                audio: undefined,
                probe: { status: 'ok', latencyMs: 120 },
            }),
        ]);

        const texts = tagTexts().join(' | ');
        expect(texts).not.toContain('unknown');
        expect(texts).not.toContain('—');
        // Portal type, the one known field, and the probe outcome — nothing else.
        expect(tagTexts().length).toBe(3);
        expect(checkChip()).not.toBeNull();
    });

    it('never renders an unchecked probe as offline and keeps offering the check', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
                codec: { value: 'h264', provenance: 'api' },
                container: { value: 'mkv', provenance: 'api' },
                audio: { value: 'rus', provenance: 'api' },
                probe: { status: 'unknown' },
            }),
        ]);

        expect(
            fixture.debugElement.queryAll(By.css('.source-tag--bad')).length
        ).toBe(0);
        expect(tagTexts().join(' | ')).not.toContain('unavailable');
        expect(checkChip()).not.toBeNull();

        // Not opened, its account in use: the row says why, and asks again.
        render([
            createSource({ probe: { status: 'unknown', placeTaken: true } }),
        ]);
        expect(
            fixture.debugElement.queryAll(By.css('.source-tag--bad')).length
        ).toBe(0);
        expect(tagTexts()).toContain('account in use');
        expect(
            fixture.debugElement
                .query(By.css('.source-tag--warn'))
                .nativeElement.getAttribute('title')
        ).toBe('Not checked: try again later');
        expect(checkChip()).not.toBeNull();
    });

    // A phone's browser cannot ask a server; the PC and the phone app can (4.34).
    it('offers no check at all where none can be made', () => {
        const copies = [
            createSource({ quality: undefined }),
            createSource({ id: 'playlist-1:xtream:43', contentId: 43 }),
            createSource({
                id: 'playlist-2:xtream:7',
                playlistId: 'playlist-2',
                probe: { status: 'unknown' },
            }),
        ];
        const checks = /check|available/i;
        render(copies);
        expect(fixture.nativeElement.textContent).toMatch(checks);

        ahead.canCheck = false;
        fixture = TestBed.createComponent(VodSourcesMenuComponent);
        render(copies);
        fixture.debugElement
            .query(By.css('.sources-menu__variants-toggle'))
            .nativeElement.click();
        fixture.detectChanges();
        expect(
            fixture.debugElement.queryAll(By.css('.filter-chip')).length
        ).toBeGreaterThan(1);
        expect(checkChip()).toBeNull();
        expect(fixture.nativeElement.textContent).not.toMatch(checks);
    });

    it('renders a successful probe with its latency in seconds', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
                codec: { value: 'h264', provenance: 'api' },
                container: { value: 'mkv', provenance: 'api' },
                audio: { value: 'rus', provenance: 'api' },
                probe: { status: 'ok', latencyMs: 400 },
            }),
        ]);

        const okTag = fixture.debugElement.query(By.css('.source-tag--ok'));
        expect(okTag).not.toBeNull();

        const text = (okTag.nativeElement.textContent ?? '').trim();
        expect(text).toContain('available');
        expect(text).toContain('0.4s');
        // Nothing left unknown, so the check chip stands down.
        expect(checkChip()).toBeNull();
    });

    it('orders tags portal type → quality → codec → container → audio → probe', () => {
        render([
            createSource({
                quality: { value: '2160p', provenance: 'api' },
                codec: { value: 'hevc', provenance: 'api' },
                container: { value: 'mp4', provenance: 'api' },
                audio: { value: 'dub', provenance: 'api' },
                probe: { status: 'ok', latencyMs: 400 },
            }),
        ]);

        const texts = tagTexts();
        expect(texts[0]).toContain('Xtream');
        expect(texts[1]).toContain('2160p');
        expect(texts[2]).toContain('hevc');
        expect(texts[3]).toContain('mp4');
        expect(texts[4]).toContain('dub');
        expect(texts[5]).toContain('available');
        expect(texts.length).toBe(6);
    });

    it('flags a fuzzy match with ~ and the year that disambiguates it', () => {
        render([
            createSource({
                matchConfidence: 'fuzzy',
                year: 2024,
                quality: { value: '720p', provenance: 'api' },
            }),
        ]);

        const warnTag = fixture.debugElement.query(By.css('.source-tag--warn'));
        expect(warnTag).not.toBeNull();

        const text = (warnTag.nativeElement.textContent ?? '').trim();
        expect(text).toContain('~');
        expect(text).toContain('by title');
        expect(text).toContain('2024');
    });

    it('emits the toggled state when the footer switch is flipped', () => {
        render([createSource()]);

        const emitted: boolean[] = [];
        fixture.componentInstance.autoFailoverToggled.subscribe(
            (value: boolean) => emitted.push(value)
        );

        const toggle = fixture.debugElement.query(
            By.css('.sources-menu__toggle button[role="switch"]')
        );
        expect(toggle).not.toBeNull();

        toggle.nativeElement.click();
        fixture.detectChanges();

        expect(emitted).toEqual([true]);
    });

    it('badges the active row as Playing only while a player is running', () => {
        // Discovery marks a source active the moment the page opens, and the
        // row keeps that state after the player is closed — so an
        // unconditional "Playing" badge is a claim about nothing.
        render([createSource({ isActive: true })]);

        const badge = () =>
            (
                fixture.debugElement.query(By.css('.source-row__badge'))
                    ?.nativeElement.textContent ?? ''
            ).trim();

        expect(badge()).toBe('Current');

        fixture.componentRef.setInput('playbackLive', true);
        fixture.detectChanges();

        expect(badge()).toBe('Playing');
    });

    it('says in words what each button does, « Pinned » once it is', () => {
        const pinned: string[] = [];
        const played: string[] = [];
        fixture.componentInstance.pinRequested.subscribe((id) =>
            pinned.push(id)
        );
        fixture.componentInstance.playRequested.subscribe((id) =>
            played.push(id)
        );
        const buttons = () =>
            fixture.debugElement
                .queryAll(By.css('.source-row__action'))
                .map(({ nativeElement }) => nativeElement as HTMLButtonElement);
        const words = () =>
            buttons().map((button) => button.textContent?.trim());

        render([createSource()]);
        expect(words()).toEqual(['Pin', 'Play here']);
        expect(buttons()[0].getAttribute('aria-pressed')).toBe('false');
        // What is read is what is said: no hidden name over the words.
        expect(
            buttons().map((button) => button.getAttribute('aria-label'))
        ).toEqual([null, null]);
        buttons()[0].click();
        buttons()[1].click();
        expect(pinned).toEqual(['playlist-1:xtream:42']);
        expect(played).toEqual(['playlist-1:xtream:42']);

        render([createSource({ isPinned: true })]);
        expect(words()).toEqual(['Pinned', 'Play here']);
        expect(buttons()[0].getAttribute('aria-pressed')).toBe('true');
    });

    describe('filter chips', () => {
        function chipByText(text: string) {
            return fixture.debugElement
                .queryAll(By.css('.filter-chip'))
                .find((chip) =>
                    (chip.nativeElement.textContent ?? '').includes(text)
                );
        }

        function rowNames(): string[] {
            return fixture.debugElement
                .queryAll(By.css('.source-row__name'))
                .map((el) => (el.nativeElement.textContent ?? '').trim());
        }

        it('HD+ keeps only groups with a copy at 1080p or better', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'HD Portal',
                    quality: { value: '1080p', provenance: 'api' },
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'SD Portal',
                    quality: { value: '720p', provenance: 'api' },
                }),
            ]);

            chipByText('HD+')?.nativeElement.click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['HD Portal']);
            expect(fixture.nativeElement.textContent).toContain('1 of 2');
        });

        it('activating Available with no verdicts anywhere runs check-all', () => {
            const checked: string[] = [];
            fixture.componentInstance.checkRequested.subscribe((id: string) =>
                checked.push(id)
            );
            render([
                createSource({ id: 'a:xtream:1', playlistId: 'a' }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    probe: { status: 'unknown' },
                }),
            ]);

            chipByText('Available')?.nativeElement.click();
            fixture.detectChanges();

            expect(checked).toEqual(['a:xtream:1', 'b:xtream:2']);
        });

        it('does not re-run check-all once any verdict exists', () => {
            const checked: string[] = [];
            fixture.componentInstance.checkRequested.subscribe((id: string) =>
                checked.push(id)
            );
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    probe: { status: 'ok', latencyMs: 90 },
                }),
                createSource({ id: 'b:xtream:2', playlistId: 'b' }),
            ]);

            chipByText('Available')?.nativeElement.click();
            fixture.detectChanges();

            expect(checked).toEqual([]);
            // Only the verified source survives the filter.
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(1);
        });

        it('keeps the copies under Available when the server cuts every check, says so, and asks nothing more', () => {
            const checked: string[] = [];
            fixture.componentInstance.checkRequested.subscribe((id: string) =>
                checked.push(id)
            );
            const show = (
                first: VodSourceProbeStatus,
                second: VodSourceProbeStatus
            ) => {
                render([
                    createSource({
                        id: 'a:xtream:1',
                        playlistId: 'a',
                        playlistName: 'First Portal',
                        probe: { status: first },
                    }),
                    createSource({
                        id: 'b:xtream:2',
                        playlistId: 'b',
                        playlistName: 'Second Portal',
                        probe: { status: second },
                    }),
                ]);
                const text = (css: string) =>
                    fixture.nativeElement
                        .querySelector(css)
                        ?.textContent.trim() ?? null;
                return {
                    rows: rowNames(),
                    note: text('.sources-menu__unconfirmed'),
                    empty: text('.sources-menu__empty'),
                };
            };
            const both = ['First Portal', 'Second Portal'];

            show('idle', 'idle');
            chipByText('Available')?.nativeElement.click();

            // While the server is asked, then once it has cut both checks.
            expect(show('probing', 'probing')).toEqual({
                rows: both,
                note: null,
                empty: null,
            });
            expect(show('unknown', 'unknown')).toEqual({
                rows: both,
                note: 'Availability not confirmed',
                empty: null,
            });
            // One yes, and only what is verified stays.
            expect(show('unknown', 'ok')).toEqual({
                rows: ['Second Portal'],
                note: null,
                empty: null,
            });
            expect(show('fail', 'fail')).toEqual({
                rows: [],
                note: null,
                empty: 'No playlists match that filter',
            });
            expect(checked).toEqual(['a:xtream:1', 'b:xtream:2']);
        });

        function languageTrigger(): HTMLButtonElement {
            return fixture.debugElement.query(By.css('.sources-menu__lang'))
                .nativeElement;
        }

        /** Opens the language menu; its rows render in the overlay. */
        function openLanguageMenu(): HTMLButtonElement[] {
            languageTrigger().click();
            fixture.detectChanges();
            return Array.from(
                document.querySelectorAll<HTMLButtonElement>(
                    '.sources-language-menu [role="menuitemradio"]'
                )
            );
        }

        const rowText = (row: HTMLElement) =>
            (row.textContent ?? '').replace('check', '').trim();

        it('offers the parsed title prefixes in a radio menu and filters by the chosen one', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'English Portal',
                    rawTitle: 'EN| Dune (2021)',
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'Russian Portal',
                    rawTitle: 'RU| Дюна (2021)',
                }),
            ]);

            // No native select: a chip trigger named with what it picks.
            expect(fixture.nativeElement.querySelector('select')).toBeNull();
            const trigger = languageTrigger();
            expect(trigger.getAttribute('aria-label')).toBe(
                'Language: All languages'
            );
            expect(trigger.classList).not.toContain('filter-chip--on');

            let rows = openLanguageMenu();
            expect(rows.map(rowText)).toEqual(['All languages', 'EN', 'RU']);
            expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(
                ['true', 'false', 'false']
            );

            rows[2].click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['Russian Portal']);
            expect(trigger.getAttribute('aria-label')).toBe('Language: RU');
            expect(trigger.textContent).toContain('RU');
            expect(trigger.classList).toContain('filter-chip--on');

            rows = openLanguageMenu();
            expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(
                ['false', 'false', 'true']
            );
            rows[0].click();
            fixture.detectChanges();
            expect(rowNames()).toEqual(['English Portal', 'Russian Portal']);
        });

        it('offers a category-derived language when the title has no prefix', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'German Portal',
                    rawTitle: 'Der Film (2021)',
                    categoryLanguage: 'DE',
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'Bare Portal',
                    rawTitle: 'Der Film',
                }),
            ]);

            const rows = openLanguageMenu();
            expect(rows.map(rowText)).toEqual(['All languages', 'DE']);

            rows[1].click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['German Portal']);
        });

        it('the All chip resets every filter and restores the full list', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    quality: { value: '1080p', provenance: 'api' },
                }),
                createSource({ id: 'b:xtream:2', playlistId: 'b' }),
            ]);

            chipByText('HD+')?.nativeElement.click();
            fixture.detectChanges();
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(1);

            chipByText('All')?.nativeElement.click();
            fixture.detectChanges();
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(2);
            expect(fixture.nativeElement.textContent).not.toContain('of 2');
        });
    });

    describe('copies expansion', () => {
        function expandFirstGroup(): void {
            fixture.debugElement
                .query(By.css('.sources-menu__variants-toggle'))
                .nativeElement.click();
            fixture.detectChanges();
        }

        const primaryCopy = createSource({
            id: 'a:xtream:1',
            playlistId: 'a',
            playlistName: 'Shark Portal',
            rawTitle: 'EN| Night of the Living Dead (1968)',
            quality: { value: '720p', provenance: 'api' },
            container: { value: 'mp4', provenance: 'api' },
            isActive: true,
        });
        const hdCopy = createSource({
            id: 'a:xtream:2',
            playlistId: 'a',
            playlistName: 'Shark Portal',
            rawTitle: 'RU| Ночь живых мертвецов (1968)',
            quality: { value: '1080p', provenance: 'api' },
            container: { value: 'mp4', provenance: 'api' },
        });

        it('lists every copy with a language chip and the raw stream title', () => {
            render([primaryCopy, hdCopy]);
            expandFirstGroup();

            const copies = fixture.debugElement.queryAll(
                By.css('app-vod-source-copy-row')
            );
            expect(copies.length).toBe(2);

            const langs = fixture.debugElement
                .queryAll(By.css('.copy-row__lang'))
                .map((el) => el.nativeElement.textContent.trim());
            expect(langs).toEqual(['EN', 'RU']);

            const titles = fixture.debugElement
                .queryAll(By.css('.copy-row__title'))
                .map((el) => el.nativeElement.textContent.trim());
            expect(titles).toEqual([
                'EN| Night of the Living Dead (1968)',
                'RU| Ночь живых мертвецов (1968)',
            ]);
            // The playlist names itself once, on the parent row.
            const nameCount = fixture.debugElement.queryAll(
                By.css('.source-row__name')
            ).length;
            expect(nameCount).toBe(1);
        });

        it('shows only tags that differ from the parent copy', () => {
            render([primaryCopy, hdCopy]);
            expandFirstGroup();

            const copyTags = fixture.debugElement
                .queryAll(By.css('app-vod-source-copy-row .source-tag'))
                .map((el) => (el.nativeElement.textContent ?? '').trim());
            // The HD copy differs in quality only; the shared container and
            // the identical primary copy contribute no tags at all.
            expect(copyTags).toEqual(['1080p']);
        });

        it('marks the parent-identical copy with "same as above" instead of tags', () => {
            render([primaryCopy, hdCopy]);
            expandFirstGroup();

            const sameNotes = fixture.debugElement.queryAll(
                By.css('.copy-row__same')
            );
            expect(sameNotes.length).toBe(1);
            expect(sameNotes[0].nativeElement.textContent).toContain(
                'same as above'
            );
        });

        it('asks the copy whose « Play here » is reached before the click, nothing when the menu opens (5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4)', () => {
            jest.useFakeTimers();
            try {
                render([primaryCopy, hdCopy]);
                expandFirstGroup();
                jest.advanceTimersByTime(1_000);
                expect(askAhead).not.toHaveBeenCalled();

                const button = (css: string, index: number): HTMLElement =>
                    fixture.debugElement.queryAll(By.css(css))[index]
                        .nativeElement;
                const parent = button('.source-row__action--play', 0);
                parent.dispatchEvent(new Event('pointerenter'));
                jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
                expect(askAhead.mock.calls).toEqual([['a:xtream:1']]);
                parent.dispatchEvent(new Event('pointerleave'));

                button('.copy-row__action--play', 1).dispatchEvent(
                    Object.assign(new Event('pointerdown'), {
                        button: 0,
                        isPrimary: true,
                    })
                );
                expect(askAhead.mock.calls).toEqual([
                    ['a:xtream:1'],
                    ['a:xtream:2'],
                ]);
            } finally {
                jest.useRealTimers();
            }
        });

        it('plays the exact copy that was clicked', () => {
            const played: string[] = [];
            fixture.componentInstance.playRequested.subscribe((id: string) =>
                played.push(id)
            );
            render([primaryCopy, hdCopy]);
            expandFirstGroup();

            fixture.debugElement
                .queryAll(By.css('.copy-row__action--play'))[1]
                .nativeElement.click();

            expect(played).toEqual(['a:xtream:2']);
        });
    });

    // Never how the copies were matched (Hugo, 28 Dec 2026, #3068).
    it('shows only the title in the header, and the resume label when given', () => {
        fixture.componentRef.setInput('sources', [createSource()]);
        fixture.detectChanges();

        const header: HTMLElement = fixture.debugElement.query(
            By.css('.sources-menu__header')
        ).nativeElement;
        expect(header.textContent?.trim()).toBe('Source');

        fixture.componentRef.setInput(
            'resumeLabel',
            'timecode will be kept · 0:42:18'
        );
        fixture.detectChanges();

        expect(
            header.querySelector('.sources-menu__hint')?.textContent?.trim()
        ).toBe('timecode will be kept · 0:42:18');
    });
});
