import { JPCVorVCVPhonemizer } from "./JPCVorVCVPhonemizer";
import { convertRomajiToHiragana } from "./romajiToHiragana";

/**
 * ローマ字の歌詞を平仮名に変換する以外は、JPCVorVCVPhonemizerと同じ動作とする。
 * 歌詞の解釈はJPCVorVCVPhonemizerのnormalizeLyricを通して行われるため、ここでは変換のみを定義する。
 */
export class RomajiJPCVorVCVPhonemizer extends JPCVorVCVPhonemizer {
  name = "phonemizer.RomajiJPCVorVCVPhonemizer";

  protected normalizeLyric(lyric: string): string {
    return convertRomajiToHiragana(lyric);
  }
}
