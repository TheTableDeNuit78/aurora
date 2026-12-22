import { SaxesParser } from 'saxes';
import {
    StreamingEpgParser,
    type ParsedChannel,
    type ParsedProgram,
} from './epg-streaming-parser';

describe('StreamingEpgParser', () => {
    it('flushes pending channels before the first programme batch', () => {
        const callbackOrder: string[] = [];
        const channelIdsByBatch: string[][] = [];
        const programmeChannelsByBatch: string[][] = [];

        const parser = new StreamingEpgParser(
            (channels: ParsedChannel[]) => {
                callbackOrder.push('channels');
                channelIdsByBatch.push(channels.map((channel) => channel.id));
            },
            (programs: ParsedProgram[]) => {
                callbackOrder.push('programs');
                programmeChannelsByBatch.push(
                    programs.map((program) => program.channel)
                );
            },
            () => undefined
        );

        const xml = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<tv>',
            ...Array.from({ length: 101 }, (_, index) => {
                const id = `channel-${index + 1}`;
                return `<channel id="${id}"><display-name>${id}</display-name></channel>`;
            }),
            '<programme start="20260415053700 +0000" stop="20260415062100 +0000" channel="channel-101"><title>Late channel</title></programme>',
            '</tv>',
        ].join('');

        parser.write(xml);
        parser.finish();

        expect(callbackOrder).toEqual(['channels', 'channels', 'programs']);
        expect(channelIdsByBatch).toEqual([
            Array.from({ length: 100 }, (_, index) => `channel-${index + 1}`),
            ['channel-101'],
        ]);
        expect(programmeChannelsByBatch).toEqual([['channel-101']]);
    });

    // 3R-GUIDE-VITESSE-LECTURE-MESURE-F4
    it('works out once an hour that ends a programme and starts the next', () => {
        const workedOut = jest.spyOn(Date.prototype, 'toISOString');
        const { programs } = read([guide('One')]);

        expect(workedOut).toHaveBeenCalledTimes(3);
        workedOut.mockRestore();
        expect(programs.map(({ start, stop }) => [start, stop])).toEqual([
            ['2026-12-19T19:00:00.000Z', '2026-12-19T20:00:00.000Z'],
            ['2026-12-19T20:00:00.000Z', '2026-12-19T21:00:00.000Z'],
        ]);
    });
});

/** A two-programme guide: the first one's title, its attributes, the rest. */
function guide(
    title: string,
    { id = 'a', after = '', end = '</tv>' } = {}
): string {
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n<tv>' +
        `<channel id="${id}"><display-name>One</display-name></channel>` +
        `<programme start="20261219200000 +0100" stop="20261219210000 +0100" channel="${id}"><title lang="fr">${title}</title><desc>Summary</desc></programme>${after}` +
        `<programme start="20261219210000 +0100" stop="20261219220000 +0100" channel="${id}"><title lang="fr">Next</title></programme>${end}`
    );
}

function read(chunks: string[]) {
    const channels: ParsedChannel[] = [];
    const programs: ParsedProgram[] = [];
    const parser = new StreamingEpgParser(
        (batch) => channels.push(...batch),
        (batch) => programs.push(...batch),
        () => undefined
    );
    chunks.forEach((chunk) => parser.write(chunk));
    const stats = parser.finish();
    return {
        channels,
        programs,
        stats,
        faults: parser.faults,
        titles: programs.map((program) => program.title[0]?.value),
    };
}

describe('StreamingEpgParser, a title written otherwise', () => {
    // [what it is, how the guide writes it, what it says]
    const TITLES: [string, string, string][] = [
        ['plain text', 'Le journal', 'Le journal'],
        ['an XML entity', 'Tom &amp; Jerry', 'Tom & Jerry'],
        ['a numeric entity', 'Caf&#233; &#xE9;t&#xe9;', 'Café été'],
        // 3R-GUIDE-TITRES-CDATA-UNKNOWN-F5
        ['CDATA', '<![CDATA[Le journal]]>', 'Le journal'],
        ['CDATA in a text', 'Le <![CDATA[grand]]> journal', 'Le grand journal'],
        ['an « & » in CDATA', '<![CDATA[Tom & Jerry]]>', 'Tom & Jerry'],
        // 3R-GUIDE-BALISES-EN-TEXTE-MONTREES-F4
        ['tags in CDATA', '<![CDATA[a <b> & c]]>', 'a & c'],
        ['an entity in CDATA', '<![CDATA[R&amp;B]]>', 'R&B'],
        [
            'several in CDATA',
            '<![CDATA[&quot;Le&nbsp;journal&quot; &#233;t&#xE9;&hellip;]]>',
            '"Le journal" été…',
        ],
        ['a blank by its number', '<![CDATA[Le&#160;journal]]>', 'Le journal'],
        ['an emoji in two entities', '<![CDATA[&#55357;&#56832;]]>', '😀'],
        ['a control character in CDATA', '<![CDATA[Tom&#1;]]>', 'Tom'],
        [
            'the codes of Windows in CDATA',
            '<![CDATA[L&#146;avis &#150; 10&#x80;&#159;]]>',
            'L’avis – 10€Ÿ',
        ],
        [
            'the same, not in CDATA',
            'L&#146;avis &#x96; 10&#128;',
            'L’avis – 10€',
        ],
        [
            'unknown entities in CDATA',
            '<![CDATA[&unknown; &constructor; &#9999999;]]>',
            '&unknown; &constructor; &#9999999;',
        ],
        ['a line break in CDATA', '<![CDATA[Tom <br> Jerry]]>', 'Tom Jerry'],
        ['the same, glued', '<![CDATA[Tom<BR/>Jerry]]>', 'Tom Jerry'],
        [
            'the same, after a new line',
            '<![CDATA[Tom\n<br / >Jerry]]>',
            'Tom\nJerry',
        ],
        ['a line break in entities', 'Tom&lt;br&gt;Jerry', 'Tom Jerry'],
        ['the same, twice', 'Tom&amp;lt;br&amp;gt;Jerry', 'Tom Jerry'],
        [
            'a link in CDATA',
            '<![CDATA[Voir <a href="/x?a=1&b=2">la suite</a>.]]>',
            'Voir la suite.',
        ],
        [
            'tags with an attribute in CDATA',
            '<![CDATA[<font color=red>Tom</font><br clear="all" />Jerry]]>',
            'Tom Jerry',
        ],
        ['a link cut in CDATA', '<![CDATA[Voir <a href="/x]]>', 'Voir'],
        ['a line break cut in CDATA', '<![CDATA[Voir <br /]]>', 'Voir'],
        ['a closing tag cut in CDATA', '<![CDATA[<h1>Voir</h1]]>', 'Voir'],
        [
            'paragraphs in CDATA',
            '<![CDATA[<h1>Un</h1>Deux<p dir="ltr">Trois</p>Quatre]]>',
            'Un Deux Trois Quatre',
        ],
        [
            'cells in CDATA',
            '<![CDATA[<td>Un</td><td>Deux</td><th>Trois</th>]]>',
            'Un Deux Trois',
        ],
        ['a word in bold', '<![CDATA[Un <strong>m</strong>ot]]>', 'Un mot'],
        ['an apostrophe in CDATA', '<![CDATA[L&apos;avis]]>', "L'avis"],
        [
            'what is no markup in CDATA',
            '<![CDATA[I <3 you, a < b > c, <Tom>,  x <b]]>',
            'I <3 you, a < b > c, <Tom>,  x <b',
        ],
        ['a broken heart', '<![CDATA[Mon cœur </3]]>', 'Mon cœur </3'],
        ['a closing tag without its name', '<![CDATA[Voir</]]>', 'Voir'],
        // Read as a tag, the title would be empty.
        ['a title between chevrons', '<![CDATA[<A suivre>]]>', '<A suivre>'],
        [
            'several, in entities',
            '&lt;I am Legend&gt; / &lt;Table ronde&gt;',
            '<I am Legend> / <Table ronde>',
        ],
        [
            'a comparison in CDATA',
            '<![CDATA[si a <b c = d et la suite]]>',
            'si a <b c = d et la suite',
        ],
        // 3R-GUIDE-MAL-ECRIT-REFUSE-EN-ENTIER-F5
        ['a bare « & »', 'Tom & Jerry', 'Tom & Jerry'],
        ['a bare « & » glued', 'R&B; AT&T', 'R&B; AT&T'],
        ['several', '&& a &b & &amp; &', '&& a &b & & &'],
        ['an HTML entity', 'Le&nbsp;journal', 'Le journal'],
        ['HTML letters', '&Eacute;t&eacute; &oelig;uvre&hellip;', 'Été œuvre…'],
        ['an unknown entity', 'a &unknown; b', 'a &unknown; b'],
        ["an object's own name", 'a &constructor; b', 'a &constructor; b'],
        ['a control character', 'Le \u0001journal\u001f', 'Le journal'],
        ['an « ]]> » in a text', 'a ]]> b', 'a ]]> b'],
        // 3R-GUIDE-TEXTE-BALISE-DEDANS-PERDU-F4
        [
            'markup around a word',
            'Un film <i>culte</i> de 1990',
            'Un film culte de 1990',
        ],
        [
            'a link',
            'Voir <a href="http://x.test/">la suite</a>.',
            'Voir la suite.',
        ],
        [
            'markup in markup',
            '<p><b>Tom</b> <i>et <u>Jerry</u></i></p>',
            'Tom et Jerry',
        ],
        ['a line break', 'Tom<br/>Jerry', 'Tom Jerry'],
        ['a line break between blanks', 'Tom <br/> Jerry', 'Tom Jerry'],
        ['a line break between tabs', 'Tom\t<br/>\tJerry', 'Tom Jerry'],
        ['a line break after a new line', 'Tom\n<br/>Jerry', 'Tom\nJerry'],
        ['blanks around markup', 'Tom <i> and </i> Jerry', 'Tom and Jerry'],
        ['blanks side by side, without markup', 'Tom  Jerry', 'Tom  Jerry'],
        ['paragraphs', '<p>Un</p><p>Deux</p>', 'Un Deux'],
        ['markup in capitals', '<P>Tom</P><B>Jerry</B>', 'Tom Jerry'],
        ['a paragraph after a text', 'Tom<p>Jerry</p>', 'Tom Jerry'],
    ];

    it.each(TITLES)('reads %s', (_what, written, title) => {
        const { titles, stats, programs } = read([guide(written)]);

        expect(titles).toEqual([title, 'Next']);
        expect(stats).toEqual({ totalChannels: 1, totalPrograms: 2 });
        expect(programs[0].desc).toEqual([{ lang: '', value: 'Summary' }]);
    });

    // The download cuts the guide anywhere, an entity included.
    it.each(TITLES)('reads %s cut at every place', (_what, written, title) => {
        const xml = guide(written);
        const start = xml.indexOf('<title');
        const end = xml.indexOf('</programme>') + 1;
        for (let cut = start; cut <= end; cut++) {
            expect(read([xml.slice(0, cut), xml.slice(cut)]).titles).toEqual([
                title,
                'Next',
            ]);
        }
        expect(read([...xml]).titles).toEqual([title, 'Next']);
    });

    it('counts no fault in a sound guide', () => {
        expect(read([guide('Caf&#233; &amp; <![CDATA[a & b]]>')]).faults).toBe(
            0
        );
        expect(read([guide('Tom<br/><i>Jerry</i>')]).faults).toBe(0);
        expect(read([guide('a &unknown; b')]).faults).toBe(1);
        expect(read([guide('Tom & Jerry \u0001')]).faults).toBe(1);
    });

    it('keeps the channel of a programme and its logo under a bare « & »', () => {
        const id = 'A&E & co';
        const icon = '<icon src="http://x.test/i.png?a=1&b=2&copy=3"/>';
        const { channels, programs } = read([
            guide('One', { id }).replace('</channel>', `${icon}</channel>`),
        ]);

        expect(channels[0].id).toBe(id);
        expect(channels[0].icon[0].src).toBe(
            'http://x.test/i.png?a=1&b=2&copy=3'
        );
        expect(programs.map((program) => program.channel)).toEqual([id, id]);
    });
});

describe('StreamingEpgParser, what a guide must still be', () => {
    it('loses a bare « < » and the character after it, not the guide', () => {
        expect(read([guide('I <3 you')]).titles).toEqual(['I  you', 'Next']);
    });

    // The parser then fails at every character, to the end of the guide.
    it.each([['a broken declaration', '<!broken >', 'incorrect syntax']])(
        'still refuses a guide with %s',
        (_what, after, message) => {
            expect(() => read([guide('Tom & Jerry', { after })])).toThrow(
                message
            );
        }
    );

    // What it read would replace the guide already in the database.
    it.each([
        ['between programmes', { end: '' }, 'unclosed tag: tv'],
        ['inside a tag', { end: '<programme sta' }, 'unclosed tag: tv'],
        ['inside an entity', { end: '<url>a&am' }, 'unclosed tag: url'],
    ])('still refuses a guide cut %s', (_what, options, message) => {
        expect(() => read([guide('Tom & Jerry', options)])).toThrow(message);
    });

    it('still refuses what is not a guide', () => {
        expect(() => read([''])).toThrow('root element');
        expect(() => read(['{"error":"not found"}'])).toThrow('root node');
        expect(() =>
            read([
                '<!DOCTYPE html><html><head><meta charset=utf-8></head><body><p>Not found<br></body></html>',
            ])
        ).toThrow('unquoted attribute value');
    });

    it.each([
        ['an answer in JSON', '{"error":"not found"}'],
        ['a file of zeros', '\u0000\u0000\u0000'],
        ['zeros after a blank line', `\n${String.fromCharCode(0)}`],
    ])('refuses %s at its first character', (_what, text) => {
        const parser = new StreamingEpgParser(
            () => undefined,
            () => undefined,
            () => undefined
        );

        expect(() => parser.write(text)).toThrow('root node');
    });
});

// 3R-GUIDE-FAUTES-EN-RAFALE-MESURE-F4
describe('StreamingEpgParser, the characters XML forbids', () => {
    const ZERO = String.fromCharCode(0);
    const ZEROS = ZERO.repeat(70);
    const SOUND = guide('Tom &amp; Jerry');

    afterEach(() => jest.restoreAllMocks());

    it.each([
        ['after its end', [SOUND + ZEROS]],
        ['after its end, in chunks of their own', [SOUND, ZEROS, `${ZEROS}\n`]],
        ['before its end', [SOUND.replace('</tv>', `${ZEROS}</tv>`)]],
        ['in a tag', [SOUND.replace('<title', `<ti${ZERO}tle`)]],
        ['in its last tag', [SOUND.replace('</tv>', `</t${ZERO}v>`)]],
        ['in an entity', [SOUND.replace('&amp;', `&a${ZERO}mp;`)]],
    ])('reads a guide with zeros %s as a sound one', (_where, chunks) => {
        const { channels, programs, faults } = read(chunks);
        const sound = read([SOUND]);

        expect(programs).toEqual(sound.programs);
        expect(channels).toEqual(sound.channels);
        expect(faults).toBe(chunks.join('').split(ZERO).length - 1);
        expect(read([...chunks.join('')]).programs).toEqual(sound.programs);
    });

    it('still refuses a guide cut on its way, then zeros', () => {
        const cut = SOUND.slice(0, -'</tv>'.length);

        expect(() => read([cut + ZEROS])).toThrow('unclosed tag: tv');
        expect(() => read([cut, ZEROS])).toThrow('unclosed tag: tv');
    });

    // It makes an error of each: a second for 200 000 of them.
    it('keeps them from the parser', () => {
        const fail = jest.spyOn(SaxesParser.prototype, 'fail');
        const title = `O${String.fromCharCode(1).repeat(1000)}ne`;
        const { titles, faults } = read([guide(title)]);

        expect(titles).toEqual(['One', 'Next']);
        expect(faults).toBe(1000);
        expect(fail).not.toHaveBeenCalled();
        read([guide('a &unknown; b')]);
        expect(fail).toHaveBeenCalledTimes(1);
    });
});

// C583 A: the old Aurora read them all, and kept the piece of a guide cut on
// its way; here the whole guide is read, and a piece is still refused.
describe('StreamingEpgParser, a guide with broken tags', () => {
    const SOUND = guide('One');
    // [what it is, the guide]
    const BROKEN: [string, string][] = [
        ['a tag never closed', guide('One', { after: '<broken>' })],
        ['a tag never closed in a programme', SOUND.replace('</desc>', '')],
        [
            'a tag closed under another name',
            SOUND.replace('</desc>', '</dessc>'),
        ],
        [
            'a tag closed under another name, then its own',
            SOUND.replace('</desc>', '</dessc></desc>'),
        ],
        ['a tag closed twice', SOUND.replace('</desc>', '</desc></desc>')],
        ['a programme closed twice', guide('One', { after: '</programme>' })],
        ['an empty closing tag', guide('One', { after: '</>' })],
        ['an attribute without quotes', guide('One', { after: '<a b=1/>' })],
        ['an attribute without a value', SOUND.replace('<desc>', '<desc new>')],
        ['two attributes glued', SOUND.replace('" stop=', '"stop=')],
        [
            'an attribute twice',
            SOUND.replace('<title lang="fr">', '<title lang="fr" lang="fr">'),
        ],
        // 3R-GUIDE-GUILLEMET-JAMAIS-FERME-REFUSE-F4
        [
            'a quote never closed between programmes',
            guide('One', { after: '<a b="1 c="2"/>' }),
        ],
        ['a quote too many', SOUND.replace('lang="fr"', 'lang="fr""')],
        ['a semicolon in a tag', SOUND.replace('lang="fr"', 'lang="fr";')],
        [
            'a semicolon after the name of a tag',
            SOUND.replace('<title ', '<title; '),
        ],
        ['a slash in a tag', SOUND.replace('lang="fr"', '/ lang="fr"')],
        ['a quote in a closing tag', SOUND.replace('</title>', '</title ">')],
        ['a blank line before the header', `\n${SOUND}`],
        [
            'a header in capitals after the start',
            guide('One', { after: '<?XML version="1.0"?>' }),
        ],
        [
            'a doctype after the start',
            guide('One', { after: '<!DOCTYPE tv SYSTEM "xmltv.dtd">' }),
        ],
        ['« -- » in a comment', guide('One', { after: '<!-- a -- b -->' })],
        [
            'text stranded by a programme closed twice',
            guide('One', { after: '</programme><a/>stranded' }),
        ],
        // 3R-GUIDE-TEXTE-BALISE-DEDANS-PERDU-F4
        ['a title never closed', SOUND.replace('</title>', '')],
        [
            'a title never closed before a subtitle',
            SOUND.replace('</title>', '<sub-title>Sub</sub-title>'),
        ],
        ['a line break never closed in a title', guide('One<br>')],
        [
            'a paragraph never closed in a summary',
            SOUND.replace('Summary', '<p>Summary'),
        ],
        // 3R-GUIDE-EMISSION-JAMAIS-FERMEE-PERDUE-F4
        ['a programme never closed', SOUND.replace('</programme>', '')],
        ['no programme closed', SOUND.replace(/<\/programme>/g, '')],
        ['a channel never closed', SOUND.replace('</channel>', '')],
        // 3R-GUIDE-FERMETURE-SEULE-COUPE-EMISSION-F4
        [
            'a line break only closed in a summary',
            SOUND.replace('Summary', 'Summary</br>'),
        ],
        [
            'markup closed in capitals',
            SOUND.replace('Summary', '<i>Summary</I>'),
        ],
        [
            'an empty closing tag in a summary',
            SOUND.replace('Summary', 'Summary</>'),
        ],
        [
            'a closing tag of the guide alone in a programme',
            SOUND.replace('<title', '</url><title'),
        ],
    ];
    let sound: ReturnType<typeof read>;
    beforeEach(() => {
        sound = read([SOUND]);
    });

    it.each(BROKEN)('reads a guide with %s as a sound one', (_what, xml) => {
        const { channels, programs, stats, faults } = read([xml]);

        expect(xml).not.toBe(SOUND);
        expect(programs).toEqual(sound.programs);
        expect(channels).toEqual(sound.channels);
        expect(stats).toEqual({ totalChannels: 1, totalPrograms: 2 });
        expect(faults).toBeGreaterThan(0);
    });

    it.each(BROKEN)(
        'reads a guide with %s cut at every place',
        (_what, xml) => {
            for (let cut = 1; cut < xml.length; cut++) {
                expect(
                    read([xml.slice(0, cut), xml.slice(cut)]).programs
                ).toEqual(sound.programs);
            }
            expect(read([...xml, '\n', ' \n']).programs).toEqual(
                sound.programs
            );
        }
    );

    // What it read would replace the guide already in the database.
    it.each(BROKEN)(
        'refuses a guide with %s that stops before its end',
        (_what, xml) => {
            for (let cut = 0; cut < xml.length; cut++) {
                expect(() => read([xml.slice(0, cut)])).toThrow();
            }
        }
    );

    // 3R-GUIDE-GUILLEMET-JAMAIS-FERME-REFUSE-F4: the value then holds what
    // follows it, up to the next quote. The old Aurora read such a guide too,
    // less that programme.
    describe('a quote never closed', () => {
        const programme = (hour: number, title: string, desc: string) =>
            `<programme start="202612192${hour}0000 +0100" stop="202612192${hour}3000 +0100" channel="a">` +
            `<title lang="fr">${title}</title><desc lang="fr">${desc}</desc></programme>`;
        const THREE =
            '<tv><channel id="a"><display-name lang="fr">A</display-name></channel>' +
            '<channel id="b"><display-name>B</display-name></channel>' +
            programme(0, 'Un', 'Premier') +
            programme(1, 'Deux', 'Second') +
            programme(2, 'Trois', 'Dernier') +
            '</tv>';
        const UN = ['Un', 'Premier'];
        const DEUX = ['Deux', 'Second'];
        const TROIS = ['Trois', 'Dernier'];
        const read3 = (chunks: string[]) =>
            read(chunks).programs.map(({ title, desc }) => [
                title[0].value,
                desc[0]?.value,
            ]);
        // [where, what is written there, what is there, what is read]
        const UNCLOSED: [string, string, string, (string | undefined)[][]][] = [
            ['a start', '210000 +0100"', '210000 +0100', [UN, TROIS]],
            ['a stop', '213000 +0100"', '213000 +0100', [UN, TROIS]],
            [
                'a channel',
                'a"><title lang="fr">Deux',
                'a><title lang="fr">Deux',
                [UN, TROIS],
            ],
            ['a title', 'fr">Deux', 'fr>Deux', [UN, TROIS]],
            // It holds the start of the third one.
            ['a summary', 'fr">Second', 'fr>Second', [UN, ['Deux', undefined]]],
            ['the last title', 'fr">Trois', 'fr>Trois', [UN, DEUX]],
            [
                'the last summary',
                'fr">Dernier',
                'fr>Dernier',
                [UN, DEUX, ['Trois', undefined]],
            ],
            [
                'the last summary, before a quoted word',
                'fr">Dernier',
                'fr>Le "dernier" mot',
                [UN, DEUX, ['Trois', undefined]],
            ],
            [
                'the last summary, with the other quotes',
                'lang="fr">Dernier',
                "lang='fr>Dernier",
                [UN, DEUX, ['Trois', undefined]],
            ],
            [
                'markup in a title',
                'Deux',
                'Deux <a href="x>ici</a>',
                [UN, ['Deux', undefined], TROIS],
            ],
            [
                'markup at the start of a title',
                'Deux',
                '<a href="x>Deux</a>',
                [UN, TROIS],
            ],
        ];

        it.each(UNCLOSED)(
            'costs at most what %s holds',
            (_where, sound, broken, left) => {
                const xml = THREE.replace(sound, broken);

                expect(xml).not.toBe(THREE);
                expect(read3([xml])).toEqual(left);
                expect(read([xml]).channels).toEqual(read([THREE]).channels);
                expect(read([xml]).faults).toBeGreaterThan(0);
                for (let cut = 1; cut < xml.length; cut++) {
                    expect(read3([xml.slice(0, cut), xml.slice(cut)])).toEqual(
                        left
                    );
                    expect(() => read([xml.slice(0, cut)])).toThrow();
                }
            }
        );

        // The tag read holds the next one's start in place of its own.
        it('loses the programme it runs into, without a quote between', () => {
            const bare = THREE.replace(/ lang="fr"/g, '');
            const xml = bare.replace('channel="a">', 'channel="a>');

            expect(read3([bare])).toEqual([UN, DEUX, TROIS]);
            expect(xml).not.toBe(bare);
            expect(read3([xml])).toEqual([TROIS]);
            for (let cut = 1; cut < xml.length; cut++) {
                expect(read3([xml.slice(0, cut), xml.slice(cut)])).toEqual([
                    TROIS,
                ]);
                expect(() => read([xml.slice(0, cut)])).toThrow();
            }
        });

        it('keeps a programme whose values are given twice', () => {
            const twice = 'lang="fr" lang="fr">Un';
            const xml = THREE.replace('lang="fr">Un', twice);

            expect(read3([xml])).toEqual([UN, DEUX, TROIS]);
            // Nor is the tag after it suspect.
            expect(
                read3([
                    xml.replace('lang="fr">Premier', 'lang="fr"n="1">Premier'),
                ])
            ).toEqual([UN, DEUX, TROIS]);
        });

        // A generator at fault: no closing quote anywhere.
        it('makes up no channel when every id lacks its closing quote', () => {
            const broken = (xml: string) =>
                xml.replace(/<channel id="(\w)"/g, '<channel id="$1');
            const bare = THREE.replace(/ lang="fr"/g, '');
            const { channels, programs } = read([broken(bare)]);

            expect(channels).toEqual([
                { id: 'a', displayName: [], icon: [], url: [] },
            ]);
            expect(programs).toEqual(read([bare]).programs);
            expect(read([broken(THREE)]).channels.map(({ id }) => id)).toEqual([
                'a',
                'b',
            ]);
        });

        it('keeps a channel by its id, for its programmes', () => {
            const { channels, programs } = read([
                THREE.replace('<channel id="a">', '<channel id="a>'),
            ]);

            expect(channels).toEqual([
                { id: 'a', displayName: [], icon: [], url: [] },
                read([THREE]).channels[1],
            ]);
            expect(programs).toEqual(read([THREE]).programs);
            expect(
                read([
                    THREE.replace('<channel id="a">', '<channel n="1 id="a">'),
                ]).channels
            ).toEqual([read([THREE]).channels[1]]);
        });

        it('adds nothing to what comes before, not closed either', () => {
            const before = '<channel id="z"><display-name>Z';
            const { channels, programs } = read([
                THREE.replace('<channel id="a">', before + '<channel id="a>')
                    .replace('</programme>', '')
                    .replace('210000 +0100"', '210000 +0100'),
            ]);
            const sound3 = read([THREE]);

            expect(channels.map(({ id }) => id)).toEqual(['z', 'a', 'b']);
            expect(channels[0].displayName).toEqual([{ lang: '', value: 'Z' }]);
            expect(programs).toEqual([sound3.programs[0], sound3.programs[2]]);
        });

        it('reads two guides end to end, the second one broken', () => {
            const broken = THREE.replace('fr">Dernier', 'fr>Dernier');

            expect(read3([THREE + broken])).toEqual([
                ...[UN, DEUX, TROIS],
                ...[UN, DEUX, ['Trois', undefined]],
            ]);
        });

        it('reads past the last quote of what follows a whole guide', () => {
            const rest =
                '<programme channel="a"><title lang="fr>X</title></tv>';

            expect(read3([THREE + rest])).toEqual([UN, DEUX, TROIS]);
        });

        it('refuses a guide that loses more programmes than it keeps', () => {
            const broken = (xml: string) =>
                xml.replace(/lang="fr">(?=[UDT])/g, 'lang="fr>');

            expect(() => read([broken(THREE)])).toThrow('between attributes');
            expect(() =>
                read([guide('One').replace(/channel="a"/g, 'channel="a')])
            ).toThrow('between attributes');
            // The parser itself says nothing of this one.
            expect(() =>
                read([
                    '<tv><programme channel="a"><title lang="fr>Un</title></tv>',
                ])
            ).toThrow('a quote is never closed');
        });

        it('refuses a guide that loses too much in one value', () => {
            const long = (length: number) =>
                THREE.replace(
                    'lang="fr">Dernier',
                    'lang="fr>' + 'x'.repeat(length)
                );

            expect(read3([long(60_000)])).toHaveLength(3);
            expect(() => read([long(70_000)])).toThrow(
                'a quote is never closed'
            );
        });

        it.each([
            ['a comment', '<!-- '],
            ['a CDATA section', '<![CDATA['],
            ['a doctype', '<!DOCTYPE tv "'],
        ])('still refuses a guide whose end is in %s', (_what, open) => {
            const xml = THREE.replace('<title lang="fr">Trois', open);

            expect(() => read([xml])).toThrow('unclosed tag: programme');
            expect(() =>
                read([xml.replace('</desc>', '</desc></br>')])
            ).toThrow();
        });

        it('reads a value whose opening quote is missing', () => {
            const xml = THREE.replace(
                'channel="a"><title lang="fr">Deux',
                'channel=a"><title lang=fr">Deux'
            ).replace('<channel id="b">', "<channel id=b'>");
            const icons = (src: string) =>
                read([THREE.replace('</desc>', `</desc><icon src=${src}/>`)])
                    .programs;

            expect(read([xml]).programs).toEqual(read([THREE]).programs);
            expect(read([xml]).channels).toEqual(read([THREE]).channels);
            expect(icons('http://x.test/i"')).toEqual(
                icons('"http://x.test/i"')
            );
            expect(
                read3([THREE.replace('Deux', 'Deux <a href=x y">ici</a>')])
            ).toEqual([UN, ['Deux ici', 'Second'], TROIS]);
        });

        it('keeps a quote at the end of a value that has its own', () => {
            const size = '<episode-num system="12&quot;">1</episode-num>';

            // Nor does the tag before it, without its quotes, take it away.
            for (const before of ['', '<a b=1/>']) {
                expect(
                    read([THREE.replace('</desc>', `</desc>${before}${size}`)])
                        .programs[0].episodeNum
                ).toEqual([{ system: '12"', value: '1' }]);
            }
        });

        // Read without its offset, it would be shown at a wrong time.
        it('loses a programme whose start has no opening quote', () => {
            const xml = THREE.replace(
                'start="20261219210000',
                'start=20261219210000'
            );

            expect(xml).not.toBe(THREE);
            expect(read3([xml])).toEqual([UN, TROIS]);
        });

        it('keeps a value with a « > », all its quotes there', () => {
            const icon = '<icon src="http://x.test/?a>b"/>';
            const { programs } = read([
                // A fault before it leaves no doubt on it.
                THREE.replace('"fr">Premier', '"fr";>Premier').replace(
                    '<title lang="fr">Deux',
                    `${icon}<title lang="fr">Deux`
                ),
            ]);

            expect(programs).toHaveLength(3);
            expect(programs[1].icon[0].src).toBe('http://x.test/?a>b');
        });
    });

    // The parser sees nothing wrong at the end of this one: `</tv>` tells.
    it('refuses a guide cut between two programmes after a tag closed twice', () => {
        const cut = guide('One', { after: '</programme>', end: '' });

        expect(() => read([cut])).toThrow('unexpected close tag');
        expect(() => read([cut, '\n'])).toThrow('unexpected close tag');
        expect(read([cut, '</tv>\n']).titles).toEqual(['One', 'Next']);
    });

    // 3R-GUIDE-TEXTE-BALISE-DEDANS-PERDU-F4: a tag in a title cost the text
    // before it. The old Aurora kept it, ran « Tom<br>Jerry » together and
    // left two blanks in « Tom <br> Jerry ».
    it('keeps the text around a line break never closed', () => {
        const xml = guide('Tom <br> Jerry');
        const { titles, programs, faults } = read([xml]);

        expect(titles).toEqual(['Tom Jerry', 'Next']);
        expect(read([guide('Tom<br>Jerry')]).titles).toEqual([
            'Tom Jerry',
            'Next',
        ]);
        expect(programs[0].desc).toEqual([{ lang: '', value: 'Summary' }]);
        expect(faults).toBeGreaterThan(0);
        for (let cut = 1; cut < xml.length; cut++) {
            expect(read([xml.slice(0, cut), xml.slice(cut)]).titles).toEqual(
                titles
            );
        }
        expect(() => read([xml.slice(0, -'</tv>'.length)])).toThrow(
            'unclosed tag: tv'
        );
    });

    // 3R-GUIDE-FERMETURE-SEULE-COUPE-EMISSION-F4: at a closing tag that closes
    // nothing, the parser closes them all. The old Aurora then lost the end of
    // the title and the rest of the programme.
    it('keeps the text and the programme around a closing tag alone', () => {
        const xml = guide('Tom </br> Jerry').replace(
            '<desc>Summary</desc>',
            '<desc>A <i>cat</I>, a mouse</desc></desc><category>Kids</category>'
        );
        const { titles, programs } = read([xml]);

        expect(titles).toEqual(['Tom Jerry', 'Next']);
        expect(programs[0].desc).toEqual([
            { lang: '', value: 'A cat, a mouse' },
        ]);
        expect(programs[0].category).toEqual([{ lang: '', value: 'Kids' }]);
        expect(read([guide('Tom</br>Jerry')]).titles[0]).toBe('Tom Jerry');
        expect(read([guide('Tom</i>Jerry')]).titles[0]).toBe('TomJerry');
        expect(
            read([guide('A</x>').replace('Summary', '&lt;/title&gt; b')])
                .programs[0].desc[0].value
        ).toBe('</title> b');
        for (let cut = 1; cut < xml.length; cut++) {
            expect(read([xml.slice(0, cut), xml.slice(cut)]).programs).toEqual(
                programs
            );
        }
    });

    it('reads a channel after a programme never closed', () => {
        const late = '<channel id="z"><display-name>Z</display-name></channel>';
        const { channels, programs } = read([
            SOUND.replace('</programme>', late),
        ]);

        expect(programs).toEqual(sound.programs);
        expect(channels.map(({ id }) => id)).toEqual(['a', 'z']);
    });

    // As it always was: the base then passes over it.
    it('keeps a channel without an id', () => {
        const { channels } = read([
            SOUND.replace('<channel id="a">', '<channel>'),
        ]);

        expect(channels).toEqual([{ ...sound.channels[0], id: '' }]);
    });

    // The parser runs the two names together: « titledesc ».
    it.each([
        ['a title', '</title><desc>', ['One', undefined], true],
        ['a summary', '</desc></programme>', ['One', 'Summary'], true],
        ['a programme', '</programme><programme', ['One', 'Summary'], false],
    ])(
        'ends %s whose closing tag runs into the next',
        (_what, tags, first, next) => {
            const xml = SOUND.replace(tags, tags.replace('>', ''));
            const { programs } = read([xml]);

            expect(xml).not.toBe(SOUND);
            expect([
                programs[0].title[0].value,
                programs[0].desc[0]?.value,
            ]).toEqual(first);
            expect(programs.slice(1)).toEqual(next ? [sound.programs[1]] : []);
        }
    );

    it('closes markup in the text being read only', () => {
        const xml = guide('One').replace(
            'One</title><desc>Summary',
            '<b>One<desc>A</b> cat'
        );

        expect(read([xml]).programs[0]).toMatchObject({
            title: [{ lang: 'fr', value: 'One' }],
            desc: [{ lang: '', value: 'A cat' }],
        });
    });

    // The app shows the first one.
    it.each([
        ['under another name', '</titel>'],
        ['never', ''],
        ['never, as the markup in it', '<b></titel>'],
    ])('keeps two titles in their order, the first closed %s', (_how, end) => {
        const { programs } = read([
            SOUND.replace('</title>', `${end}<title lang="en">Two</title>`),
        ]);

        expect(programs[0].title).toEqual([
            { lang: 'fr', value: 'One' },
            { lang: 'en', value: 'Two' },
        ]);
        expect(programs[0].desc).toEqual(sound.programs[0].desc);
        expect(programs[1]).toEqual(sound.programs[1]);
    });

    it('keeps an age never closed from the stars after it', () => {
        const { programs } = read([
            SOUND.replace(
                '</desc>',
                '</desc><rating system="CSA"><value>-10</value></ratng>' +
                    '<star-rating><value>7/10</value></star-rating>'
            ),
        ]);

        expect(programs[0].rating).toEqual([{ system: 'CSA', value: '-10' }]);
    });

    it.each([
        ['a channel', '<channel>A</channel>'],
        ['a guide', '<tv>A</tv>'],
        ['the end of a guide', '</tv>'],
    ])('goes on with a programme after %s in it', (_what, inside) => {
        for (const xml of [
            SOUND.replace('<desc>', `${inside}<desc>`),
            SOUND.replace('Summary', `Sum${inside}mary`),
        ]) {
            expect(read([xml]).programs).toEqual(sound.programs);
            expect(read([xml]).channels).toEqual(sound.channels);
        }
    });

    it('refuses a guide cut after a `</tv>` that is not its end', () => {
        const stray = SOUND.replace('Summary', 'Sum</tv>mary');
        const inner = SOUND.replace('</title>', '</titl><tv>b</tv></title>');

        for (let cut = stray.indexOf('mary') + 1; cut < stray.length; cut++) {
            expect(() => read([stray.slice(0, cut)])).toThrow();
        }
        for (let cut = 1; cut < inner.length; cut++) {
            expect(() => read([inner.slice(0, cut)])).toThrow();
        }
    });

    // 3R-GUIDE-EMISSION-JAMAIS-FERMEE-PERDUE-F4: only the last programme was
    // left of such a guide, and it replaced the whole of the one before.
    it('keeps each text in its own programme when none is closed', () => {
        const { programs, stats } = read([
            '<tv><channel id="a"><display-name>One' +
                '<channel id="b"><display-name>Two' +
                '<programme channel="a"><title>Un<desc>Premier' +
                '<programme channel="b"><title>Deux' +
                '<programme channel="a"><title>Trois<desc>Dernier</tv>',
        ]);

        expect(
            programs.map(({ channel, title, desc }) => [
                channel,
                title[0].value,
                desc[0]?.value,
            ])
        ).toEqual([
            ['a', 'Un', 'Premier'],
            ['b', 'Deux', undefined],
            ['a', 'Trois', 'Dernier'],
        ]);
        expect(stats).toEqual({ totalChannels: 2, totalPrograms: 3 });
    });

    it('keeps every text of a channel and of a programme around markup', () => {
        const { channels, programs, faults } = read([
            '<?xml version="1.0" encoding="UTF-8"?><tv>' +
                '<channel id="a"><display-name lang="fr">One <b>HD</b></display-name>' +
                '<url>http://x.test/<wbr/>one</url></channel>' +
                '<programme start="20261219200000 +0100" stop="20261219210000 +0100" channel="a">' +
                '<title lang="fr">Tom <i lang="en">and</i> Jerry</title>' +
                '<desc lang="en">A cat.<br/>A mouse.</desc>' +
                '<category lang="en">Kids<br/>Cartoon</category>' +
                '<date>2026<b>1219</b></date>' +
                '<episode-num system="onscreen">S1 <b>E2</b></episode-num>' +
                '<rating system="CSA"><value><b>-10</b></value></rating>' +
                '<star-rating><value>7/10</value></star-rating>' +
                '</programme></tv>',
        ]);

        expect(channels[0].displayName).toEqual([
            { lang: 'fr', value: 'One HD' },
        ]);
        expect(channels[0].url).toEqual(['http://x.test/one']);
        expect(programs[0]).toMatchObject({
            title: [{ lang: 'fr', value: 'Tom and Jerry' }],
            desc: [{ lang: 'en', value: 'A cat. A mouse.' }],
            category: [{ lang: 'en', value: 'Kids Cartoon' }],
            date: '20261219',
            episodeNum: [{ system: 'onscreen', value: 'S1 E2' }],
            rating: [{ system: 'CSA', value: '-10' }],
        });
        expect(faults).toBe(0);
    });

    it('adds no text to a tag that keeps none', () => {
        const xml = guide('One', { after: 'loose <b>stray</b>' }).replace(
            '<desc>',
            'loose <sub-title>Sub <i>title</i></sub-title><i>stray</i><desc>'
        );

        expect(read([xml]).programs).toEqual(sound.programs);
    });

    it.each([
        ['a CDATA section after it', '$&<![CDATA[stray]]>'],
        ['a closing tag alone after it', '</url>$&</url>stray'],
        ['markup around it', '<b>$&</b>stray'],
        ['markup left open in it', '<title lang="fr"><b>One</title>stray'],
    ])('adds no text to a title already closed, with %s', (_what, written) => {
        const title = '<title lang="fr">One</title>';

        expect(read([SOUND.replace(title, written)]).programs).toEqual(
            sound.programs
        );
    });

    it('reads two guides end to end, unless the second one is cut', () => {
        const two = guide('One') + guide('Two', { id: 'b' });
        const { channels, titles, faults } = read([two]);

        expect(titles).toEqual(['One', 'Next', 'Two', 'Next']);
        expect(channels.map((channel) => channel.id)).toEqual(['a', 'b']);
        expect(faults).toBeGreaterThan(0);
        expect(() => read([two.slice(0, -'</tv>'.length)])).toThrow(
            'unclosed tag: tv'
        );
    });
});
