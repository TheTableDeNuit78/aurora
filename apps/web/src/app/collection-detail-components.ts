import { Injectable, Type } from '@angular/core';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';

type SourceType = UnifiedCollectionItem['sourceType'];

/**
 * The component that shows a title of Favourites or of Recent, by source.
 *
 * 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: each opening went through `import()`,
 * whose answer comes a task later even once the code is there: long enough
 * for a grey image. A component already loaded is handed over at once.
 */
@Injectable({ providedIn: 'root' })
export class CollectionDetailComponents {
    private readonly loaded = new Map<SourceType, Type<unknown>>();

    /** The component, when its code is already here. */
    ready(sourceType: SourceType): Type<unknown> | null {
        return this.loaded.get(sourceType) ?? null;
    }

    async load(sourceType: SourceType): Promise<Type<unknown> | null> {
        const component = await importDetail(sourceType);
        if (component) this.loaded.set(sourceType, component);
        return component;
    }

    /** Ahead of the first title opened. A load that fails: the click retries. */
    warm(sourceType: SourceType): void {
        if (this.loaded.has(sourceType)) return;
        this.load(sourceType).catch(() => undefined);
    }
}

async function importDetail(
    sourceType: SourceType
): Promise<Type<unknown> | null> {
    if (sourceType === 'xtream') {
        const feature = await import('@iptvnator/portal/xtream/feature');
        return feature.XtreamCollectionDetailComponent;
    }

    if (sourceType === 'stalker') {
        const feature = await import('@iptvnator/portal/stalker/feature');
        return feature.StalkerCollectionDetailComponent;
    }

    return null;
}

/** Safari on a phone has no `requestIdleCallback`: there, the next task. */
export function whenIdle(run: () => void): () => void {
    if (typeof requestIdleCallback === 'function') {
        const id = requestIdleCallback(run, { timeout: 2000 });
        return () => cancelIdleCallback(id);
    }
    const id = setTimeout(run, 0);
    return () => clearTimeout(id);
}
