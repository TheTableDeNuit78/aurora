import type {
    VodSourceDescriptor,
    VodSourceProbeStatus,
} from '@iptvnator/shared/interfaces';
import {
    collectLanguagePrefixes,
    EMPTY_VOD_SOURCE_FILTERS,
    filterVodSources,
    hasActiveVodSourceFilters,
    noChecksRunYet,
    qualityPixels,
    titleLanguagePrefix,
    type VodSourceFilterState,
} from './vod-source-filtering.util';

function source(
    overrides: Partial<VodSourceDescriptor> = {}
): VodSourceDescriptor {
    return {
        id: 'playlist-1:xtream:42',
        playlistId: 'playlist-1',
        playlistName: 'SharkTV',
        portalType: 'xtream',
        contentId: 42,
        rawTitle: 'Night of the Living Dead (1968)',
        matchConfidence: 'exact',
        year: 1968,
        isActive: false,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
        ...overrides,
    };
}

describe('titleLanguagePrefix', () => {
    // The full parsing matrix lives with the util in shared/interfaces;
    // this asserts the re-export still reads the classic pipe form.
    it('reads the uppercase prefix before a pipe', () => {
        expect(titleLanguagePrefix('EN| Night of the Living Dead')).toBe('EN');
        expect(titleLanguagePrefix('ALB |Some Movie')).toBe('ALB');
        expect(titleLanguagePrefix('  ru| Ночь')).toBe('RU');
        expect(titleLanguagePrefix('РУС | Фильм')).toBe('РУС');
    });
});

describe('collectLanguagePrefixes', () => {
    it('collects unique prefixes in first-seen order', () => {
        const prefixes = collectLanguagePrefixes([
            source({ rawTitle: 'EN| A' }),
            source({ rawTitle: 'RU| B' }),
            source({ rawTitle: 'en| C' }),
            source({ rawTitle: 'No prefix' }),
        ]);
        expect(prefixes).toEqual(['EN', 'RU']);
    });

    it('includes the category-derived language of untagged titles', () => {
        const prefixes = collectLanguagePrefixes([
            source({ rawTitle: 'Plain title', categoryLanguage: 'DE' }),
            // The title prefix outranks a conflicting category language.
            source({ rawTitle: 'EN| Movie', categoryLanguage: 'RU' }),
        ]);
        expect(prefixes).toEqual(['DE', 'EN']);
    });
});

describe('qualityPixels', () => {
    it('reads NNNp labels and nothing else', () => {
        expect(qualityPixels('1080p')).toBe(1080);
        expect(qualityPixels('2160p')).toBe(2160);
        expect(qualityPixels('576i')).toBe(576);
        expect(qualityPixels('4K')).toBeNull();
        expect(qualityPixels(undefined)).toBeNull();
    });
});

describe('filterVodSources', () => {
    /** Whether a copy alone in the list passes. */
    const passes = (
        alone: VodSourceDescriptor,
        filters: VodSourceFilterState
    ): boolean => filterVodSources([alone], filters).sources.length === 1;

    /** One copy per status, named after it; what "available" leaves. */
    const available = (...statuses: VodSourceProbeStatus[]) => {
        const { sources, unconfirmed } = filterVodSources(
            statuses.map((status) => source({ id: status, probe: { status } })),
            { ...EMPTY_VOD_SOURCE_FILTERS, availableOnly: true }
        );
        return { left: sources.map(({ id }) => id), unconfirmed };
    };

    it('passes everything with no filters active', () => {
        expect(hasActiveVodSourceFilters(EMPTY_VOD_SOURCE_FILTERS)).toBe(false);
        expect(passes(source(), EMPTY_VOD_SOURCE_FILTERS)).toBe(true);
    });

    it('available keeps only the verified copies, and those being checked, once one is verified', () => {
        expect(available('idle', 'unknown', 'ok', 'probing', 'fail')).toEqual({
            left: ['ok', 'probing'],
            unconfirmed: false,
        });

        // Not opened, its account in use: kept, beside the verified one too.
        const taken = source({
            id: 'taken',
            probe: { status: 'unknown', placeTaken: true },
        });
        const yes = source({ id: 'ok', probe: { status: 'ok' } });
        const filters = { ...EMPTY_VOD_SOURCE_FILTERS, availableOnly: true };
        expect(filterVodSources([taken, yes], filters)).toEqual({
            sources: [taken, yes],
            unconfirmed: false,
        });
    });

    it('available keeps the copies no check could settle when none is verified, and says so', () => {
        expect(available('unknown', 'fail', 'idle')).toEqual({
            left: ['unknown', 'idle'],
            unconfirmed: true,
        });
        // One still being checked may be the first yes: nothing to say yet.
        expect(available('unknown', 'probing')).toEqual({
            left: ['unknown', 'probing'],
            unconfirmed: false,
        });
        // Every copy refused: the list is empty, and that is the truth.
        expect(available('fail')).toEqual({ left: [], unconfirmed: false });
    });

    it('available is judged on what the other chips leave', () => {
        const sd = source({ id: 'sd', probe: { status: 'ok' } });
        const hd = source({
            id: 'hd',
            quality: { value: '1080p', provenance: 'api' },
            probe: { status: 'unknown' },
        });
        expect(
            filterVodSources([sd, hd], {
                availableOnly: true,
                hdOnly: true,
                language: null,
            })
        ).toEqual({ sources: [hd], unconfirmed: true });
    });

    it('HD+ keeps stated or guessed quality at 1080p and above', () => {
        const filters = { ...EMPTY_VOD_SOURCE_FILTERS, hdOnly: true };
        expect(
            passes(
                source({ quality: { value: '1080p', provenance: 'api' } }),
                filters
            )
        ).toBe(true);
        expect(
            passes(
                source({ quality: { value: '2160p', provenance: 'parsed' } }),
                filters
            )
        ).toBe(true);
        expect(
            passes(
                source({ quality: { value: '720p', provenance: 'api' } }),
                filters
            )
        ).toBe(false);
        // No stated quality cannot claim to be HD.
        expect(passes(source(), filters)).toBe(false);
    });

    it('language matches the parsed title prefix', () => {
        const filters = { ...EMPTY_VOD_SOURCE_FILTERS, language: 'EN' };
        expect(passes(source({ rawTitle: 'EN| Movie' }), filters)).toBe(true);
        expect(passes(source({ rawTitle: 'RU| Movie' }), filters)).toBe(false);
        expect(passes(source({ rawTitle: 'Movie' }), filters)).toBe(false);
    });

    it('language falls back to the category-derived language', () => {
        const filters = { ...EMPTY_VOD_SOURCE_FILTERS, language: 'EN' };
        expect(
            passes(
                source({ rawTitle: 'Movie', categoryLanguage: 'EN' }),
                filters
            )
        ).toBe(true);
        // A title prefix always outranks the category.
        expect(
            passes(
                source({ rawTitle: 'RU| Movie', categoryLanguage: 'EN' }),
                filters
            )
        ).toBe(false);
    });

    it('filters compose with AND', () => {
        const filters = {
            availableOnly: true,
            hdOnly: true,
            language: 'EN',
        };
        const matching = source({
            rawTitle: 'EN| Movie',
            quality: { value: '1080p', provenance: 'api' },
            probe: { status: 'ok' as const },
        });
        expect(passes(matching, filters)).toBe(true);
        expect(
            passes({ ...matching, probe: { status: 'fail' } }, filters)
        ).toBe(false);
    });
});

describe('noChecksRunYet', () => {
    it('is true only while every probe is idle or unknown', () => {
        expect(
            noChecksRunYet([source(), source({ probe: { status: 'unknown' } })])
        ).toBe(true);
        expect(
            noChecksRunYet([source(), source({ probe: { status: 'probing' } })])
        ).toBe(false);
        expect(noChecksRunYet([source({ probe: { status: 'fail' } })])).toBe(
            false
        );
    });
});
