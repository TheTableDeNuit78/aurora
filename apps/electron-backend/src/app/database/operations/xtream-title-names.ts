import { duplicateTitleKey } from '@iptvnator/shared/interfaces';

/** « Heat (1995) », « Heat [1995] », « Heat 1995 (MULTI) ». */
const NAMED_YEAR =
    /[([]\s*(?:19|20)\d{2}\s*[)\]]|(?:19|20)\d{2}\s*(?:[([][^)\]]*[)\]]\s*)*$/;

/** The whole name, its language and its year included; spaces and case apart. */
export function wholeTitleKey(title: string): string {
    return title.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function namesItsYear(title: string): boolean {
    return NAMED_YEAR.test(title);
}

/** The same title, its quality or its tags apart; another film has another. */
export function onlyRelabelled(
    title: string,
    now: string | undefined
): boolean {
    const key = duplicateTitleKey(now);
    return key !== '' && key === duplicateTitleKey(title);
}
