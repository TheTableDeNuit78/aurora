/**
 * Idea 4 (CHOISIES.md:35): the formats a film, a series or a channel can
 * start in, in the order of the lists in Settings — the whole picture, filled
 * (its edges cut), enlarged (the bars drawn inside the file cut too). The
 * formats that distort are for one wrong file at a time: the player's ⚙ only.
 */
export const START_PICTURE_FORMATS = ['no', 'cover', 'zoom'] as const;

export type StartPictureFormat = (typeof START_PICTURE_FORMATS)[number];

/** A format of the list; anything else is the whole picture. */
export function normalizeStartPictureFormat(
    input: unknown
): StartPictureFormat {
    return START_PICTURE_FORMATS.find((format) => format === input) ?? 'no';
}
