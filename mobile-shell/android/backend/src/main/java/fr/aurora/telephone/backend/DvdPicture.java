package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * One of a DVD's subtitles (VobSub), read as the PC reads it ({@code audio-relay-picture-dvd.ts}): a packet holds a
 * whole picture of four colours and its orders, which say when it shows and goes, which of the disc's sixteen colours
 * it takes, how clear each is, and where it is.
 */
final class DvdPicture {

    /** The orders' clock: 1024 ticks of 1/90000 s. */
    private static final double ORDER_SECONDS = 1024 / 90000.0;
    /** Without the disc's colours: body, outline and the shade between. */
    private static final int[] PLAIN = {0x000000, 0xFFFFFF, 0x000000, 0x808080};
    /** No subtitle is larger; a damaged size would ask for gigabytes. */
    private static final int MAX_SIDE = 8192;
    private static final int MAX_PIXELS = 4096 * 2304;
    private static final Pattern SIZE = Pattern.compile("^size:\\s*(\\d{2,5})x(\\d{2,5})", Pattern.MULTILINE);
    private static final Pattern PALETTE = Pattern.compile("^palette:\\s*(.+)$", Pattern.MULTILINE);
    /** The bytes that follow each order, by its number. */
    private static final int[] ORDER_BYTES = {0, 0, 0, 2, 2, 6, 4};

    /** What the track says of all its pictures: {@code size: 720x576}, {@code palette: 000000, f0f0f0, …}. */
    static final class Disc {
        final int width;
        final int height;
        /** Sixteen, or null when they are not given. */
        private final int[] colours;

        Disc(byte[] setup) {
            String said = new String(setup, StandardCharsets.ISO_8859_1);
            Matcher size = SIZE.matcher(said);
            boolean sized = size.find();
            width = sized ? Integer.parseInt(size.group(1)) : 720;
            height = sized ? Integer.parseInt(size.group(2)) : 576;
            Matcher palette = PALETTE.matcher(said);
            String[] all = palette.find() ? palette.group(1).split(",") : new String[0];
            int[] read = new int[16];
            int count = 0;
            for (String one : all) {
                if (!one.trim().matches("[0-9a-fA-F]{6}")) continue;
                if (count < 16) read[count] = Integer.parseInt(one.trim(), 16);
                count++;
            }
            colours = count == 16 ? read : null;
        }
    }

    private final byte[] packet;
    private int start = -1;
    private int end = -1;
    private int[] colours = {0, 1, 2, 3};
    private int[] alphas = {0, 0, 0, 0};
    private int[] halves;
    int x;
    int y;
    int width;
    int height;

    private DvdPicture(byte[] packet) {
        this.packet = packet;
    }

    /** @return null when the packet holds no picture that can be seen. */
    static DvdPicture in(byte[] packet) {
        if (packet.length < 4) return null;
        DvdPicture picture = new DvdPicture(packet);
        int at = picture.two(2);
        // Each group gives where the next is; the last one gives itself.
        for (int groups = 0; groups < 64 && at + 4 <= packet.length; groups++) {
            picture.orders(at + 4, picture.two(at));
            int next = picture.two(at + 2);
            if (next <= at) break;
            at = next;
        }
        boolean drawable = picture.width > 0 && picture.height > 0 && picture.width <= MAX_SIDE && picture.height <= MAX_SIDE
            && picture.width * picture.height <= MAX_PIXELS;
        // Never a pixel to see: some discs send one to clear the screen.
        return picture.halves == null || !drawable || !picture.seen() ? null : picture;
    }

    /** From its packet's own time, when it shows. */
    double startSeconds() {
        return Math.max(start, 0) * ORDER_SECONDS;
    }

    /** From its packet's own time, when it goes; 0 when it does not say it. */
    double endSeconds() {
        return end > Math.max(start, 0) ? end * ORDER_SECONDS : 0;
    }

    private int one(int at) {
        return at < packet.length ? packet[at] & 0xFF : 0;
    }

    private int two(int at) {
        return one(at) << 8 | one(at + 1);
    }

    /** The two bytes of a colour or alpha order: values 3, 2, 1, 0. */
    private int[] four(int at) {
        return new int[] {one(at + 1) & 15, one(at + 1) >> 4, one(at) & 15, one(at) >> 4};
    }

    /** A colour can be seen already: later orders are the picture going. */
    private boolean seen() {
        return (alphas[0] | alphas[1] | alphas[2] | alphas[3]) != 0;
    }

    private void orders(int from, int date) {
        for (int at = from; at < packet.length; ) {
            int order = one(at++);
            // The end of the group (255), or an order that is not known.
            if (order >= ORDER_BYTES.length || at + ORDER_BYTES[order] > packet.length) return;
            if (order <= 1 && start < 0) start = date;
            if (order == 2 && end < 0) end = date;
            if (order == 3 && !seen()) colours = four(at);
            // A fade: the picture as it is once it shows, never as it goes.
            if (order == 4 && !seen()) alphas = four(at);
            if (order == 5 && width == 0) {
                x = two(at) >> 4;
                y = two(at + 3) >> 4;
                width = (two(at + 1) & 0xFFF) - x + 1;
                height = (two(at + 4) & 0xFFF) - y + 1;
            }
            if (order == 6 && halves == null) halves = new int[] {two(at), two(at + 2)};
            at += ORDER_BYTES[order];
        }
    }

    /** Its four colours, two bits a pixel: nothing is lost, and little is to compress. */
    byte[] png(Disc disc) {
        int row = 1 + (width + 3) / 4;
        byte[] lines = new byte[row * height];
        // The even lines, then the odd ones: each half has its own place.
        half(halves[0], lines, row, 0);
        half(halves[1], lines, row, 1);
        byte[] palette = new byte[12];
        byte[] clear = new byte[4];
        for (int i = 0; i < 4; i++) {
            int colour = disc.colours == null ? PLAIN[i] : disc.colours[colours[i]];
            for (int c = 0; c < 3; c++) palette[3 * i + c] = (byte) (colour >> 16 - 8 * c);
            clear[i] = (byte) (alphas[i] * 17);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10}, 0, 8);
        chunk(out, "IHDR", new byte[] {
            (byte) (width >> 24), (byte) (width >> 16), (byte) (width >> 8), (byte) width,
            (byte) (height >> 24), (byte) (height >> 16), (byte) (height >> 8), (byte) height,
            2, 3, 0, 0, 0});
        chunk(out, "PLTE", palette);
        chunk(out, "tRNS", clear);
        chunk(out, "IDAT", deflated(lines));
        chunk(out, "IEND", new byte[0]);
        return out.toByteArray();
    }

    /**
     * One half of the lines: runs of 1 to 4 half-bytes, the last two bits the colour, the others the length — 0 for
     * « to the end of the line ». A line starts on a whole byte.
     */
    private void half(int from, byte[] lines, int row, int firstLine) {
        int half = 2 * from;
        for (int line = firstLine; line < height; line += 2) {
            for (int at = 0; at < width; ) {
                if (half >= 2 * packet.length) return;
                int code = nibble(half++);
                // Each longer code starts with the zeros of the shorter ones.
                for (int least = 4; code < least && least <= 64; least *= 4) code = code << 4 | nibble(half++);
                int until = code >> 2 == 0 ? width : Math.min(at + (code >> 2), width);
                for (; at < until; at++) lines[line * row + 1 + (at >> 2)] |= (byte) ((code & 3) << 6 - 2 * (at & 3));
            }
            half += half & 1;
        }
    }

    private int nibble(int half) {
        return (half & 1) == 0 ? one(half >> 1) >> 4 : one(half >> 1) & 15;
    }

    private static byte[] deflated(byte[] lines) {
        Deflater deflater = new Deflater(3);
        try {
            deflater.setInput(lines);
            deflater.finish();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] piece = new byte[8192];
            while (!deflater.finished()) out.write(piece, 0, deflater.deflate(piece));
            return out.toByteArray();
        } finally {
            deflater.end();
        }
    }

    private static void chunk(ByteArrayOutputStream out, String type, byte[] data) {
        byte[] name = type.getBytes(StandardCharsets.ISO_8859_1);
        CRC32 sum = new CRC32();
        sum.update(name);
        sum.update(data);
        four(out, data.length);
        out.write(name, 0, 4);
        out.write(data, 0, data.length);
        four(out, (int) sum.getValue());
    }

    private static void four(ByteArrayOutputStream out, int value) {
        for (int shift = 24; shift >= 0; shift -= 8) out.write(value >> shift);
    }
}
