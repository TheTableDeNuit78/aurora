import { SaxesParser, SaxesTagPlain } from 'saxes';
import { parseXmltvDate } from './epg-xmltv-date';
import {
    endLine,
    HTML_ENTITIES,
    isCloseOfAnother,
    isMarkup,
    isTagFault,
    isTextFault,
    joinBlanks,
    loneClosingTag,
    MissingQuotes,
    ownValue,
    readWrittenHtml,
    XmltvTextRepair,
} from './epg-xmltv-repair';
import type { ParsedChannel, ParsedProgram } from './epg-xmltv-types';

export type { ParsedChannel, ParsedProgram } from './epg-xmltv-types';

/** The text of a tag as it is read, and the language the tag gives it. */
interface OpenText {
    lang: string;
    value: string;
    /** Markup was read in it: a text without any is kept as written. */
    markup: boolean;
}

/** A tag open in the channel or the programme being read. */
interface OpenTag {
    name: string;
    /**
     * The text it adds to: its own for a tag that keeps one, that of the tag
     * around it for markup (« Tom <br> Jerry » is one title), none otherwise.
     */
    text: OpenText | null;
}

/** The tags whose text the guide keeps. */
const TEXT_TAGS = new Set([
    'display-name',
    'url',
    'title',
    'desc',
    'category',
    'date',
    'value',
    'episode-num',
]);

/**
 * Streaming EPG parser using SAX. A badly written character costs at most
 * itself, a broken tag at most its programme, never the guide. A guide cut
 * before its end is still refused: what was read would replace the guide
 * already there.
 */
export class StreamingEpgParser {
    private parser: SaxesParser;
    private channels: ParsedChannel[] = [];
    private programs: ParsedProgram[] = [];
    private totalChannels = 0;
    private totalPrograms = 0;

    // Current element being parsed
    private currentChannel: Partial<ParsedChannel> | null = null;
    private currentProgram: Partial<ParsedProgram> | null = null;

    /**
     * The tags open in the channel or the programme being read, itself first;
     * none between two of them. The parser's own list would not do: at a
     * closing tag that matches none (« </br> »), it closes every tag.
     */
    private open: OpenTag[] = [];

    /** The closing tag just read, obeyed once it is known what it closes. */
    private closing: string | null = null;

    /** A closing tag the parser puts back in front of the text after it. */
    private putBack = '';

    private readonly repair = new XmltvTextRepair();

    /** The first broken tag read past. */
    private brokenTag: Error | null = null;

    private readonly quotes = new MissingQuotes();

    /** Programmes lost to a missing quote. */
    private lostPrograms = 0;

    /** A first tag is read: this is a guide, whatever it gets wrong next. */
    private started = false;

    /** `</tv>` is the last tag read. */
    private ended = false;

    constructor(
        private readonly onChannelsBatch: (channels: ParsedChannel[]) => void,
        private readonly onProgramsBatch: (programs: ParsedProgram[]) => void,
        private readonly onProgress: (
            channels: number,
            programs: number
        ) => void,
        private readonly channelBatchSize = 100,
        private readonly programBatchSize = 1000
    ) {
        this.parser = new SaxesParser();
        Object.assign(this.parser.ENTITIES, HTML_ENTITIES);
        this.setupParser();
    }

    /** Faults the guide was read in spite of. */
    get faults(): number {
        return this.repair.faults;
    }

    private setupParser(): void {
        // Without a listener, the parser throws at the first fault.
        this.parser.on('error', (error) => {
            if (!isTextFault(error)) {
                if (!isTagFault(error, this.started)) throw error;
                this.brokenTag ??= error;
                this.quotes.note(error);
                this.readClosingFault(error);
            }
            this.repair.noteFault();
        });

        this.parser.on('opentag', (tag) => {
            this.settle();
            this.started = true;
            this.ended = false;
            if (this.quotes.spoil(tag)) {
                this.loseRest(tag);
            } else {
                this.openTag(tag);
            }
        });

        this.parser.on('text', (text) => {
            this.settle();
            this.addText(
                text.startsWith(this.putBack)
                    ? text.slice(this.putBack.length)
                    : text
            );
            this.putBack = '';
        });
        // <title><![CDATA[…]]></title>: the same text, written otherwise.
        this.parser.on('cdata', (text) => {
            this.settle();
            this.addText(text);
        });

        this.parser.on('closetag', (tag) => {
            this.settle();
            this.closing = tag.name;
        });
    }

    /**
     * What the parser says of a closing tag, once it has closed tags for it:
     * the one it just closed was not meant, or no open tag bears the name.
     */
    private readClosingFault(error: Error): void {
        if (isCloseOfAnother(error)) {
            this.closing = null;
            return;
        }
        const name = loneClosingTag(error);
        if (name === null) return;
        this.settle();
        // « </title<desc> »: the parser runs the two names together.
        const around = this.open[this.aroundMarkup()]?.name;
        this.closing = around && name.startsWith(around) ? around : name;
        this.putBack = `</${name}>`;
    }

    /** Obeys the last closing tag: it closes a tag open here, or none. */
    private settle(): void {
        const name = this.closing;
        if (name === null) return;
        this.closing = null;
        const depth = this.depthOf(name);
        // One opened in a programme is not the guide's.
        this.ended = name === 'tv' && depth < 0;
        if (depth >= 0) {
            this.closeTo(depth);
        } else if (isMarkup(name)) {
            this.passMarkup(name);
        }
    }

    /** Where a tag is open: markup, only in the text being read. */
    private depthOf(name: string): number {
        for (let depth = this.open.length - 1; depth >= 0; depth--) {
            const open = this.open[depth].name;
            if (open === name) return depth;
            if (isMarkup(name) && !isMarkup(open)) break;
        }
        return -1;
    }

    /** Where the innermost tag of the guide is open, markup aside. */
    private aroundMarkup(): number {
        let depth = this.open.length - 1;
        while (depth > 0 && isMarkup(this.open[depth].name)) depth--;
        return depth;
    }

    /** Whether a value is a rating's: a star rating has one too. */
    private inRating(): boolean {
        const names = this.open.map((open) => open.name);
        return names.lastIndexOf('rating') > names.lastIndexOf('star-rating');
    }

    /** Closes the tags open from a depth on, innermost first. */
    private closeTo(depth: number): void {
        while (this.open.length > depth) {
            const { name, text } = this.open.pop()!;
            if (!isMarkup(name)) {
                this.keep(name, text ? this.textOf(text) : '', text?.lang);
            } else if (text) {
                text.value = endLine(name, text.value);
            }
        }
    }

    /** Markup met in the text being read, which goes on after it. */
    private passMarkup(name: string): OpenText | null {
        const text = this.open[this.open.length - 1]?.text ?? null;
        if (text) {
            text.markup = true;
            text.value = endLine(name, text.value);
        }
        return text;
    }

    private addText(value: string): void {
        const text = this.open[this.open.length - 1]?.text;
        if (text) text.value += value;
    }

    private openTag(tag: SaxesTagPlain): void {
        if (this.isEntry(tag)) {
            // The one before ends here, even if nothing closed it.
            this.closeTo(0);
            this.openEntry(tag);
            return;
        }
        if (this.open.length === 0) return;
        if (isMarkup(tag.name)) {
            this.open.push({ name: tag.name, text: this.passMarkup(tag.name) });
            return;
        }
        // Two titles: the first one ends here, even if nothing closed it. The
        // app shows the first one.
        const around = this.aroundMarkup();
        if (this.open[around].name === tag.name) this.closeTo(around);
        this.open.push({
            name: tag.name,
            text: TEXT_TAGS.has(tag.name)
                ? {
                      lang: this.attribute(tag, 'lang'),
                      value: '',
                      markup: false,
                  }
                : null,
        });

        switch (tag.name) {
            case 'icon':
                (this.currentChannel ?? this.currentProgram)?.icon!.push({
                    src: this.attribute(tag, 'src'),
                    width: this.size(tag, 'width'),
                    height: this.size(tag, 'height'),
                });
                break;

            case 'rating':
                this.currentProgram?.rating!.push({
                    system: this.attribute(tag, 'system'),
                    value: '',
                });
                break;

            case 'episode-num':
                this.currentProgram?.episodeNum!.push({
                    system: this.attribute(tag, 'system'),
                    value: '',
                });
                break;
        }
    }

    /** A `<channel>` without an id, in a programme, only names its channel. */
    private isEntry(tag: SaxesTagPlain): boolean {
        return (
            tag.name === 'programme' ||
            (tag.name === 'channel' &&
                (!this.currentProgram || !!tag.attributes['id']))
        );
    }

    /** A channel or a programme begins. */
    private openEntry(tag: SaxesTagPlain): void {
        this.open.push({ name: tag.name, text: null });
        if (tag.name === 'channel') {
            this.currentChannel = {
                id: this.attribute(tag, 'id'),
                displayName: [],
                icon: [],
                url: [],
            };
            return;
        }
        // XMLTV feeds typically emit all <channel> entries before the first
        // <programme>. Flush any pending channel batch so downstream program
        // consumers can resolve late-channel IDs immediately instead of
        // dropping the first rows.
        this.flushChannels();
        this.currentProgram = {
            start: parseXmltvDate(this.attribute(tag, 'start')),
            stop: parseXmltvDate(this.attribute(tag, 'stop')),
            channel: this.attribute(tag, 'channel'),
            title: [],
            desc: [],
            category: [],
            date: '',
            episodeNum: [],
            icon: [],
            rating: [],
        };
    }

    /**
     * A tag whose value is never closed holds what follows it, up to the next
     * quote: maybe the next programme. Nothing more is read before another
     * one begins, or the next one's summary would go to this one. What was
     * already read stays, if a title is part of it.
     */
    private loseRest(tag: SaxesTagPlain): void {
        switch (tag.name) {
            case 'programme':
                this.closeTo(0);
                this.lostPrograms++;
                return;

            case 'channel': {
                this.closeTo(0);
                // Its programmes only need its id.
                const id = ownValue(tag.attributes['id'] ?? '');
                if (id) this.openEntry({ ...tag, attributes: { id } });
                break;
            }

            default:
                this.closeTo(1);
                if (
                    this.currentProgram &&
                    !this.currentProgram.title!.some(({ value }) => value)
                ) {
                    this.currentProgram = null;
                    this.lostPrograms++;
                }
        }
        this.closeTo(0);
    }

    /** A tag of the guide ends: what it held goes where it belongs. */
    private keep(name: string, text: string, lang = ''): void {
        if (this.currentChannel) {
            switch (name) {
                case 'display-name':
                    this.currentChannel.displayName!.push({
                        lang,
                        value: text,
                    });
                    break;
                case 'url':
                    if (text) this.currentChannel.url!.push(text);
                    break;
                case 'channel':
                    this.channels.push(this.currentChannel as ParsedChannel);
                    this.totalChannels++;
                    this.currentChannel = null;

                    if (this.channels.length >= this.channelBatchSize) {
                        this.flushChannels();
                    }
                    break;
            }
        }

        if (this.currentProgram) {
            switch (name) {
                case 'title':
                    this.currentProgram.title!.push({ lang, value: text });
                    break;
                case 'desc':
                    this.currentProgram.desc!.push({ lang, value: text });
                    break;
                case 'category':
                    this.currentProgram.category!.push({ lang, value: text });
                    break;
                case 'date':
                    this.currentProgram.date = text;
                    break;
                case 'value':
                    if (
                        this.inRating() &&
                        this.currentProgram.rating!.length > 0
                    ) {
                        this.currentProgram.rating![
                            this.currentProgram.rating!.length - 1
                        ].value = text;
                    }
                    break;
                case 'episode-num':
                    if (this.currentProgram.episodeNum!.length > 0) {
                        this.currentProgram.episodeNum![
                            this.currentProgram.episodeNum!.length - 1
                        ].value = text;
                    }
                    break;
                case 'programme':
                    this.programs.push(this.currentProgram as ParsedProgram);
                    this.totalPrograms++;

                    if (this.programs.length >= this.programBatchSize) {
                        this.flushChannels();
                        this.flushPrograms();
                    }
                    this.currentProgram = null;
                    break;
            }
        }
    }

    private attribute(tag: SaxesTagPlain, name: string): string {
        return this.repair.clean(tag.attributes[name] ?? '');
    }

    private size(tag: SaxesTagPlain, name: string): number | undefined {
        const size = tag.attributes[name];
        return size ? parseInt(size) : undefined;
    }

    /** A text as the guide keeps it. */
    private textOf(open: OpenText): string {
        const text = readWrittenHtml(this.repair.clean(open.value));
        return (open.markup ? joinBlanks(text) : text).trim();
    }

    private flushChannels(): void {
        if (this.channels.length > 0) {
            this.onChannelsBatch([...this.channels]);
            this.channels = [];
            this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    private flushPrograms(): void {
        if (this.programs.length > 0) {
            this.onProgramsBatch([...this.programs]);
            this.programs = [];
            this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    write(chunk: string): void {
        this.parser.write(this.repair.prepare(chunk));
    }

    /**
     * The guide is whole, but a quote never closed in its last tags holds its
     * end: closed here, whichever quote it is, then the guide.
     */
    private closeLastQuote(): void {
        this.brokenTag ??= new Error('a quote is never closed.');
        for (const end of ['">', "'>"]) {
            this.quotes.suppose();
            this.parser.write(end);
            // Read by now, unless it was a comment or a CDATA section.
            if (!this.quotes.supposed) {
                this.parser.write('</tv>');
                this.settle();
                return;
            }
        }
    }

    finish(): { totalChannels: number; totalPrograms: number } {
        this.parser.write(this.repair.flush());
        this.settle();
        if (this.repair.atEnd && !this.ended) this.closeLastQuote();
        this.parser.close();
        // The last programme ends with the guide, even if nothing closed it.
        this.closeTo(0);
        // Broken tags and no `</tv>` at the end: cut on its way. More
        // programmes lost than read: the guide already there is worth more.
        if (
            this.brokenTag &&
            (!this.repair.atEnd ||
                !this.ended ||
                this.lostPrograms > this.totalPrograms)
        ) {
            throw this.brokenTag;
        }
        this.flushChannels();
        this.flushPrograms();

        return {
            totalChannels: this.totalChannels,
            totalPrograms: this.totalPrograms,
        };
    }
}
