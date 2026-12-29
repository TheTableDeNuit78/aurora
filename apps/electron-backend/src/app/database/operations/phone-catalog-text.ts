import { createHash } from 'node:crypto';
import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';

/** Rows put in one piece of text. */
const SLICE_ROWS = 2_000;

/** A catalog as the PC's server takes it for the phone: text, ready to send. */
export interface PhoneCatalogText {
    /** Changes with the type, the categories and the rows. */
    readonly version: string;
    /** Its rows: the phone's « Catalogue » box (T-TEL-COMPTES-CATALOGUE). */
    readonly count: number;
    /** The JSON in UTF-8, in pieces, the version first: gzip as they come. */
    readonly parts: readonly Uint8Array[];
}

/**
 * Made in the worker that reads the rows
 * (5-CATALOGUE-TELEPHONE-BLOQUE-MOTEUR-F5): given to the main process row by
 * row, 106 522 films were rebuilt there in one go, and no click was answered
 * meanwhile.
 */
export function phoneCatalogText(
    type: AuroraCatalogType,
    categories: readonly unknown[],
    items: readonly unknown[]
): PhoneCatalogText {
    const encoder = new TextEncoder();
    const head = JSON.stringify(categories);
    const hash = createHash('sha1').update(`${type}\n${head}\n`);
    const rows: Uint8Array[] = [];
    for (let start = 0; start < items.length; start += SLICE_ROWS) {
        const slice = JSON.stringify(
            items.slice(start, start + SLICE_ROWS)
        ).slice(1, -1);
        const piece = encoder.encode(start > 0 ? `,${slice}` : slice);
        hash.update(piece);
        rows.push(piece);
    }
    const version = hash.digest('hex');
    // The count follows the rows, so it changes only with the version.
    const opening = `{"version":"${version}","type":"${type}","count":${items.length},"categories":${head},"items":[`;
    return {
        version,
        count: items.length,
        parts: [encoder.encode(opening), ...rows, encoder.encode(']}')],
    };
}

/**
 * The memory of its pieces, to hand over with the message: the main process
 * gets it as it is, nothing copied. A piece that shares its memory with
 * something else is copied instead.
 */
export function handedOver(text: PhoneCatalogText): ArrayBuffer[] {
    return text.parts
        .filter((part) => part.byteLength === part.buffer.byteLength)
        .map((part) => part.buffer as ArrayBuffer);
}
