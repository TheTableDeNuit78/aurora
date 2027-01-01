import { sql, type SQL } from 'drizzle-orm';
import {
    foldSearchIndexLetters,
    normalizeTitleKeys,
    type TitleSourceKind,
} from '@iptvnator/shared/interfaces';
import {
    caseInsensitiveGlobBody,
    caseInsensitiveGlobPattern,
} from './title-token-glob';

/**
 * A film's words asked of the catalog's titles (`c.title`), for its sources in
 * the other accounts (`title-sources.operations.ts`) and its copies in its own
 * (`title-sources-own-copies.ts`).
 */

/** Written in the query, never bound: the planner weighs the word itself. */
export function titleKindCondition(kind: TitleSourceKind | undefined): SQL {
    return kind === 'series' ? sql`c.type = 'series'` : sql`c.type = 'movie'`;
}

export function buildFtsMatchQuery(normalizedTitle: string): string {
    const tokens = normalizedTitle
        .split(' ')
        // The trigram tokenizer cannot match tokens shorter than 3 chars
        .filter((token) => token.length >= 3)
        // As the index holds it: « cœur » → « coeur » (content-title-fold).
        .map(foldSearchIndexLetters)
        .map((token) => `"${token.replace(/"/g, '""')}"`);
    return tokens.join(' AND ');
}

/**
 * One token's presence test.
 *
 * SQLite's `LOWER()` is ASCII-only — `LOWER('Он')` is `'Он'` — so a Cyrillic or
 * Greek token cannot be folded by SQL, and matching "он" against a stored "Он"
 * simply failed: the film stayed invisible in the Sources chip.
 *
 * GLOB character classes are NOT ASCII-only, though; they compare UTF-8 code
 * points. So the non-ASCII branch folds the case in JavaScript, where Unicode
 * case mapping is real, and hands SQLite one `[lowerUpper]` class per
 * character. The two substring tests stay alongside it, because the class is
 * built from the RAW token and cannot match a title whose diacritics differ
 * ("Ça" vs a stored "Ca"), which the folded-token test does cover.
 *
 * ASCII tokens keep the word-boundary GLOB, which is what stops "it" matching
 * "Titanic". The non-ASCII branch has no word boundary — `[^a-z0-9]` would
 * treat any Cyrillic letter as a separator — so it is looser, and the
 * normalized confirmation afterwards is what makes that safe: a looser filter
 * here costs transfer, never a wrong match.
 */
function tokenPredicate(token: string, rawToken: string): SQL {
    // Decided from the RAW token, not the normalized one. Normalization folds
    // diacritics, so "Ça" arrives here as "ca" — which looks like plain ASCII
    // while the stored title still reads "Ça", and SQLite folds neither the
    // cedilla nor the case. Branching on the folded form sent that title down
    // the GLOB path and filtered it out before the confirmation ever ran.
    //
    // Normalized ASCII tokens hold letters and digits only, so nothing here
    // is a GLOB metacharacter.
    if (/^[\x20-\x7e]*$/.test(rawToken) && /^[a-z0-9]+$/.test(token)) {
        // Each letter also carries its accented forms. The token has already
        // had its own diacritics folded, so without this an ASCII "ca" cannot
        // find a stored "Ça" while "Ça" finds "Ca" through the branch below —
        // making discovery depend on which playlist the user happens to have
        // open. The word boundary is kept: it is what stops "it" matching
        // "Titanic".
        const anyForm =
            caseInsensitiveGlobBody(token, { foldDiacritics: true }) ?? token;
        return sql`' ' || LOWER(c.title) || ' ' GLOB ${`*[^a-z0-9]${anyForm}[^a-z0-9]*`}`;
    }

    const substring = sql`(instr(LOWER(c.title), ${token}) > 0 OR instr(c.title, ${rawToken}) > 0)`;
    const anyCase = caseInsensitiveGlobPattern(rawToken);
    // `null` means the token holds a GLOB metacharacter or a case mapping that
    // changes length, and the substring tests alone are the honest answer.
    return anyCase ? sql`(c.title GLOB ${anyCase} OR ${substring})` : substring;
}

/** Every word of `base`, `rawTitle` normalized, stands in the title. */
export function titleWordsCondition(base: string, rawTitle: string): SQL {
    // EVERY token has to appear, not just the first. This path is reached
    // whenever no token survives FTS's minimum length, which includes
    // multiword titles like "I Am" — matching on "i" alone would return most
    // of the catalog and hand it all to the TypeScript pass to throw away.
    const tokens = base.split(' ').filter(Boolean);
    // Paired by NORMALIZED form, not by position: normalization drops whole
    // words ("FR: Ça" -> "ca"), so a positional pairing hands "ca" the raw
    // token "FR:" and picks the wrong branch for it.
    const rawByBase = new Map<string, string>();
    for (const raw of rawTitle.split(/\s+/).filter(Boolean)) {
        const normalized = normalizeTitleKeys(raw).base;
        if (normalized && !rawByBase.has(normalized)) {
            rawByBase.set(normalized, raw);
        }
    }

    return sql.join(
        tokens.map((token) =>
            tokenPredicate(token, rawByBase.get(token) ?? token)
        ),
        sql` AND `
    );
}
