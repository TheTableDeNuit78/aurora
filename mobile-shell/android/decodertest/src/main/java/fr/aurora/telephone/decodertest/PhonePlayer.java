package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebSettings;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;

import java.util.List;
import java.util.Map;

/** Media3, set for what an IPTV provider sends. */
@UnstableApi
final class PhonePlayer {

    private PhonePlayer() {
    }

    static ExoPlayer create(Context context) {
        // The page's own identity, and a provider that sends from https to http is followed: refused by default.
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent(WebSettings.getDefaultUserAgent(context))
            .setAllowCrossProtocolRedirects(true);
        // ON: the phone's decoders first, ours only for a sound it lacks. PREFER would cost battery for nothing.
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true);
        AudioAttributes film = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        return new ExoPlayer.Builder(context, renderers)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(context, http), new Containers()))
            .setAudioAttributes(film, /* handleAudioFocus= */ true)
            .setHandleAudioBecomingNoisy(true)
            .build();
    }

    /** Every container Media3 opens, Matroska by our extractor, and .ts channels that start anywhere. */
    private static final class Containers implements ExtractorsFactory {
        private final DefaultExtractorsFactory media3 = new DefaultExtractorsFactory().setTsExtractorFlags(
            DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
                | DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES);

        @Override
        public Extractor[] createExtractors() {
            return withOurs(media3.createExtractors());
        }

        @Override
        public Extractor[] createExtractors(Uri uri, Map<String, List<String>> responseHeaders) {
            return withOurs(media3.createExtractors(uri, responseHeaders));
        }

        private static Extractor[] withOurs(Extractor[] extractors) {
            for (int i = 0; i < extractors.length; i++) {
                if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new ShortLengthMatroskaExtractor();
            }
            return extractors;
        }
    }
}
