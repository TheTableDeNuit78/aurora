import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import {
    RuntimeCapabilitiesService,
    ServerStorageStatusService,
} from '@iptvnator/services';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';

/*
 * Defect #22 (window 4, 21 Nov 2026 at 00:08): the summary field's hint said
 * « Chercher un réglage : thème, taille, langue… », but C99 A (Hugo, 20 Nov
 * 2026 at 20:49) took the theme out of Settings — searching « thème » found
 * nothing. Each word the hint suggests must find a setting, in French and in
 * English, on the web and in the desktop app.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web (french-tu.spec.ts does the same).
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

/** The language file's keys, flattened (`SETTINGS.TITLE`). */
function translations(language: string): Record<string, string> {
    const flat: Record<string, string> = {};
    const walk = (node: unknown, prefix: string) => {
        if (typeof node === 'string') {
            flat[prefix] = node;
            return;
        }
        for (const [key, value] of Object.entries(
            node as Record<string, unknown>
        )) {
            walk(value, prefix ? `${prefix}.${key}` : key);
        }
    };
    walk(
        JSON.parse(readFileSync(join(directory, `${language}.json`), 'utf8')),
        ''
    );
    return flat;
}

/** « Chercher un réglage : a, b, c… » → ['a', 'b', 'c']. */
function suggestedWords(hint: string): string[] {
    return hint
        .slice(hint.indexOf(':') + 1)
        .replace(/…|\.\.\./g, '')
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean);
}

function searchService(
    text: Record<string, string>,
    isElectron: boolean
): SettingsSearchService {
    TestBed.configureTestingModule({
        providers: [
            {
                provide: ServerStorageStatusService,
                useValue: {
                    isActive: signal(false).asReadonly(),
                } satisfies Pick<ServerStorageStatusService, 'isActive'>,
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    isElectron,
                    supportsEpgImport: isElectron,
                    supportsEpgDataManagement: isElectron,
                    supportsEpg: isElectron,
                    supportsProviderEpg: isElectron,
                    supportsRemoteControl: isElectron,
                    supportsStartupWindowMode: isElectron,
                    supportsPortalConnectivityGuard: isElectron,
                    supportsManagedExternalPlayers: isElectron,
                    supportsExternalPlayerPathSettings: isElectron,
                } satisfies Pick<
                    RuntimeCapabilitiesService,
                    | 'isElectron'
                    | 'supportsEpgImport'
                    | 'supportsEpgDataManagement'
                    | 'supportsEpg'
                    | 'supportsProviderEpg'
                    | 'supportsRemoteControl'
                    | 'supportsStartupWindowMode'
                    | 'supportsPortalConnectivityGuard'
                    | 'supportsManagedExternalPlayers'
                    | 'supportsExternalPlayerPathSettings'
                >,
            },
            {
                provide: VodSourceDiscoveryService,
                useValue: { isAvailable: false } satisfies Pick<
                    VodSourceDiscoveryService,
                    'isAvailable'
                >,
            },
            {
                provide: Router,
                useValue: {
                    navigate: jest
                        .fn<
                            ReturnType<Router['navigate']>,
                            Parameters<Router['navigate']>
                        >()
                        .mockResolvedValue(true),
                } satisfies Pick<Router, 'navigate'>,
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => text[key] ?? key,
                } satisfies Pick<TranslateService, 'instant'>,
            },
        ],
    });
    return TestBed.inject(SettingsSearchService);
}

describe('the hint of the Settings summary field', () => {
    afterEach(() => TestBed.resetTestingModule());

    for (const language of ['fr', 'en']) {
        for (const isElectron of [false, true]) {
            it(`suggests only words that find a setting (${language}, ${isElectron ? 'desktop app' : 'web'})`, () => {
                const text = translations(language);
                const words = suggestedWords(
                    text['SETTINGS.OVERVIEW_SEARCH_PLACEHOLDER']
                );
                expect(words).toHaveLength(3);

                const service = searchService(text, isElectron);
                const foundNothing = words.filter(
                    (word) => service.search(word).length === 0
                );
                expect(foundNothing).toEqual([]);
            });
        }
    }
});

/*
 * Defect #24 (window 5, 21 Nov 2026 at 01:53): the same leftover in two more
 * texts. Under « thème : 0 », the empty search said « Essaie un autre mot,
 * par exemple lecteur, thème ou EPG » — the very word that had just found
 * nothing; and the Appearance page's title, hidden but read by screen
 * readers, still began with « Thème ».
 */
/** « …, par exemple a, b ou c. » / « …, such as a, b or c. » → ['a', 'b', 'c']. */
function exampleWords(hint: string): string[] {
    const examples = /(?:par exemple|such as)\s+(.+?)\.?$/.exec(hint)?.[1];
    return (examples ?? '')
        .split(/,| ou | or /)
        .map((word) => word.trim())
        .filter(Boolean);
}

describe('the hint under an empty Settings search', () => {
    afterEach(() => TestBed.resetTestingModule());

    for (const language of ['fr', 'en']) {
        for (const isElectron of [false, true]) {
            it(`suggests only words that find a setting (${language}, ${isElectron ? 'desktop app' : 'web'})`, () => {
                const text = translations(language);
                const words = exampleWords(text['SETTINGS.SEARCH_EMPTY_HINT']);
                expect(words).toHaveLength(3);

                const service = searchService(text, isElectron);
                const foundNothing = words.filter(
                    (word) => service.search(word).length === 0
                );
                expect(foundNothing).toEqual([]);
            });
        }
    }
});

describe('the title of the Appearance page', () => {
    for (const language of ['fr', 'en']) {
        it(`names no theme since C99 A (${language})`, () => {
            expect(
                translations(language)['SETTINGS.APPEARANCE_SUBTITLE']
            ).not.toMatch(/th[eè]me/i);
        });
    }
});
