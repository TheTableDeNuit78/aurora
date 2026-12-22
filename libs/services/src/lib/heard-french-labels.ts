import {
    computed,
    provideAppInitializer,
    signal,
    untracked,
    type EnvironmentProviders,
} from '@angular/core';
import {
    classifyTitleLanguage,
    setHeardFrenchLabel,
    titleLanguageLabel,
} from '@iptvnator/shared/interfaces';
import { contentLanguageRevision } from './content-language-changes';

type HeardFrenchBridge = {
    dbGetHeardFrenchTitles?: () => Promise<string[]>;
};

const NONE: ReadonlySet<string> = new Set();
/** The PC's own titles, all accounts; the phone's come per catalog. */
const DESKTOP = 'desktop';

/** Who said it → the titles heard in French, as the provider names them. */
const bySource = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
const heard = computed<ReadonlySet<string>>(() => {
    const sources = [...bySource().values()];
    if (sources.length < 2) return sources[0] ?? NONE;
    const all = new Set<string>();
    for (const titles of sources) for (const title of titles) all.add(title);
    return all;
});
/** The revision the PC's titles were last asked at. */
let askedAt: number | null = null;

/**
 * The titles heard in French of one source, in place of its last ones: the
 * phone's lists say them from the marks of the PC's catalog
 * (`toPwaCatalogLists`), under this device's own box.
 */
export function noteHeardFrenchTitles(
    source: string,
    titles: Iterable<string>
): void {
    const next = new Set(titles);
    const all = untracked(bySource);
    const before = all.get(source) ?? NONE;
    if (before.size === next.size && [...next].every((t) => before.has(t)))
        return;
    bySource.set(new Map(all).set(source, next));
}

/**
 * On the PC, read from the database the first time a title tagged otherwise
 * than in French is shown, then again after each change the listening or the
 * option announces (`contentLanguageRevision`). Not at the app's start: a
 * home page with no such title asks nothing (`ipcCallsToFirstCard`).
 */
function heardInFrench(title: string): boolean {
    const bridge = (window as { electron?: HeardFrenchBridge }).electron;
    if (bridge?.dbGetHeardFrenchTitles) {
        const revision = contentLanguageRevision();
        if (askedAt !== revision && maybeHeard(title)) {
            askedAt = revision;
            void bridge.dbGetHeardFrenchTitles().then(
                (titles) => {
                    // A later change asked again: its read decides.
                    if (askedAt === revision)
                        noteHeardFrenchTitles(DESKTOP, titles);
                },
                () => {
                    // Unread: the labels stay the provider's.
                }
            );
        }
    }
    return heard().has(title);
}

/** « NL - », « NF - »: a tag, and not a French one. */
const maybeHeard = (title: string): boolean =>
    titleLanguageLabel(title).language !== null &&
    classifyTitleLanguage(title) !== 'french-tagged';

/** At the app's start: the labels follow what was heard (nothing read yet). */
export function provideHeardFrenchLabels(): EnvironmentProviders {
    return provideAppInitializer(() => {
        askedAt = null;
        bySource.set(new Map());
        setHeardFrenchLabel(heardInFrench);
    });
}
