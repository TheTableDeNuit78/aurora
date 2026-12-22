/** A channel and a programme, as an XMLTV guide gives them. */

export interface ParsedTextValue {
    lang: string;
    value: string;
}

export interface ParsedIcon {
    src: string;
    width?: number;
    height?: number;
}

export interface ParsedRating {
    system: string;
    value: string;
}

export interface ParsedEpisodeNum {
    system: string;
    value: string;
}

export interface ParsedChannel {
    id: string;
    displayName: ParsedTextValue[];
    icon: ParsedIcon[];
    url: string[];
}

export interface ParsedProgram {
    start: string;
    stop: string;
    channel: string;
    title: ParsedTextValue[];
    desc: ParsedTextValue[];
    category: ParsedTextValue[];
    date: string;
    episodeNum: ParsedEpisodeNum[];
    icon: ParsedIcon[];
    rating: ParsedRating[];
}
