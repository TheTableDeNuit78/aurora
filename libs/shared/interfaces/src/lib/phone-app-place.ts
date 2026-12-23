import { phoneApp } from './phone-app';
import { phoneAppPage } from './phone-app-page';

/** In the state of a history entry: where its page's lists were. */
export const PLACE_STATE_KEY = 'auroraPlace';

/**
 * Who keeps a place there, each its own: the shell's scroller, a catalog's
 * grid, and what that catalog's list was narrowed to.
 */
export type PhoneAppPlaceName = 'shell' | 'list' | 'refinements';

/**
 * In the phone app, keeps a page's place with its history entry: Android may
 * close the app at any time, and hands its entries back with their state
 * (`Reopen.java`), while what the page holds in memory is gone. In a browser,
 * nothing: it brings its own pages back.
 */
export function keepPhoneAppPlace(
    name: PhoneAppPlaceName,
    place: unknown
): void {
    if (!phoneApp()) return;
    const { history } = phoneAppPage();
    const { state } = history;
    const places = state?.[PLACE_STATE_KEY] as object | undefined;
    history.replaceState(
        { ...state, [PLACE_STATE_KEY]: { ...places, [name]: place } },
        ''
    );
}

/** The place kept in that state, or null. */
export function phoneAppPlaceIn<T>(
    state: unknown,
    name: PhoneAppPlaceName
): T | null {
    const places = (state as Record<string, unknown> | null | undefined)?.[
        PLACE_STATE_KEY
    ] as Partial<Record<PhoneAppPlaceName, T>> | undefined;
    return (phoneApp() && places?.[name]) || null;
}
