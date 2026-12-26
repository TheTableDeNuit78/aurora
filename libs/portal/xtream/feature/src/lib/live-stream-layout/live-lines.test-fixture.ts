import { signal } from '@angular/core';
import {
    groupLiveTwins,
    type XtreamLiveLines,
} from '@iptvnator/portal/xtream/data-access';

/**
 * The `liveLines()` of a store made up in a spec (idea 44). By default what
 * « Une seule ligne par chaîne » gives turned off: a row per name, no version
 * to choose, no guide lent. `over`: what a spec says otherwise.
 */
export const eachRowItsLine = (
    over: Partial<XtreamLiveLines> = {}
): XtreamLiveLines => ({
    oneLine: signal(false),
    linesOf: (rows) => groupLiveTwins(rows),
    optionsOf: () => [],
    qualityOf: () => null,
    guideLenderOf: () => null,
    starredOf: (row) => row,
    rowsOf: (row) => [row],
    lineOf: (row) => row,
    homeOf: (row) => row,
    searchFor: () => undefined,
    ...over,
});
