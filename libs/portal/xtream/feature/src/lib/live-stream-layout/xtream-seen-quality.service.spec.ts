import { TestBed } from '@angular/core/testing';
import {
    MAX_SEEN_QUALITIES,
    SEEN_QUALITY_STORAGE_KEY,
    XtreamSeenQualityService,
} from './xtream-seen-quality.service';

describe('XtreamSeenQualityService (idea 50)', () => {
    /** The service of an app opened now, from what the device kept. */
    const opened = () => {
        TestBed.resetTestingModule();
        return TestBed.inject(XtreamSeenQualityService);
    };

    beforeEach(() => localStorage.clear());

    it('keeps what each channel sent, account by account, once the app is closed', () => {
        const seen = opened();
        expect(seen.of('p1', 7)).toBeNull();

        seen.note('p1', 7, { quality: '1080p', frameRate: 50 });
        seen.note('p2', 7, { quality: '720p', frameRate: null });

        for (const service of [seen, opened()]) {
            expect(service.of('p1', 7)).toEqual({
                quality: '1080p',
                frameRate: 50,
            });
            expect(service.of('p2', 7)).toEqual({
                quality: '720p',
                frameRate: null,
            });
            expect(service.of('p1', 8)).toBeNull();
        }
    });

    it('says the last picture seen, its rate kept while the size stands', () => {
        const seen = opened();
        seen.note('p1', 7, { quality: '1080p', frameRate: 50 });

        seen.note('p1', 7, { quality: '1080p', frameRate: null });
        expect(seen.of('p1', 7)?.frameRate).toBe(50);
        seen.note('p1', 7, { quality: '720p', frameRate: null });

        expect(seen.of('p1', 7)).toEqual({ quality: '720p', frameRate: null });
    });

    it('lets the channels seen the longest ago go first', () => {
        const kept = Array.from({ length: MAX_SEEN_QUALITIES }, (_, id) => [
            `p1:${id}`,
            '1080p',
            25,
        ]);
        localStorage.setItem(SEEN_QUALITY_STORAGE_KEY, JSON.stringify(kept));
        const seen = opened();

        seen.note('p1', 0, { quality: '1080p', frameRate: 25 });
        seen.note('p1', 9999, { quality: '4K', frameRate: 50 });

        expect(seen.of('p1', 0)).not.toBeNull();
        expect(seen.of('p1', 1)).toBeNull();
        expect(seen.of('p1', 2)).not.toBeNull();
        expect(
            JSON.parse(localStorage.getItem(SEEN_QUALITY_STORAGE_KEY) ?? '')
        ).toHaveLength(MAX_SEEN_QUALITIES);
    });

    it.each(['{', 'null', '{"p1:7":"1080p"}', '[["p1:7",null,50]]'])(
        'starts empty on a list it cannot read: %s',
        (text) => {
            localStorage.setItem(SEEN_QUALITY_STORAGE_KEY, text);

            const seen = opened();
            expect(seen.of('p1', 7)).toBeNull();
            seen.note('p1', 7, { quality: '1080p', frameRate: 50 });

            expect(opened().of('p1', 7)?.quality).toBe('1080p');
        }
    );
});
