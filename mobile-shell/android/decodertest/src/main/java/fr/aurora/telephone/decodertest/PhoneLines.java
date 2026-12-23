package fr.aurora.telephone.decodertest;

import android.graphics.Typeface;
import android.text.Spanned;
import android.text.style.CharacterStyle;
import android.text.style.StyleSpan;
import android.text.style.UnderlineSpan;

import androidx.media3.common.text.Cue;
import androidx.media3.common.util.UnstableApi;

import java.util.ArrayList;
import java.util.List;

/** The lines on now, as the page reads them: WebVTT's own words, `<i>`, `<b>` and `<u>`, and no other tag. */
@UnstableApi
final class PhoneLines {

    private PhoneLines() {
    }

    static List<String> of(List<Cue> cues) {
        List<String> out = new ArrayList<>();
        for (Cue cue : cues) if (cue.text != null) out.add(line(cue.text));
        return out;
    }

    private static String line(CharSequence text) {
        if (!(text instanceof Spanned)) return plain(text);
        Spanned styled = (Spanned) text;
        StringBuilder out = new StringBuilder();
        int end = styled.length();
        for (int from = 0, to; from < end; from = to) {
            to = styled.nextSpanTransition(from, end, CharacterStyle.class);
            int style = Typeface.NORMAL;
            for (StyleSpan span : styled.getSpans(from, to, StyleSpan.class)) style |= span.getStyle();
            String part = plain(styled.subSequence(from, to));
            if (styled.getSpans(from, to, UnderlineSpan.class).length > 0) part = "<u>" + part + "</u>";
            if ((style & Typeface.BOLD) != 0) part = "<b>" + part + "</b>";
            if ((style & Typeface.ITALIC) != 0) part = "<i>" + part + "</i>";
            out.append(part);
        }
        return out.toString();
    }

    private static String plain(CharSequence text) {
        return text.toString().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
