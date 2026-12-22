/**
 * The date and time of an XMLTV guide. The norm (xmltv.dtd) wants
 * `YYYYMMDDhhmmss` « or some initial substring », then maybe a timezone — an
 * offset or a name, its own example being `200007281733 BST` — and UTC when
 * none is given. Guides also write the offset as `+01:00` or `+01`.
 */
const XMLTV_DATE =
    /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(?:(\d{2})(\d{2})?)?)?\s*([+-]\d{2}(?::?\d{2})?|[a-z]{1,4})?$/i;

/**
 * The timezone names read, in minutes from UTC: Europe's, and the North
 * American ones RFC 822 defines. A name that means several zones (IST) is not
 * here: its programmes stay out of the guide, as before, rather than being
 * shown at a wrong time.
 */
const ZONE_MINUTES: ReadonlyMap<string, number> = new Map([
    ['Z', 0],
    ['UT', 0],
    ['UTC', 0],
    ['GMT', 0],
    ['WET', 0],
    ['BST', 60],
    ['WEST', 60],
    ['CET', 60],
    ['CEST', 120],
    ['EET', 120],
    ['EEST', 180],
    ['MSK', 180],
    ['EDT', -240],
    ['EST', -300],
    ['CDT', -300],
    ['CST', -360],
    ['MDT', -360],
    ['MST', -420],
    ['PDT', -420],
    ['PST', -480],
]);

function zoneMinutes(zone: string): number | undefined {
    const offset = /^([+-])(\d{2}):?(\d{2})?$/.exec(zone);
    if (!offset) {
        return ZONE_MINUTES.get(zone.toUpperCase());
    }
    // The sign is read from the string rather than derived from the hours:
    // Math.sign(0) would silently drop the minutes of offsets like "+0030".
    const [, sign, hours, minutes = '0'] = offset;
    return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

/**
 * Parse an XMLTV datetime to an ISO string, always in UTC: the SQL queries
 * compare these strings (e.g. `lte(start, now)`), which an offset left in
 * them would falsify. A date that cannot be read comes back as it was.
 */
export function parseXmltvDate(dateStr: string): string {
    const match = XMLTV_DATE.exec(dateStr.trim());
    if (!match) return dateStr;

    const [
        ,
        year,
        month,
        day,
        hour = '00',
        minute = '00',
        second = '00',
        zone,
    ] = match;
    if (!zone) {
        return `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
    }

    const offset = zoneMinutes(zone);
    if (offset === undefined) return dateStr;
    return new Date(
        Date.UTC(
            Number(year),
            Number(month) - 1,
            Number(day),
            Number(hour),
            Number(minute) - offset,
            Number(second)
        )
    ).toISOString();
}

/** A guide of two weeks, to the minute, has 20 000: beyond, few come back. */
const MOST_DATES = 50_000;

/**
 * The dates of one guide, each read once: the same ones come back on every
 * channel, 18 000 of them for 489 000 programmes.
 */
export class XmltvDates {
    private readonly read = new Map<string, string>();

    parse(dateStr: string): string {
        const known = this.read.get(dateStr);
        if (known !== undefined) return known;
        if (this.read.size >= MOST_DATES) this.read.clear();
        // A copy: what the parser gives is a piece of the chunk it read, and
        // would keep the whole of it in memory.
        const own = Buffer.from(dateStr).toString();
        const date = parseXmltvDate(own);
        this.read.set(own, date);
        return date;
    }
}
