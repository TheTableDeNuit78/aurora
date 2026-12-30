package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;

/** A piece of a Matroska film: a number, a size, then what it holds. */
final class Matroska {

    static final long UNKNOWN = Long.MAX_VALUE;

    final int id;
    final int start;
    final int sizeAt;
    final int body;
    final long end;
    /** False: not Matroska, or broken. */
    final boolean valid;

    private Matroska(int id, int start, int sizeAt, int body, long end, boolean valid) {
        this.id = id;
        this.start = start;
        this.sizeAt = sizeAt;
        this.body = body;
        this.end = end;
        this.valid = valid;
    }

    /** @return null when its head is not all there. */
    static Matroska at(byte[] film, int start, int read) {
        if (start >= read) return null;
        int sizeAt = start + width(film[start]);
        if (sizeAt - start > 4) return new Matroska(0, start, start, start, start, false);
        if (sizeAt >= read) return null;
        int width = width(film[sizeAt]);
        int body = sizeAt + width;
        if (width > 8) return new Matroska(0, start, start, start, start, false);
        if (body > read) return null;
        int id = 0;
        for (int i = start; i < sizeAt; i++) id = id << 8 | film[i] & 0xFF;
        long size = film[sizeAt] & 0xFF >> width;
        for (int i = sizeAt + 1; i < body; i++) size = size << 8 | film[i] & 0xFF;
        boolean unknown = size == (1L << 7 * width) - 1;
        return new Matroska(id, start, sizeAt, body, unknown ? UNKNOWN : body + size, true);
    }

    /** The piece at {@code at} inside this one; null when it is not whole there. */
    Matroska inside(byte[] film, long at) {
        Matroska part = at(film, (int) at, (int) end);
        return part == null || !part.valid || part.end > end ? null : part;
    }

    int length() {
        return (int) end - body;
    }

    /** 1 to 8, by the first bit set; 9: none. */
    static int width(byte first) {
        return Integer.numberOfLeadingZeros(first & 0xFF) - 23;
    }

    /** A whole number, on as many bytes as it takes there. */
    static long value(byte[] film, int at, int length) {
        long value = 0;
        for (int i = at; i < at + length; i++) value = value << 8 | film[i] & 0xFF;
        return value;
    }

    static void number(ByteArrayOutputStream out, int id) {
        for (int shift = 24; shift >= 0; shift -= 8) if (id >>> shift != 0) out.write(id >>> shift);
    }

    /** As wide as it was, or wider if it no longer fits. */
    static void size(ByteArrayOutputStream out, long size, int width) {
        while (size >= (1L << 7 * width) - 1) width++;
        for (int i = width - 1; i >= 0; i--) out.write((int) (size >> 8 * i) | (i == width - 1 ? 0x80 >> width - 1 : 0));
    }
}
