/**
 * The rows a phone reads from the PC's catalog (`toPwaCatalogLists`). The PC
 * already applied "Show French content only" to them, with what the phone
 * cannot know: a category Hugo shows again by hand (C40 B) and a title the
 * listening heard in French (C142 a, filed under « Aussi en français »). The
 * phone's own language filter leaves them as they are — a second pass would
 * hide again the categories he showed by hand (3R-TEL-LANGUE-CONTENU-F5).
 * Kept by object, so a list filtered, sliced or joined keeps the mark.
 */
const pcCatalogRows = new WeakSet<object>();

/** Marks each row of a list read from the PC's catalog. */
export function markPcCatalogRows(rows: readonly object[]): void {
    for (const row of rows) pcCatalogRows.add(row);
}

/** Did this row come from the PC's catalog (already French-filtered there)? */
export function isPcCatalogRow(row: object): boolean {
    return pcCatalogRows.has(row);
}
