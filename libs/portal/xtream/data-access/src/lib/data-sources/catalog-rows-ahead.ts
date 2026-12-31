import { oncePhoneRests } from '@iptvnator/services';
import { prepareAccountTitlesToldApart } from '@iptvnator/shared/interfaces';
import { mergeDuplicatesSaved } from '../merge-duplicates-saved.util';
import type { StreamType } from '../services/xtream-api.service';
import { duplicateKeyOf } from '../stores/features/with-selection-content.util';
import type { XtreamSelectionItem } from '../stores/features/with-selection.models';
import { readChannelNamesAhead, whenIdle } from '../streaming-platforms.util';

/** Titles read between two looks at the time left. */
const STEP = 64;

type Screen = 'vod' | 'series';

/** What a phone hot or short of battery leaves for later: each last list. */
const left = new Map<Screen, readonly object[]>();

/**
 * What the first image of Films or Séries works out of each of its titles:
 * the key « Sans doublons » merges them by, when that screen has it on, and
 * the countries its cards write. Done at the click, in one go, it held the
 * page for about 100 ms on Hugo's 9 500 films (24 Dec 2026); here, while the
 * home rests, a few titles at a time. Both are kept with the rows themselves,
 * so the page finds them made, and works out what is missing as before.
 * Direct's channels have their names read, as when the page shows them.
 *
 * A phone hot or short of battery does the films and the series once that is
 * over (4.76); never the channels: Direct shows what their names say.
 */
export function workOutRowsAhead(
    type: StreamType,
    rows: readonly object[]
): void {
    if (rows.length === 0) return;
    if (type === 'live') {
        readChannelNamesAhead(rows);
        return;
    }
    const screen = type === 'movie' ? 'vod' : 'series';
    left.set(screen, rows);
    oncePhoneRests(() => {
        const last = left.get(screen);
        left.delete(screen);
        if (last) workOut(screen, last);
    });
}

function workOut(screen: Screen, rows: readonly object[]): void {
    const countriesMade = prepareAccountTitlesToldApart(rows);
    let row = mergeDuplicatesSaved(screen) ? 0 : rows.length;
    const slice = (idle: { timeRemaining(): number }): void => {
        const timeLeft = () => idle.timeRemaining();
        while (row < rows.length) {
            if (timeLeft() <= 2) {
                whenIdle(slice);
                return;
            }
            const end = Math.min(rows.length, row + STEP);
            for (; row < end; row++) {
                duplicateKeyOf(rows[row] as XtreamSelectionItem);
            }
        }
        if (!countriesMade(timeLeft)) whenIdle(slice);
    };
    whenIdle(slice);
}
