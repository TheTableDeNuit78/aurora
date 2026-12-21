/** One row of the details "…" menu. Labels are i18n keys; hints are literal. */
export interface VodMoreMenuItem {
    readonly id: string;
    readonly labelKey: string;
    readonly labelParams?: Record<string, string | number>;
    /** Right-aligned literal hint: a count, a category, a player name. */
    readonly hint?: string | number | null;
    readonly icon?: string;
    readonly disabled?: boolean;
    readonly testId?: string;
    /** `sources` swaps the panel to the alternative-sources list on select. */
    readonly kind?: 'action' | 'sources';
    /** `danger`: a row that takes something off the disk, in the app's red. */
    readonly tone?: 'danger';
    /** A literal tooltip on the row (a file's path). */
    readonly tooltip?: string | null;
    /** An i18n key for the row's tooltip (what the row will do); wins. */
    readonly tooltipKey?: string;
}

/** A labelled group of rows; groups are separated by a hairline. */
export interface VodMoreMenuSection {
    readonly labelKey?: string | null;
    readonly items: readonly VodMoreMenuItem[];
}
