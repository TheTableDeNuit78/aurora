package fr.aurora.telephone.decodertest;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.ForwardingExtractor;
import androidx.media3.extractor.ForwardingExtractorOutput;
import androidx.media3.extractor.SeekMap;

/**
 * A film its provider only sends whole: nothing jumps in it, as in the page. Media3 would jump, get the film from its
 * start, and throw away all that comes before: gigabytes, for a wait nobody explains.
 */
@UnstableApi
final class WholeFilmExtractor extends ForwardingExtractor {

    WholeFilmExtractor(Extractor extractor) {
        super(extractor);
    }

    @Override
    public void init(ExtractorOutput output) {
        super.init(new ForwardingExtractorOutput(output) {
            @Override
            public void seekMap(SeekMap seekMap) {
                super.seekMap(new SeekMap.Unseekable(seekMap.getDurationUs()));
            }
        });
    }
}
