import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import {
    SETTINGS_SEARCH_ENTRIES,
    SettingsSearchService,
} from '@iptvnator/workspace/shell/util/settings-search';
import { of } from 'rxjs';
import { SettingsSearchFacade } from './settings-search.facade';

/**
 * Defect #20 (seen by window 5 on 20 Nov 2026 at 22:32): on Settings the
 * header gives its search field up to the page's own (mock-up
 * reglages.html has no magnifier in the bar). Enter in the page's field
 * then does what the header's did: it opens the best match.
 */
describe('SettingsSearchFacade', () => {
    const best = SETTINGS_SEARCH_ENTRIES[0];
    let settingsSearch: {
        search: jest.Mock;
        reveal: jest.Mock;
        visibleEntries: jest.Mock;
        followEmbeddedMpvSupport: () => () => void;
    };
    let facade: SettingsSearchFacade;

    beforeEach(() => {
        settingsSearch = {
            search: jest.fn(() => [{ entry: best, score: 1 }]),
            reveal: jest.fn(),
            visibleEntries: jest.fn(() => []),
            followEmbeddedMpvSupport: () => () => undefined,
        };
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SettingsSearchFacade,
                SettingsContextService,
                { provide: SettingsSearchService, useValue: settingsSearch },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap: of(convertToParamMap({ q: 'stream' })),
                    },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                {
                    provide: ElementRef,
                    useValue: new ElementRef(document.createElement('div')),
                },
            ],
        });
        facade = TestBed.inject(SettingsSearchFacade);
    });

    afterEach(() => TestBed.resetTestingModule());

    it('opens the best match of the typed text, as the header did', () => {
        facade.openBestMatch('  stream format ');

        expect(settingsSearch.search).toHaveBeenCalledWith('stream format', 1);
        expect(settingsSearch.reveal).toHaveBeenCalledWith(best);
    });

    it('keeps the results when nothing matches, and ignores an empty field', () => {
        settingsSearch.search.mockReturnValue([]);
        facade.openBestMatch('zzz');
        facade.openBestMatch('   ');

        expect(settingsSearch.search).toHaveBeenCalledTimes(1);
        expect(settingsSearch.reveal).not.toHaveBeenCalled();
    });
});
