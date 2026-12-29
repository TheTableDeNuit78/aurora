import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    AccountCategoryNamesService,
    AccountTitleCountriesService,
    CATALOG_LIST_SEARCH,
} from '@iptvnator/portal/shared/util';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { SearchBeforeTypingComponent } from './search-before-typing.component';
import { TonightOnFavoritesService } from './tonight-on-favorites.service';

// « Avant même de taper » on a phone held upright (3R-TEL-RECHERCHE-F5;
// Hugo, 8 Dec 2026 at 02:59: « Le 3, fais le A. Je veux toujours pas de guide
// sur le téléphone. »), as the account's search mock-up draws it
// (`recherche.html:98-178`): the last searches on one line, the cards one
// under the other, the doors one a line — and the channels' door names the
// live alone, its link the account's Direct. Only inside the shell's phone
// query, in a sheet of its own read after the PC's. The PC keeps « Chaînes
// et guide ».
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'apps/web/src/app/search-before-typing');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the selectors of every rule out of them. */
function phoneRules(css: string): {
    telephone: string;
    horsTelephone: string[];
} {
    let telephone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        telephone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    outside += css.slice(from);
    const horsTelephone = (outside.match(/[^{}]+\{/g) ?? [])
        .map((rule) => rule.replace('{', '').trim())
        .filter((rule) => rule.length > 0);
    return { telephone, horsTelephone };
}

/** One rule's declarations in the phone's CSS, by its exact selector. */
function declarations(css: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(
        css
    );
    return found ? found[1] : '';
}

describe('the phone sheet of « Avant même de taper »', () => {
    const regles = phoneRules(
        compile(resolve(DIR, 'search-before-typing-phone.scss'), {
            loadPaths: [ROOT],
            quietDeps: true,
        }).css
    );

    it('keeps every rule inside the phone query, and is read after the PC sheet', () => {
        expect(regles.telephone).toContain(':host .portes');
        expect(regles.horsTelephone).toEqual([]);
        const source = readFileSync(
            resolve(DIR, 'search-before-typing.component.ts'),
            'utf8'
        );
        expect(
            source.indexOf("'./search-before-typing-phone.scss'")
        ).toBeGreaterThan(
            source.indexOf("'./search-before-typing.component.scss'")
        );
    });

    it('lays the last searches on one line that slides sideways without a bar, the cards and the doors one under the other', () => {
        const recent = declarations(
            regles.telephone,
            ':host .bloc--recentes .recentes'
        );
        expect(recent).toContain('flex-wrap: nowrap');
        expect(recent).toContain('overflow-x: auto');
        expect(recent).toContain('scrollbar-width: none');
        expect(declarations(regles.telephone, ':host .colonnes')).toContain(
            'flex-direction: column'
        );
        // Not the PC's 588 px basis, which a column would read as a height.
        expect(
            declarations(regles.telephone, ':host .colonnes .colonne')
        ).toContain('flex: none');
        expect(declarations(regles.telephone, ':host .portes')).toContain(
            'grid-template-columns: minmax(0, 1fr)'
        );
    });
});

describe('SearchBeforeTypingComponent on a phone held upright', () => {
    const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    let phone = true;
    let fixture: ComponentFixture<SearchBeforeTypingComponent>;

    function render(): HTMLElement {
        TestBed.configureTestingModule({
            imports: [
                SearchBeforeTypingComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
            providers: [
                provideRouter([]),
                {
                    provide: DashboardDataService,
                    useValue: {
                        playlists: signal([
                            {
                                _id: 'acc-1',
                                serverUrl: 'http://x',
                                importDate: 1,
                            },
                        ]),
                        continueWatchingItems: signal([]),
                        globalRecentVodItems: signal([]),
                        globalFavoriteLiveItems: signal([]),
                        getGlobalFavoriteLink: () => ['/workspace'],
                        getGlobalFavoriteNavigationState: () => undefined,
                        reloadGlobalFavorites: jest
                            .fn()
                            .mockResolvedValue(undefined),
                        getPlaybackPositionForItem: () => null,
                        getRecentItemLink: () => ['/workspace'],
                        getRecentItemDetailNavigationState: () => undefined,
                        reloadGlobalRecentItems: jest
                            .fn()
                            .mockResolvedValue(undefined),
                        reloadPlaybackPositions: jest
                            .fn()
                            .mockResolvedValue(undefined),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: signal({ _id: 'acc-1' }),
                        activeProvider: signal('xtreams'),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads: signal([]) },
                },
                // A phone's browser: no downloads, so no « Sur le disque ».
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDownloads: false },
                },
                {
                    provide: TonightOnFavoritesService,
                    useValue: {
                        known: () => [],
                        load: jest.fn().mockResolvedValue([]),
                        offsetMinutes: () => 0,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(false) },
                },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useValue: { query: signal(''), input: jest.fn() },
                },
                {
                    provide: AccountTitleCountriesService,
                    useValue: { apart: () => null },
                },
                {
                    provide: AccountCategoryNamesService,
                    useValue: { names: () => null },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: {
                SEARCH_VIEW: {
                    BEFORE_TYPING: {
                        DOOR_LIVE: 'Chaînes et guide',
                        DOOR_LIVE_HINT: 'le direct et ce soir',
                        DOOR_LIVE_PHONE: 'Chaînes — le direct',
                        DOOR_PROVIDER: 'chez ton fournisseur',
                    },
                },
            },
        });
        translate.use('fr');
        fixture = TestBed.createComponent(SearchBeforeTypingComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function liveDoor(host: HTMLElement) {
        const door = host.querySelector<HTMLAnchorElement>(
            '[data-test-id="search-door-live"]'
        );
        return {
            title: door?.querySelector('.famille__titre')?.textContent?.trim(),
            meta: door?.querySelector('.meta')?.textContent?.trim(),
            href: door?.getAttribute('href'),
        };
    }

    beforeEach(() => {
        phone = true;
        // Answers the phone's question only.
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: phone && query === TOUCH_PHONE_MEDIA,
                media: query,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
    });

    afterEach(() => {
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
    });

    it('names the channels’ door « Chaînes — le direct », its line without « ce soir », and opens the account’s Direct', () => {
        const host = render();
        expect(liveDoor(host)).toEqual({
            title: 'Chaînes — le direct',
            meta: 'chez ton fournisseur',
            href: '/workspace/xtreams/acc-1/live',
        });
        expect(
            host.querySelector('[data-test-id="search-door-disk"]')
        ).toBeNull();
    });

    it('keeps « Chaînes et guide » and its link on the PC', () => {
        phone = false;
        const host = render();
        expect(liveDoor(host)).toEqual({
            title: 'Chaînes et guide',
            meta: 'le direct et ce soir',
            href: '/workspace/xtreams/acc-1/live',
        });
    });
});
