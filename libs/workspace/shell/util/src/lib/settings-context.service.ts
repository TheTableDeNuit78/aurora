import { Injectable, signal } from '@angular/core';

export interface SettingsNavItem {
    id: string;
    label: string;
    icon: string;
    /** Navigation group id; items without one are pinned to the footer. */
    group?: string;
}

/**
 * Bridge between the routed settings page and the workspace context panel:
 * the page publishes which section pages exist for the current runtime, the
 * panel renders them as router links to `/workspace/settings/:section`.
 * Active-state highlighting comes from the router (`routerLinkActive`), not
 * from this service.
 */
@Injectable({ providedIn: 'root' })
export class SettingsContextService {
    readonly sections = signal<SettingsNavItem[]>([]);
    /**
     * Settings search matches per section id while a search term is active,
     * `null` otherwise. The panel shows the counts and mutes sections
     * without matches.
     */
    readonly matchCounts = signal<Readonly<Record<string, number>> | null>(
        null
    );
    /** Sections holding staged (unsaved) edits; the panel marks them. */
    readonly dirtySections = signal<ReadonlySet<string>>(new Set());
    /**
     * How many searchable settings each section holds on this runtime, `null`
     * while no settings page publishes them. The panel shows each beside its
     * section (mock-up « Réglages — 82 réglages, trouvables »).
     */
    readonly sectionSizes = signal<Readonly<Record<string, number>> | null>(
        null
    );

    setSections(items: SettingsNavItem[]): void {
        this.sections.set(items);
    }

    setMatchCounts(counts: Readonly<Record<string, number>> | null): void {
        this.matchCounts.set(counts);
    }

    setDirtySections(sections: ReadonlySet<string>): void {
        this.dirtySections.set(sections);
    }

    setSectionSizes(sizes: Readonly<Record<string, number>> | null): void {
        this.sectionSizes.set(sizes);
    }

    reset(): void {
        this.sections.set([]);
        this.matchCounts.set(null);
        this.dirtySections.set(new Set());
        this.sectionSizes.set(null);
    }
}
