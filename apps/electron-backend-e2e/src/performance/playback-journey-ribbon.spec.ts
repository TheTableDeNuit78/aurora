import assert from 'node:assert/strict';
import test from 'node:test';

import {
    PLAYBACK_JOURNEY_RIBBON_WIDTH_BAND_PX,
    playbackJourneyRibbonWidthError,
    playbackJourneyRibbonWidthPx,
} from './playback-journey-ribbon';

const one = (hostPx: number | null, scrollerPx: number | null = null) => ({
    ribbons: 1,
    hostPx,
    scrollerPx,
});

test('the band is the one the journey-live guide is laid out for', () => {
    assert.deepEqual(PLAYBACK_JOURNEY_RIBBON_WIDTH_BAND_PX, {
        min: 556,
        max: 603,
    });
});

test("passes the journey's 581 px ribbon and both ends of the band", () => {
    for (const widthPx of [556, 581, 603]) {
        assert.equal(playbackJourneyRibbonWidthError(one(widthPx)), null);
    }
});

test('fails a ribbon just outside the band, and says where to lay the guide out again', () => {
    for (const widthPx of [555, 604, 1264]) {
        const error = playbackJourneyRibbonWidthError(one(widthPx));
        assert.match(error ?? '', /^playback-journey-ribbon-width: /);
        assert.match(error ?? '', new RegExp(`is ${widthPx} px wide`));
        assert.match(
            error ?? '',
            /apps\/xtream-mock-server\/src\/app\/clock-aligned-epg\.spec\.ts/
        );
    }
});

test('takes the wider of the host and the strip, as the ribbon does', () => {
    assert.equal(playbackJourneyRibbonWidthPx(one(581, 570)), 581);
    assert.equal(playbackJourneyRibbonWidthPx(one(581, 610)), 610);
    assert.match(
        playbackJourneyRibbonWidthError(one(581, 610)) ?? '',
        /is 610 px wide/
    );
});

test('fails when the page holds no ribbon or more than one', () => {
    for (const ribbons of [0, 2]) {
        const error = playbackJourneyRibbonWidthError({
            ribbons,
            hostPx: null,
            scrollerPx: null,
        });
        assert.match(error ?? '', /^playback-journey-ribbon-missing: /);
    }
});
