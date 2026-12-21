import {
    EPG_GUIDE_SPAN_DEFAULT,
    EPG_GUIDE_ZOOM_DEFAULT,
    EPG_GUIDE_ZOOM_MAX,
    EPG_GUIDE_ZOOM_MIN,
    EpgGuideDensity,
    EpgGuideSpan,
    isGuideSpan,
} from './epg-guide-layout.util';

export const EPG_GUIDE_DENSITY_KEY = 'epg-guide:density';
/**
 * IPTVnator's zoom slider value: since C65 A (1) the span sets the zoom, so
 * the guide writes back the value it read and it is kept, clamped as before
 * (nothing is deleted, Hugo, 15 Nov 2026 at 05:17).
 */
export const EPG_GUIDE_ZOOM_KEY = 'epg-guide:zoom';
/** C65 A (1): the span shown (1, 2.5 or 5 hours), in place of the zoom. */
export const EPG_GUIDE_SPAN_KEY = 'epg-guide:span';
export const EPG_GUIDE_ONLY_WITH_EPG_KEY = 'epg-guide:only-with-epg';
export const EPG_GUIDE_DOCK_COLLAPSED_KEY = 'epg-guide:dock-collapsed';

export interface EpgGuidePreferences {
    density: EpgGuideDensity;
    /** The stored slider zoom, kept as is (see `EPG_GUIDE_ZOOM_KEY`). */
    zoom: number;
    span: EpgGuideSpan;
    onlyWithEpg: boolean;
}

function isDensity(value: unknown): value is EpgGuideDensity {
    return value === 'comfortable' || value === 'compact';
}

export function clampGuideZoom(value: number): number {
    if (!Number.isFinite(value)) {
        return EPG_GUIDE_ZOOM_DEFAULT;
    }
    return Math.min(EPG_GUIDE_ZOOM_MAX, Math.max(EPG_GUIDE_ZOOM_MIN, value));
}

function read(storage: Storage, key: string): string | null {
    try {
        return storage.getItem(key);
    } catch {
        return null;
    }
}

function write(storage: Storage, key: string, value: string): void {
    try {
        storage.setItem(key, value);
    } catch {
        // Storage may be unavailable (private mode, quota); the guide simply
        // starts from defaults next time.
    }
}

function defaultStorage(): Storage {
    return globalThis.localStorage;
}

export function restoreEpgGuidePreferences(
    storage: Storage = defaultStorage()
): EpgGuidePreferences {
    const density = read(storage, EPG_GUIDE_DENSITY_KEY);
    const rawZoom = read(storage, EPG_GUIDE_ZOOM_KEY);
    // `null` (never stored) and `''` (a cleared/corrupt value) both mean "no
    // preference" and fall back to the default; anything else — including
    // non-numeric garbage, which `Number()` turns into `NaN` — is clamped by
    // `clampGuideZoom`, which itself defaults on a non-finite value.
    const zoom =
        rawZoom === null || rawZoom === ''
            ? EPG_GUIDE_ZOOM_DEFAULT
            : clampGuideZoom(Number(rawZoom));
    const rawSpan = read(storage, EPG_GUIDE_SPAN_KEY);
    // `null` (never stored), `''` and `NaN` are not one of the bar's spans,
    // so anything but « 1 », « 2.5 » or « 5 » falls back to 2 h 30.
    const hours = rawSpan === null ? NaN : Number(rawSpan);
    return {
        density: isDensity(density) ? density : 'comfortable',
        zoom,
        span:
            rawSpan !== '' && isGuideSpan(hours)
                ? hours
                : EPG_GUIDE_SPAN_DEFAULT,
        onlyWithEpg: read(storage, EPG_GUIDE_ONLY_WITH_EPG_KEY) === '1',
    };
}

export function persistEpgGuidePreferences(
    preferences: EpgGuidePreferences,
    storage: Storage = defaultStorage()
): void {
    write(storage, EPG_GUIDE_DENSITY_KEY, preferences.density);
    write(
        storage,
        EPG_GUIDE_ZOOM_KEY,
        String(clampGuideZoom(preferences.zoom))
    );
    write(
        storage,
        EPG_GUIDE_SPAN_KEY,
        String(
            isGuideSpan(preferences.span)
                ? preferences.span
                : EPG_GUIDE_SPAN_DEFAULT
        )
    );
    write(
        storage,
        EPG_GUIDE_ONLY_WITH_EPG_KEY,
        preferences.onlyWithEpg ? '1' : '0'
    );
}

export function restoreEpgGuideDockCollapsed(
    storage: Storage = defaultStorage()
): boolean {
    return read(storage, EPG_GUIDE_DOCK_COLLAPSED_KEY) === '1';
}

export function persistEpgGuideDockCollapsed(
    collapsed: boolean,
    storage: Storage = defaultStorage()
): void {
    write(storage, EPG_GUIDE_DOCK_COLLAPSED_KEY, collapsed ? '1' : '0');
}
