import type { ReplayTry } from '@iptvnator/portal/shared/util';

/** A replay as `XtreamUrlService.startCatchup` hands it: each form in turn. */
export function replayForms(
    [url, ...others]: readonly string[],
    seen: (url: string) => void = () => undefined
): ReplayTry {
    return {
        url,
        seen: () => seen(url),
        next: () => (others.length ? replayForms(others, seen) : null),
    };
}
