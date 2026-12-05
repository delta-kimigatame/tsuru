import { JPAutoPhonemizer } from "./JPAutoPhonemizer";
import { convertRomajiToHiragana } from "./romajiToHiragana";

/**
 * ローマ字の歌詞を平仮名に変換する以外は、JPAutoPhonemizerと同じ動作とする。
 * 歌詞の解釈はJPAutoPhonemizerのnormalizeLyricを通して行われるため、ここでは変換のみを定義する。
 */
export class RomajiJPAutoPhonemizer extends JPAutoPhonemizer {
  name = "phonemizer.RomajiJPAutoPhonemizer";

  protected normalizeLyric(lyric: string): string {
    return convertRomajiToHiragana(lyric);
  }
}
