import { Pipe, PipeTransform } from '@angular/core';

/**
 * A count as the Guide writes it, grouped as the language groups it
 * (« 2 319 » in French) — the way Direct writes its « 2 319 chaînes »
 * (`formatLiveCount`, `live-page-header.component.ts:19`). The locale comes
 * already normalised (`normalizeDateLocale`, the Guide's `currentLocale`); a
 * code Intl refuses gives the plain number.
 */
export function formatEpgGuideCount(
    count: number,
    locale?: string | null
): string {
    try {
        return new Intl.NumberFormat(locale || undefined).format(count);
    } catch {
        return String(count);
    }
}

/** `{{ rows().length | epgGuideCount: currentLocale() }}` → « 2 319 ». */
@Pipe({ name: 'epgGuideCount' })
export class EpgGuideCountPipe implements PipeTransform {
    transform(count: number, locale?: string | null): string {
        return formatEpgGuideCount(count, locale);
    }
}
