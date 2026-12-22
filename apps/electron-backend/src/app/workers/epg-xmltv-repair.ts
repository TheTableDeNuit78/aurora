/**
 * What a provider's XMLTV guide gets wrong, repaired around a strict XML
 * parser: a bare « & », an HTML entity XML does not know, a character XML
 * forbids, a broken tag. Each of them used to cost the whole guide.
 */

/**
 * Stands for a bare « & » until its text is read: a noncharacter, which XML
 * accepts and no text holds. `&amp;` would not do: inside a CDATA section it
 * is five letters, not an entity.
 */
const BARE_AMPERSAND = String.fromCharCode(0xfdd0);
const BARE_AMPERSANDS = new RegExp(BARE_AMPERSAND, 'g');

/** An « & » that opens no entity: no `name;`, `#233;` or `#xE9;` after it. */
const UNESCAPED_AMPERSANDS = /&(?!#?[\da-z]{1,32};)/gi;

/** The end of a chunk that may still become an entity with the next one. */
const CUT_ENTITY = /^&#?[\da-z]{0,32}$/i;

/** What XML 1.0 forbids in a text (its `Char` production). */
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** What begins with one, blanks aside, is no guide. */
const FORBIDDEN_FIRST = new RegExp(`^\\s*${FORBIDDEN.source}`);

/** HTML's names for the characters 160 to 255, in order. */
const LATIN_1_NAMES =
    'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr ' +
    'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
    'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
    'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
    'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml ' +
    'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';

/** The other names a title or a summary meets: typography, œ, €. */
const OTHER_NAMES: Readonly<Record<string, number>> = {
    OElig: 0x152,
    oelig: 0x153,
    Scaron: 0x160,
    scaron: 0x161,
    Yuml: 0x178,
    ndash: 0x2013,
    mdash: 0x2014,
    lsquo: 0x2018,
    rsquo: 0x2019,
    sbquo: 0x201a,
    ldquo: 0x201c,
    rdquo: 0x201d,
    bdquo: 0x201e,
    bull: 0x2022,
    hellip: 0x2026,
    lsaquo: 0x2039,
    rsaquo: 0x203a,
    euro: 0x20ac,
    trade: 0x2122,
    hearts: 0x2665,
    // Plain spaces, so that a title still wraps and is still found.
    nbsp: 0x20,
    ensp: 0x20,
    emsp: 0x20,
    thinsp: 0x20,
};

/** HTML's entities, to add to the five the parser knows. */
export const HTML_ENTITIES: Readonly<Record<string, string>> =
    Object.fromEntries([
        ...LATIN_1_NAMES.split(' ').map((name, index) => [
            name,
            String.fromCharCode(160 + index),
        ]),
        ...Object.entries(OTHER_NAMES).map(([name, code]) => [
            name,
            String.fromCharCode(code),
        ]),
    ]);

/** How the parser ends its message for a fault in the text, not in the tags. */
const TEXT_FAULTS = [
    'undefined entity.',
    'malformed character entity.',
    'disallowed character in entity name.',
    'disallowed character.',
    'the string "]]>" is disallowed in char data.',
    // A bare « < »: « I <3 you ». It is lost, with the character after it.
    'disallowed character in tag name',
];

/** Whether the parser can pass over a fault and read the rest soundly. */
export function isTextFault(error: Error): boolean {
    return TEXT_FAULTS.some((fault) => error.message.endsWith(fault));
}

/**
 * What the parser says of a broken tag it reads past: a few faults, up to the
 * end of the tag, then the guide read on. Not `<!broken`: it then fails at
 * every character, to the end of the guide.
 */
const TAG_FAULTS = [
    // A tag never closed, closed twice or under another name.
    'unexpected close tag\\.',
    'unmatched closing tag: .*\\.',
    'weird empty close tag\\.',
    // An attribute badly written.
    'unquoted attribute value\\.',
    'attribute without value\\.',
    'no whitespace between attributes\\.',
    'duplicate attribute: .*\\.',
    // A character out of place in a tag, after a quote never closed or not.
    'disallowed character in (?:tag|attribute) name\\.',
    'disallowed character in closing tag\\.',
    'forward-slash in opening tag not followed by >\\.',
    // A header after the start: a blank line before it, two guides end to end.
    'an XML declaration must be at the start of the document\\.',
    'the XML declaration must appear at the start of the document\\.',
    'expected one of .*',
    'expected the name .*\\.',
    'did not expect any more name/value pairs\\.',
    'inappropriately located doctype declaration\\.',
    'documents may contain only one root\\.',
    // « -- » in a comment.
    'malformed comment\\.',
];
const TAG_FAULT = new RegExp(`^(?:\\d+:\\d+: )?(?:${TAG_FAULTS.join('|')})$`);

/**
 * A value whose closing quote is missing: it runs over the end of its tag, or
 * to the quote that opens the next value. The parser drops each « < » of it.
 */
const UNCLOSED_VALUE = />|\s[\w:.-]+\s*=\s*$/;

/** Beyond, the guide would lose too much in it. */
const LONGEST_VALUE = 65_536;

/** A value as it would be with its closing quote. */
export function ownValue(value: string): string {
    const end = value.search(UNCLOSED_VALUE);
    return end < 0 ? value : value.slice(0, end);
}

/** The quotes missing in the tag being read, from the faults met in it. */
export class MissingQuotes {
    /** One may be open still, or was until the next quote closed it. */
    private open = false;
    /** A value has no opening quote: the parser read it up to a blank. */
    private unopened = false;
    /** It ran into the next tag, whose values took the place of its own. */
    private doubled = false;

    note({ message }: Error): void {
        this.open ||=
            message.endsWith('disallowed character in attribute name.') ||
            message.endsWith('no whitespace between attributes.');
        this.unopened ||= message.endsWith('unquoted attribute value.');
        this.doubled ||= message.includes('duplicate attribute: ');
    }

    /** Takes one for open, until a tag is read. */
    suppose(): void {
        this.open = true;
    }

    get supposed(): boolean {
        return this.open;
    }

    /**
     * A tag is read. Whether a quote cost more than itself: the tag holds what
     * follows it, or a programme lost the end of its time, its offset.
     */
    spoil(tag: {
        readonly name: string;
        readonly attributes: Record<string, string>;
    }): boolean {
        const { open, unopened, doubled } = this;
        this.open = false;
        this.unopened = false;
        this.doubled = false;
        if (unopened) {
            for (const [name, value] of Object.entries(tag.attributes)) {
                // The closing quote it is left with, « a" », and the slash of
                // a tag without content.
                tag.attributes[name] = value.replace(/["'][/]?$/, '');
            }
        }
        if (!open) return false;
        const values = Object.values(tag.attributes);
        if (values.some((value) => value.length > LONGEST_VALUE)) {
            throw new Error('a quote is never closed.');
        }
        return (
            doubled ||
            values.some((value) => UNCLOSED_VALUE.test(value)) ||
            (unopened && tag.name === 'programme')
        );
    }
}

/** The parser closed a tag on its way to the one meant. */
export function isCloseOfAnother(error: Error): boolean {
    return error.message.endsWith('unexpected close tag.');
}

const LONE_CLOSING_TAG =
    /(?:unmatched closing tag: (.*)|weird empty close tag)\.$/;

/** The name of a closing tag that no open tag bears: « br » for « </br> ». */
export function loneClosingTag(error: Error): string | null {
    const fault = LONE_CLOSING_TAG.exec(error.message);
    return fault && (fault[1] ?? '');
}

/** Text that no tag holds: stranded by a broken tag, or what is no guide. */
const STRANDED_TEXT = 'text data outside of root node.';

/**
 * Whether the parser can read past a broken tag. Text out of place before
 * the first tag is no guide at all: refused at its first character.
 */
export function isTagFault(error: Error, started: boolean): boolean {
    return (
        TAG_FAULT.test(error.message) ||
        (started && error.message.endsWith(STRANDED_TEXT))
    );
}

/** The elements of an XMLTV guide (its DTD). */
const GUIDE_TAGS = new Set(
    (
        'tv channel display-name icon url programme title sub-title desc credits ' +
        'director actor writer adapter producer composer editor presenter ' +
        'commentator guest date category keyword language orig-language length ' +
        'country episode-num video present colour aspect quality audio stereo ' +
        'previously-shown premiere last-chance new subtitles rating value ' +
        'star-rating review image'
    ).split(' ')
);

/**
 * Whether a tag is markup left in a text (« <i> », « <br> »), not a part of
 * the guide: what is around it and inside it is one text.
 */
export function isMarkup(name: string): boolean {
    return !GUIDE_TAGS.has(name);
}

/** Markup that ends a line, or a cell of a table. */
const LINE_MARKUP =
    /^(?:br|hr|p|div|center|blockquote|h[1-6]|ul|ol|li|table|t[dhr])$/i;

/** A text and the blank the end of a line stands for: « a<br>b » is « a b ». */
export function endLine(name: string, text: string): string {
    return LINE_MARKUP.test(name) && /\S$/.test(text) ? `${text} ` : text;
}

/** Blanks side by side, left where markup stood. */
const BLANKS = /[ \t]{2,}/g;

/** A text that held markup, its blanks as one: « a <br> b » is « a b ». */
export function joinBlanks(text: string): string {
    return text.replace(BLANKS, ' ');
}

const HTML_TAGS =
    'a|b|big|blockquote|br|center|div|em|font|h[1-6]|hr|i|img|li|ol|p|s|small|' +
    'span|strike|strong|sub|sup|table|tbody|td|th|tr|u|ul';

/**
 * HTML's tags written as text: alone (« <b> », « <br /> »), or with a first
 * attribute, for « <A suivre> » is a title; the last one maybe cut with the
 * text itself. « I <3 you », « </3 » and « <Untitled> » are no markup.
 */
const WRITTEN_MARKUP = new RegExp(
    `</?(${HTML_TAGS})(?:\\s*(?:/\\s*)?>|\\s+[\\w:-]+\\s*=(?:[^<>]*>|\\s*["'][^<>]*$))` +
        '|<(?:br\\s*/?|/(?:[a-z]\\w*)?)$',
    'gi'
);

function dropWrittenMarkup(text: string): string {
    if (!text.includes('<')) return text;
    const read = text.replace(
        WRITTEN_MARKUP,
        (_tag, name: string | undefined, at: number) =>
            // The blank of a line's end, if any.
            name ? endLine(name, text.charAt(at - 1)).slice(1) : ''
    );
    return read === text ? text : joinBlanks(read);
}

const WRITTEN_ENTITY =
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][\da-z]{1,31}));/gi;

const ENTITIES: ReadonlyMap<string, string> = new Map([
    ...Object.entries(HTML_ENTITIES),
    ['amp', '&'],
    ['lt', '<'],
    ['gt', '>'],
    ['quot', '"'],
    ['apos', "'"],
    // As « &nbsp; ».
    ['#160', ' '],
]);

function readWrittenEntities(text: string): string {
    return text.replace(
        WRITTEN_ENTITY,
        (written, decimal?: string, hex?: string, name?: string) => {
            if (name) return ENTITIES.get(name) ?? written;
            const code = decimal ? parseInt(decimal, 10) : parseInt(hex!, 16);
            if (code > 0x10ffff) return written;
            return (
                ENTITIES.get(`#${code}`) ??
                String.fromCodePoint(code).replace(FORBIDDEN, '')
            );
        }
    );
}

/** Windows' own codes: control characters that show nothing anywhere else. */
const WINDOWS_CODES = /[\u0080-\u009f]/g;

/** What a browser reads in them: « L&#146;avis » is « L’avis ». */
const WINDOWS_LETTERS =
    '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

/**
 * A text whose HTML was written as text, in a CDATA section or escaped once
 * too many (« Tom &lt;br&gt; Jerry »): read as the HTML it stands for.
 */
export function readWrittenHtml(text: string): string {
    let read = dropWrittenMarkup(text);
    if (read.includes('&')) {
        const decoded = readWrittenEntities(read);
        if (decoded !== read) read = dropWrittenMarkup(decoded);
    }
    return read.replace(
        WINDOWS_CODES,
        (code) => WINDOWS_LETTERS[code.charCodeAt(0) - 0x80]
    );
}

/** How a guide ends, the blanks after it aside. */
const GUIDE_END = /<\/tv\s*>$/;

/** As much of the end as tells it. */
const END_LENGTH = 16;

/** One guide's text, on its way into the parser and out of it. */
export class XmltvTextRepair {
    private held = '';
    private toClean = false;
    private faultCount = 0;
    private end = '';

    /**
     * Makes a chunk safe to parse. A bare « & » would otherwise swallow the
     * guide up to the next « ; ». What may be an entity cut by the end of the
     * chunk waits for the next one.
     */
    prepare(chunk: string): string {
        const sound = this.dropForbidden(chunk);
        const written = sound.trimEnd();
        if (written) {
            this.end = (
                written.length < END_LENGTH ? this.end + written : written
            ).slice(-END_LENGTH);
        }
        let text = this.held + sound;
        this.held = '';
        const last = text.lastIndexOf('&');
        if (last < 0) return text;
        if (CUT_ENTITY.test(text.slice(last))) {
            this.held = text.slice(last);
            text = text.slice(0, last);
        }
        return this.markBareAmpersands(text);
    }

    /** What still waited when the guide ended. */
    flush(): string {
        const text = this.markBareAmpersands(this.held);
        this.held = '';
        return text;
    }

    /** The parser's faults; a bare « & » is right in a CDATA section. */
    get faults(): number {
        return this.faultCount;
    }

    /**
     * Whether the guide went to its end: `</tv>` is the last thing written.
     * Past a broken tag, the parser itself no longer tells a guide cut on its
     * way from a whole one.
     */
    get atEnd(): boolean {
        return GUIDE_END.test(this.end);
    }

    /** The parser met a fault: the texts read from now on are cleaned. */
    noteFault(): void {
        this.toClean = true;
        this.faultCount++;
    }

    /** A text or an attribute as it should have been; a sound guide's, as is. */
    clean(text: string): string {
        return this.toClean ? text.replace(BARE_AMPERSANDS, '&') : text;
    }

    /**
     * A character XML forbids never reaches the parser: it would make an error
     * of each, and refuse a whole guide for the zeros after its end. What is
     * no guide goes as it is, to be refused at its first character.
     */
    private dropForbidden(chunk: string): string {
        if (!this.end && FORBIDDEN_FIRST.test(chunk)) return chunk;
        const sound = chunk.replace(FORBIDDEN, '');
        this.faultCount += chunk.length - sound.length;
        return sound;
    }

    private markBareAmpersands(text: string): string {
        return text.replace(UNESCAPED_AMPERSANDS, () => {
            this.toClean = true;
            return BARE_AMPERSAND;
        });
    }
}
