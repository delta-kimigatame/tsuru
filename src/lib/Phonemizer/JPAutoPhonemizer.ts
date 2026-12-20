import OtoRecord from "utauoto/dist/OtoRecord";
import { defaultNote } from "../../config/note";
import { defaultParam } from "../../types/note";
import { AppendRequestBase, ResampRequest } from "../../types/request";
import { noteNumToTone } from "../../utils/Notenum";
import { encodePitch } from "../../utils/pitch";
import {
  BasePhonemizer,
  DecomposeOverrides,
  DecomposeSegment,
} from "../BasePhonemizer";
import { Note } from "../Note";
import { BaseVoiceBank } from "../VoiceBanks/BaseVoiceBank";

const reg = /^([^ぁ-んァ-ヶ・]*)(・?[ぁ-んァ-ヶ]+)([^ ]*)$/;
/** `a か`のように、前置要素(母音・語頭・撥音)と空白のあとにかなが続く明示的な連続音の歌詞、および`* あ`のような母音結合の歌詞。先頭の?(prefix.map無効)を許す */
const explicitVcvReg = /^\??[-aiueonN*] [ぁ-んァ-ヶ・]/;
/** `a k`のように、前置要素と空白のあとに子音が続く明示的なVCの歌詞。先頭の?(prefix.map無効)を許す */
const explicitVcReg = /^\??[-aiueonN*] ([^ぁ-んァ-ヶ・\s]+)$/;
/** VCで終わるノートの直後のノートが、直前の音素として受け取る値。VCは子音で終わるため連続音ではなく単独音として解決する */
const AFTER_VC_PHONEME = "(VC)";
const VCVCheck = /[-aiueon] ([ぁ-んァ-ヶ・]+)/;
const vowelA =
  /[あかさたなはまやらわがざだばぱぁゃゎアカサタナハマヤラワガザダバパァャヮ]$/;
const vowelI =
  /[いきしちにひみゐりぎじぢびぴぃイキシチニヒミヰリギジヂビピィ]$/;
const vowelU =
  /[うくすつぬふむゆるぅゅぐずづぶぷウクスツヌフムユルゥグズヅブプヴゥュ]$/;
const vowelE =
  /[えけせてねへめゑれぇげぜでべぺエケセテネヘメヱレェゲゼデベペ]$/;
const vowelO =
  /[おこそとのほもよろをごぞどぼぽぉょオコソトノホモヨロヲゴゾドボポォョ]$/;
const vowelN = /ん$/;
const CVVowels = /^[あいうえおん]$/;

interface ConsonantParam {
  /** 子音要素のエイリアス */
  consonant: string;
  /** 子音要素に対応する単独音エイリアスの種類 */
  cvs: string[];
  /** ノート長決定方法の種類 stretchはVC要素の伸縮範囲、preutterは次のCV要素のpreutter値、valueはlengthValueの長さを参照する */
  type: "stretch" | "preutter" | "value";
  /** 子音長(ms) */
  lengthValue: number;
  /**クロスフェード要否 */
  crossfade: boolean;
}

/**
 * 後続ノートが単独音形式の場合に挿入するVC(前置母音-子音)の計画。
 * 挿入可否の判定結果と、autofit後の各パラメータをまとめて保持する。
 * getNotesCount, getLastLength, autoFitParam, getRequestParamのすべてがこの計画を共通の判定元とする。
 */
interface VCPlan {
  /**
   * insert: 通常ノートの末尾にVCを挿入する。
   * split: 休符を先頭の無音部とVCに分割する。
   * replace: 休符全体をVCに置き換える。
   */
  mode: "insert" | "split" | "replace";
  /** VCの原音設定 */
  record: OtoRecord;
  /** VCの原音設定を検索したエイリアス。prefix.mapは含まない。prefix.map無効の場合は先頭に?を含む */
  alias: string;
  /** 後続ノートの子音 */
  consonant: ConsonantParam;
  /** VCのノート部分の長さ(子音部分の長さ)(ms) */
  length: number;
  /** autofit後のVCの先行発声(ms) */
  preutter: number;
  /** autofit後のVCのオーバーラップ(ms) */
  overlap: number;
  /** autofit後のVCのstp(ms) */
  stp: number;
  /** splitの場合の、先頭の無音部の長さ(ms)。それ以外は0 */
  silentLength: number;
  /** 休符の場合の、ノート長からVCのノート部分を除いた長さ(ms)。通常ノートでは0 */
  gap: number;
}

/**
 * resamplerが出力する長さを求める。Note.targetLengthと同じ丸め規則。
 * @param ms 出力する長さ(stpを含む)(ms)
 */
const roundTargetMs = (ms: number): number =>
  Math.max((Math.round(ms / 50) + 1) * 50, 0);

/**
 * VC挿入時に最低限確保するクロスフェードの長さ(ms)。暫定値であり、聴感で調整する。
 */
const MIN_CROSSFADE_MS = 20;

/**
 * 通常ノートにVCを挿入するために、VCのノート部分(V)に加えてノート長に求める余裕。
 * 最低クロスフェード長さ3つ分とする。
 */
const VC_MIN_MARGIN_MS = MIN_CROSSFADE_MS * 3;

/**
 * 通常ノートの先行発声位置(ノート時間0)から、VCに侵食させず元ノートの母音として保護する範囲の、ノート長に対する割合。
 * 固定範囲の終端がこれより短い場合は固定範囲の終端までを保護する。暫定値であり、聴感で調整する。
 */
const VC_PROTECT_RATIO = 0.25;

const consonantParams: ConsonantParam[] = [
  {
    consonant: "k",
    cvs: ["k", "か", "く", "け", "こ"],
    type: "stretch",
    lengthValue: 100,
    crossfade: false,
  },
  {
    consonant: "ky",
    cvs: ["ky", "きゃ", "き", "きゅ", "きぇ", "きょ"],
    type: "stretch",
    lengthValue: 130,
    crossfade: false,
  },
  {
    consonant: "s",
    cvs: ["s", "さ", "すぃ", "す", "せ", "そ"],
    type: "preutter",
    lengthValue: 150,
    crossfade: true,
  },
  {
    consonant: "sh",
    cvs: ["sh", "しゃ", "し", "しゅ", "しぇ", "しょ"],
    type: "preutter",
    lengthValue: 200,
    crossfade: true,
  },
  {
    consonant: "t",
    cvs: ["t", "た", "とぅ", "て", "と"],
    type: "stretch",
    lengthValue: 100,
    crossfade: false,
  },
  {
    consonant: "ty",
    cvs: ["ty", "てゃ", "てぃ", "てゅ", "てぇ", "てょ"],
    type: "stretch",
    lengthValue: 75,
    crossfade: false,
  },
  {
    consonant: "ch",
    cvs: ["ch", "ちゃ", "ち", "ちゅ", "ちぇ", "ちょ"],
    type: "preutter",
    lengthValue: 150,
    crossfade: false,
  },
  {
    consonant: "ts",
    cvs: ["ts", "つ", "つぁ", "つぃ", "つぇ", "つぉ"],
    type: "preutter",
    lengthValue: 170,
    crossfade: false,
  },
  {
    consonant: "n",
    cvs: ["n", "な", "ぬ", "ね", "の"],
    type: "preutter",
    lengthValue: 70,
    crossfade: true,
  },
  {
    consonant: "ny",
    cvs: ["ny", "にゃ", "に", "にゅ", "にぇ", "にょ"],
    type: "preutter",
    lengthValue: 70,
    crossfade: true,
  },
  {
    consonant: "h",
    cvs: ["h", "は", "へ", "ほ"],
    type: "preutter",
    lengthValue: 110,
    crossfade: true,
  },
  {
    consonant: "hy",
    cvs: ["hy", "ひゃ", "ひ", "ひゅ", "ひぇ", "ひょ"],
    type: "preutter",
    lengthValue: 100,
    crossfade: true,
  },
  {
    consonant: "f",
    cvs: ["f", "ふぁ", "ふ", "ふぃ", "ふぇ", "ふぉ"],
    type: "preutter",
    lengthValue: 130,
    crossfade: true,
  },
  {
    consonant: "m",
    cvs: ["m", "ま", "む", "め", "も"],
    type: "preutter",
    lengthValue: 75,
    crossfade: true,
  },
  {
    consonant: "my",
    cvs: ["my", "みゃ", "み", "みゅ", "みぇ", "みょ"],
    type: "preutter",
    lengthValue: 60,
    crossfade: true,
  },
  {
    consonant: "y",
    cvs: ["y", "や", "ゆ", "いぇ", "よ", "いぃ"],
    type: "preutter",
    lengthValue: 30,
    crossfade: true,
  },
  {
    consonant: "r",
    cvs: ["r", "ら", "る", "れ", "ろ"],
    type: "preutter",
    lengthValue: 70,
    crossfade: true,
  },
  {
    consonant: "ry",
    cvs: ["ry", "りゃ", "り", "りゅ", "りぇ", "りょ"],
    type: "preutter",
    lengthValue: 70,
    crossfade: true,
  },
  {
    consonant: "w",
    cvs: ["w", "わ", "を", "うぃ", "うぇ", "うぉ"],
    type: "preutter",
    lengthValue: 50,
    crossfade: true,
  },
  {
    consonant: "g",
    cvs: ["g", "が", "ぐ", "げ", "ご"],
    type: "stretch",
    lengthValue: 80,
    crossfade: false,
  },
  {
    consonant: "gy",
    cvs: ["gy", "ぎゃ", "ぎ", "ぎゅ", "ぎぇ", "ぎょ"],
    type: "stretch",
    lengthValue: 60,
    crossfade: false,
  },
  {
    consonant: "z",
    cvs: ["z", "ざ", "ずぃ", "ず", "ぜ", "ぞ"],
    type: "preutter",
    lengthValue: 80,
    crossfade: true,
  },
  {
    consonant: "j",
    cvs: ["j", "じゃ", "じ", "じゅ", "じぇ", "じょ"],
    type: "preutter",
    lengthValue: 110,
    crossfade: true,
  },
  {
    consonant: "d",
    cvs: ["d", "だ", "どぅ", "で", "ど"],
    type: "stretch",
    lengthValue: 60,
    crossfade: false,
  },
  {
    consonant: "dy",
    cvs: ["dy", "でゃ", "でぃ", "でゅ", "でぇ", "でょ"],
    type: "stretch",
    lengthValue: 75,
    crossfade: false,
  },
  {
    consonant: "b",
    cvs: ["b", "ば", "ぶ", "べ", "ぼ"],
    type: "stretch",
    lengthValue: 50,
    crossfade: false,
  },
  {
    consonant: "by",
    cvs: ["by", "びゃ", "び", "びゅ", "びぇ", "びょ"],
    type: "stretch",
    lengthValue: 45,
    crossfade: false,
  },
  {
    consonant: "p",
    cvs: ["p", "ぱ", "ぷ", "ぺ", "ぽ"],
    type: "stretch",
    lengthValue: 100,
    crossfade: false,
  },
  {
    consonant: "py",
    cvs: ["py", "ぴゃ", "ぴ", "ぴゅ", "ぴぇ", "ぴょ"],
    type: "stretch",
    lengthValue: 100,
    crossfade: false,
  },
  {
    consonant: "ng",
    cvs: ["ng", "ガ", "グ", "ゲ", "ゴ"],
    type: "preutter",
    lengthValue: 50,
    crossfade: true,
  },
  {
    consonant: "ngy",
    cvs: ["ngy", "ギャ", "ギ", "ギュ", "ギェ", "ギョ"],
    type: "preutter",
    lengthValue: 40,
    crossfade: true,
  },
  {
    consonant: "v",
    cvs: ["v", "ヴぁ", "ヴ", "ヴぃ", "ヴぇ", "ヴぉ"],
    type: "preutter",
    lengthValue: 100,
    crossfade: true,
  },
  {
    consonant: "・",
    cvs: ["・あ", "・い", "・う", "・え", "・お", "・ん"],
    type: "stretch",
    lengthValue: 50,
    crossfade: false,
  },
];

/**
 * 単独音のCV要素から子音パラメータを引くための索引。cvsに重複がある場合は先に定義されたものを優先する。
 */
const consonantByCv = new Map<string, ConsonantParam>();
for (const consonantParam of consonantParams) {
  for (const cv of consonantParam.cvs) {
    if (!consonantByCv.has(cv)) consonantByCv.set(cv, consonantParam);
  }
}

/**
 * 音源ごとのotoの検索結果。
 * utauotoのGetRecordFromAliasは呼ぶたびにエイリアス全件の配列を作って線形探索するため、結果を保持する。
 * 音源のotoは実行中に増減しないため、音源をキーにして保持すれば無効化は不要。
 */
const otoLookupCache = new WeakMap<
  BaseVoiceBank,
  Map<string, OtoRecord | null>
>();

/**
 * vb.getOtoRecordの結果を音源ごとにメモ化して返す。見つからない場合はnullを返す。
 */
const lookupOto = (
  vb: BaseVoiceBank,
  alias: string,
  notenum: number,
  voiceColor: string,
): OtoRecord | null => {
  let cache = otoLookupCache.get(vb);
  if (cache === undefined) {
    cache = new Map();
    otoLookupCache.set(vb, cache);
  }
  const key = `${notenum}\t${voiceColor}\t${alias}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const record = vb.getOtoRecord(alias, notenum, voiceColor) ?? null;
  cache.set(key, record);
  return record;
};

export class JPAutoPhonemizer extends BasePhonemizer {
  name = "phonemizer.JPAutoPhonemizer";
  /**
   * 直近に使用された音源。
   * autoFitParamやgetLastLengthは引数に音源を取らないが、VCの有無の判定には音源のotoが必要となるため保持する。
   * 判定結果自体はキャッシュせず、毎回ノート列とこの音源から計算する。
   */
  private vb: BaseVoiceBank | undefined = undefined;

  /**
   * 歌詞を解釈する前に、歌詞を平仮名などの標準的な表記へ正規化する。
   * 歌詞の解釈(oto検索、直前の母音の判定、子音の判定)はすべてこの結果に対して行う。
   * 既定では何もしない。入力表記を変換する派生クラスが上書きする。
   */
  protected normalizeLyric(lyric: string): string {
    return lyric;
  }

  protected getOtoRecord(
    vb,
    prevPhoneme,
    lyric,
    notenum,
    voiceColor,
  ): OtoRecord | null {
    lyric = this.normalizeLyric(lyric);
    /** lyricが空文字列の場合nullを返す */
    if (lyric === "") {
      return null;
    }
    /** 変換要否を判定する。!マークがある場合変換しない */
    if (lyric.includes("!")) {
      return lookupOto(vb, lyric.replace("!", ""), notenum, voiceColor);
    }
    /**
     * 歌詞に明示された連続音(a か)や母音結合(* あ)は、有効なエイリアスであれば直前の音素に関わらずそのまま尊重する。
     * 見つからない場合は、従来どおり自動変換にフォールバックする。
     */
    if (explicitVcvReg.test(lyric)) {
      const explicitRecord = lookupOto(vb, lyric, notenum, voiceColor);
      if (explicitRecord) return explicitRecord;
    }
    /** 入力されている歌詞からCV部分を抽出する。CV部分はmatch[2]に格納されるはず */
    const match = reg.exec(lyric);
    if (!match) return lookupOto(vb, lyric, notenum, voiceColor);
    const cvPart = match[2];
    const suffixPart = match[3];
    /** prefix.map無効フラグはmatch[2]に含まれてないため、別途含まれているか確認しておく*/
    const noPrefixMap: boolean = lyric.includes("?");
    /** 直前がVCの場合、VCは子音で終わるため連続音や母音結合は検索せず、単独音として解決する */
    const afterVc = prevPhoneme === AFTER_VC_PHONEME;

    /** suffix付き連続音のエイリアスの有無をチェックし、非nullならその値を返す */
    const withSuffixVCVRecord = afterVc
      ? null
      : lookupOto(
          vb,
          (noPrefixMap ? "?" : "") + prevPhoneme + " " + cvPart + suffixPart,
          notenum,
          voiceColor,
        );
    if (withSuffixVCVRecord) return withSuffixVCVRecord;

    /** 連続音エイリアスの有無をチェックし、非nullならその値を返す */
    const VCVRecord = afterVc
      ? null
      : lookupOto(
          vb,
          (noPrefixMap ? "?" : "") + prevPhoneme + " " + cvPart,
          notenum,
          voiceColor,
        );
    if (VCVRecord) return VCVRecord;

    /** フレーズの先頭ノートではない場合、母音結合エイリアスの有無をチェックする */
    if (prevPhoneme !== "-" && !afterVc) {
      const withSuffixAutoConnectCVRecord = lookupOto(
        vb,
        (noPrefixMap ? "?" : "") + "* " + cvPart + suffixPart,
        notenum,
        voiceColor,
      );
      if (withSuffixAutoConnectCVRecord) return withSuffixAutoConnectCVRecord;
      const autoConnectCVRecord = lookupOto(
        vb,
        (noPrefixMap ? "?" : "") + "* " + cvPart,
        notenum,
        voiceColor,
      );
      if (autoConnectCVRecord) return autoConnectCVRecord;
    }

    /** 単独音用のエイリアスの有無をチェックする */
    const withSuffixCVRecord = lookupOto(
      vb,
      (noPrefixMap ? "?" : "") + cvPart + suffixPart,
      notenum,
      voiceColor,
    );
    if (withSuffixCVRecord) return withSuffixCVRecord;

    const CVRecord = lookupOto(
      vb,
      (noPrefixMap ? "?" : "") + cvPart,
      notenum,
      voiceColor,
    );

    if (CVRecord) return CVRecord;

    /** いずれにも該当しない場合、入力値を返す。戻り値はnullの場合もあり得る */
    return lookupOto(vb, lyric, notenum, voiceColor);
  }

  /**
   * VC(前置母音-子音)のotoレコードを検索し、検索に使ったエイリアスとあわせて返す。
   * エイリアスは`{前置母音} {子音}`とする。suffix付きを優先しsuffix無しにはフォールバックするが、
   * 子音のフォールバックや母音結合・単独音へのフォールバックは行わない。
   * @param src notenum, voiceColor, suffix, prefix.map無効フラグの参照元ノート。休符の場合は後置ノートを渡す。
   */
  protected resolveVCRecord(
    vb: BaseVoiceBank,
    prevPhoneme: string,
    consonant: string,
    src: Note,
  ): { record: OtoRecord; alias: string } | null {
    const notenum = src.notenum;
    const voiceColor = src.voiceColor ? src.voiceColor : "";
    const lyric = this.normalizeLyric(src.lyric ? src.lyric : "");
    const match = reg.exec(lyric);
    const suffixPart = match ? match[3] : "";
    const noPrefixMap: boolean = lyric.includes("?");
    const alias = (noPrefixMap ? "?" : "") + prevPhoneme + " " + consonant;
    if (suffixPart !== "") {
      const withSuffixRecord = lookupOto(
        vb,
        alias + suffixPart,
        notenum,
        voiceColor,
      );
      if (withSuffixRecord) {
        return { record: withSuffixRecord, alias: alias + suffixPart };
      }
    }
    const record = lookupOto(vb, alias, notenum, voiceColor);
    return record ? { record, alias } : null;
  }

  /**
   * VC(前置母音-子音)のotoレコードを検索する。見つからない場合はnullを返す。
   * @param src notenum, voiceColor, suffix, prefix.map無効フラグの参照元ノート。休符の場合は後置ノートを渡す。
   */
  protected findVCRecord(
    vb: BaseVoiceBank,
    prevPhoneme: string,
    consonant: string,
    src: Note,
  ): OtoRecord | null {
    return (
      this.resolveVCRecord(vb, prevPhoneme, consonant, src)?.record ?? null
    );
  }

  protected _applyOto(note: Note, vb: BaseVoiceBank): void {
    this.vb = vb;
    if (note.lyric === undefined) {
      throw new Error("lyric is not initial.");
    } else if (note.notenum === undefined) {
      throw new Error("notenum is not initial.");
    }
    const prevPhoneme =
      note.prev !== undefined
        ? note.prev.phonemizer.getLastPhoneme(note.prev, vb)
        : "-";
    const record = this.getOtoRecord(
      vb,
      prevPhoneme,
      note.lyric,
      note.notenum,
      note.voiceColor ? note.voiceColor : "",
    );
    if (record === null) {
      note.oto = undefined;
      note.otoPreutter = 0;
      note.otoOverlap = 0;
      note.atAlias = "R";
      note.atFilename = "";
    } else {
      note.oto = record;
      note.otoPreutter = record.pre;
      note.otoOverlap = record.overlap;
      note.atAlias = record.alias !== "" ? record.alias : note.lyric;
      note.atFilename =
        record.dirpath + (record.dirpath !== "" ? "/" : "") + record.filename;
    }
  }
  protected _autoFitParam(note: Note): void {
    const rate = note.velocityRate;
    if (note.prev === undefined) {
      note.atPreutter =
        note.preutter !== undefined
          ? note.preutter * rate
          : note.otoPreutter !== undefined
            ? note.otoPreutter * rate
            : undefined;
      note.atOverlap =
        note.overlap !== undefined
          ? note.overlap * rate
          : note.otoOverlap !== undefined
            ? note.otoOverlap * rate
            : undefined;
      note.atStp = note.stp !== undefined ? note.stp : 0;
      return;
    }
    if (note.prev.length === undefined) {
      throw new Error("prev length is not initial.");
    } else if (note.prev.tempo === undefined) {
      throw new Error("prev tempo is not initial.");
    } else if (note.prev.lyric === undefined) {
      throw new Error("prev lyric is not initial.");
    }
    /**
     * 前のノートにVCが挿入されている場合、前側の長さはVCのノート部分(子音部分)の長さとし、係数は1.0とする。
     * それ以外は、前のノートの長さに休符なら1.0、それ以外なら0.5を掛ける(本家UTAU準拠)。
     */
    const prevPlan = this.getPrevVcInfo(note.prev);
    const prevMsLength = prevPlan
      ? prevPlan.length
      : note.prev.phonemizer.getLastLength(note.prev) *
        (note.prev.lyric === "R" ? 1 : 0.5);
    const realPreutter =
      (note.preutter !== undefined ? note.preutter : note.otoPreutter) * rate;
    const realOverlap =
      (note.overlap !== undefined ? note.overlap : note.otoOverlap) * rate;
    const realStp = note.stp !== undefined ? note.stp : 0;
    /**
     * VCノートの先行発声とオーバーラップがどちらも入力されている場合は、前のノートの長さで縮めずその値を使う。
     * 歌詞自動変換を適用した結果として書き出されたVCの値を保つため。
     */
    if (
      this.isVcNote(note) &&
      note.preutter !== undefined &&
      note.overlap !== undefined
    ) {
      note.atPreutter = realPreutter;
      note.atOverlap = realOverlap;
      note.atStp = realStp;
      return;
    }
    /**
     * 前のVCが次ノートとクロスフェードする(後方ノートの先行発声とオーバーラップがVCの子音部分の長さと一致する)場合、
     * 先行発声とオーバーラップはVCの子音部分の長さとする。VCの長さは原音設定値のみから決まるためUSTのPreUtteranceは参照しない。
     */
    if (prevPlan && prevPlan.consonant.crossfade) {
      const otoPreutter = note.otoPreutter * rate;
      note.atPreutter = prevPlan.length;
      note.atOverlap = prevPlan.length;
      note.atStp =
        realStp +
        (Number.isFinite(otoPreutter)
          ? Math.max(otoPreutter - prevPlan.length, 0)
          : 0);
      return;
    }
    if (Number.isNaN(realPreutter) || Number.isNaN(realOverlap)) {
    } else if (prevMsLength < realPreutter - realOverlap) {
      note.atPreutter =
        (realPreutter / (realPreutter - realOverlap)) * prevMsLength;
      note.atOverlap =
        (realOverlap / (realPreutter - realOverlap)) * prevMsLength;
      note.atStp = realPreutter - note.atPreutter + realStp;
    } else {
      note.atPreutter = realPreutter;
      note.atOverlap = realOverlap;
      note.atStp = realStp;
    }
    /**
     * エンベロープによるクロスフェードはノートの値を変更せず、getRequestParamでレンダリング時にだけ反映する。
     */
  }

  protected _getLastPhoneme(note: Note | undefined, vb: BaseVoiceBank): string {
    if (!note) return "-";
    const lyric = this.normalizeLyric(note.lyric);
    /** VCは子音で終わる。語尾の消音(a R)は語頭、それ以外は後続ノートを単独音として扱うための値を返す */
    if (explicitVcReg.test(lyric)) {
      return explicitVcReg.exec(lyric)[1] === "R" ? "-" : AFTER_VC_PHONEME;
    }
    const match = reg.exec(lyric);
    if (!match) return "-";
    else if (vowelA.test(match[2])) return "a";
    else if (vowelI.test(match[2])) return "i";
    else if (vowelU.test(match[2])) return "u";
    else if (vowelE.test(match[2])) return "e";
    else if (vowelO.test(match[2])) return "o";
    else if (vowelN.test(match[2])) return "n";
    else return "-";
  }
  /**
   * 後続ノートの自動調節に使う、ノートの最後の要素の長さを返す。
   * VCが挿入される場合はVCのノート部分の長さ、それ以外はノート長を返す。
   */
  protected _getLastLength(note: Note): number {
    const plan = this.planVC(note);
    return plan ? plan.length : note.msLength;
  }

  /**
   * 次の子音を取得する
   * @param note 対象のノート
   * @param resolvedOto 対象のノートのエイリアスを再解決した結果。
   * 指定するとnote.otoではなくこれを参照する(nullはエイリアスが見つからなかったことを表す)。
   * @returns
   */
  getNextConsonant(
    note: Note,
    resolvedOto?: OtoRecord | null,
  ): ConsonantParam | null {
    if (!note) return null;
    const lyric = this.normalizeLyric(note.lyric ? note.lyric : "");
    /** !が含まれる場合は変換しない指定なので、直前へのVC挿入も行わない */
    if (lyric.includes("!")) return null;
    /**
     * 変換後のエイリアスがVCVの場合はnullを返す。保護するのは実在するVCVだけであり、
     * 歌詞がVCV形式でも、該当するエイリアスが存在せず自動変換された結果がVCVでなければ保護しない。
     * ただしotoが存在しない場合は無視する。
     */
    const oto = resolvedOto !== undefined ? resolvedOto : note.oto;
    if (oto) {
      const isVcvConverted = VCVCheck.exec(oto.alias);
      if (isVcvConverted) return null;
    }
    /** CV要素が見つからなければnullを返す */
    const match = reg.exec(lyric);
    if (!match) return null;
    /** CV要素に対応するConsonantParamを探す */
    return consonantByCv.get(match[2]) ?? null;
  }

  /**
   * ノート末尾に挿入するVCの計画を返す。VCを挿入しない場合はnullを返す。
   * 結果はキャッシュせず、ノート列と音源から毎回計算する。
   *
   * 通常ノート:
   *  - ノート長Lが、VCのノート部分の長さVに最低クロスフェード長さ3つ分を加えた長さ以上であること。
   *  - VCの(先行発声 - オーバーラップ)が元ノートの保護範囲にかからないように、VCをautofitする。
   *    保護範囲 = max(min(L * VC_PROTECT_RATIO, 固定範囲の終端(ノート時間換算)), 最低クロスフェード長さ)
   *    固定範囲の終端 = max(F - atStp - atPreutter, 0)
   *    前側に使える余白 = L - V - 保護範囲
   *    余白が最低クロスフェード長さ未満の場合は挿入しない。
   *  - VCの先行発声がL - Vを超える場合(VCの頭がノート時間0より前に出る場合)は、
   *    オーバーラップの終端を保ったまま先行発声とオーバーラップを同量縮め、stpで補う。
   * 休符:
   *  - 先頭の無音部を残せる場合はsplit、残せない場合はreplace(休符全体をVCに置き換える)。
   *
   * @param note VCを挿入するノート
   * @param vb UTAU音源。省略時は直近に使用された音源
   */
  planVC(
    note: Note | undefined,
    vb: BaseVoiceBank | undefined = this.vb,
  ): VCPlan | null {
    if (!vb || !note || !note.next) return null;
    /** VCノート(歌詞自動変換を適用した結果を含む)には、さらにVCを挿入しない */
    if (this.isVcNote(note)) return null;
    const next = note.next;
    if (note.lyric === undefined || next.lyric === undefined) return null;
    /**
     * 歌詞から子音が決まらない場合(休符、!指定など)は、oto検索を行わずに終了する。
     * 変換後のエイリアスがVCVかどうかの判定は、nextOtoを解決した後のgetNextConsonantで行う。
     */
    if (!this.getNextConsonant(next, null)) return null;
    const prevPhoneme = this.getLastPhoneme(note, vb);
    /** 後続ノートのエイリアスは毎回解決し直す。note.next.otoは古い場合や未解決の場合があるため参照しない */
    const nextOto: OtoRecord | null =
      this.getOtoRecord(
        vb,
        prevPhoneme,
        next.lyric,
        next.notenum,
        next.voiceColor ? next.voiceColor : "",
      ) || null;
    const consonant = this.getNextConsonant(next, nextOto);
    if (!consonant) return null;
    const isRest = note.lyric === "R";
    /** 休符の場合のみ、後置ノートの値(notenum,voiceColor,suffix,?)でVCを検索する */
    const resolvedVC = this.resolveVCRecord(
      vb,
      prevPhoneme,
      consonant.consonant,
      isRest ? next : note,
    );
    if (!resolvedVC) return null;
    const record = resolvedVC.record;
    const alias = resolvedVC.alias;

    const msLength = note.msLength;
    const vcLength = this.getVCTargetLength(note, record, consonant, nextOto);

    if (!isRest) {
      if (msLength < vcLength + VC_MIN_MARGIN_MS) return null;
      const atPreutter = note.atPreutter ? note.atPreutter : 0;
      const atStp = note.atStp ? note.atStp : 0;
      const fixedRange =
        (note.oto && Number.isFinite(note.oto.velocity)
          ? note.oto.velocity
          : 0) * note.velocityRate;
      /** 固定範囲の終端を、ノートの開始を0とするノート時間に換算する。ノート開始より前は前のノートとのクロスフェードに使われるため0で下限を設ける */
      const fixedEnd = Math.max(fixedRange - atStp - atPreutter, 0);
      /**
       * 固定範囲の終端がノート長の一定割合を超える場合は、ノート長の一定割合までを保護する。
       * VCのオーバーラップは保護範囲の終端までに収まるため、最低クロスフェード長さを下限とする。
       */
      const protectedEnd = Math.max(
        Math.min(msLength * VC_PROTECT_RATIO, fixedEnd),
        MIN_CROSSFADE_MS,
      );
      const space = msLength - vcLength - protectedEnd;
      if (space < MIN_CROSSFADE_MS) return null;
      let fit = this.vcAutoFitParam(note, record, vcLength, space);
      /**
       * VCの頭(ノート時間でノート長-V-先行発声)が、ノート時間0より前に出ないようにする。
       * 前のVCとクロスフェードするノートのフェードインはノート時間0で終わるため、
       * 頭がこれより前に出ると、フェードイン終了前にフェードアウトが始まりエンベロープが破綻する。
       * オーバーラップの終端を動かさず、先行発声とオーバーラップを同じ量だけ縮め、縮めた分はstpで補う。
       */
      const excess = fit.preutter - (msLength - vcLength);
      if (excess > 0) {
        fit = {
          preutter: fit.preutter - excess,
          overlap: fit.overlap - excess,
          stp: fit.stp + excess,
        };
      }
      return {
        mode: "insert",
        record,
        alias,
        consonant,
        length: vcLength,
        preutter: fit.preutter,
        overlap: fit.overlap,
        stp: fit.stp,
        silentLength: 0,
        gap: 0,
      };
    }

    /** 休符の場合。VCのノート部分が休符より長い場合は休符の長さに縮める */
    const length = Math.min(vcLength, msLength);
    const gap = msLength - length;
    const needed = record.pre - record.overlap;
    if (gap > needed) {
      return {
        mode: "split",
        record,
        alias,
        consonant,
        length,
        preutter: record.pre,
        overlap: record.overlap,
        stp: 0,
        silentLength: gap - needed,
        gap,
      };
    }
    /**
     * 無音部を残せない場合は休符全体をVCに置き換え、通常ノートと同様に前のノートの長さを勘案してautofitする。
     * 前のノートが無い場合は前側に使える長さは休符内の長さのみ。
     */
    const space = gap + (note.prev ? this.getPrevSpace(note.prev) : 0);
    const fit = this.vcAutoFitParam(note, record, length, space);
    return {
      mode: "replace",
      record,
      alias,
      consonant,
      length,
      preutter: fit.preutter,
      overlap: fit.overlap,
      stp: fit.stp,
      silentLength: 0,
      gap,
    };
  }

  /**
   * ノートを後続のautofitに使うときの、前側に使える長さ(係数適用後)を返す。
   * VCが挿入されている場合はVCのノート部分の長さ(係数は1.0)、それ以外はノート長×(休符なら1.0、それ以外は0.5)。
   */
  private getPrevSpace(prev: Note): number {
    const info = this.getPrevVcInfo(prev);
    if (info) return info.length;
    return prev.phonemizer.getLastLength(prev) * (prev.lyric === "R" ? 1 : 0.5);
  }

  /**
   * ノートの歌詞が、明示されたVC(`a k`など)か判定する。
   * VCノートは、planVCがVCを挿入した結果と同じ役割を持つノートとして扱う。
   */
  protected isVcNote(note: Note): boolean {
    return explicitVcReg.test(
      this.normalizeLyric(note.lyric ? note.lyric : ""),
    );
  }

  /**
   * VCノートが、後続ノートの自動調節に対して持つ情報を返す。VCノートでなければnullを返す。
   * 長さはVCノートの長さ(係数1.0)、子音はVCの子音部分から引く。子音の一覧にない場合はクロスフェードしない子音として扱う。
   */
  private getVcNoteInfo(
    note: Note,
  ): Pick<VCPlan, "length" | "consonant"> | null {
    const lyric = this.normalizeLyric(note.lyric ? note.lyric : "");
    const token = explicitVcReg.exec(lyric)?.[1] ?? null;
    /** 語尾の消音(a R)は子音ではないため、後続ノートの自動調節には関与しない */
    if (token === null || token === "R") return null;
    let consonant: ConsonantParam | undefined = consonantParams.find(
      (c) => c.consonant === token,
    );
    if (!consonant) {
      /** suffix付き(k_Aなど)は、子音名で始まるもののうち最も長いものを使う */
      consonant = consonantParams
        .filter((c) => token.startsWith(c.consonant))
        .sort((a, b) => b.consonant.length - a.consonant.length)[0];
    }
    return {
      length: note.msLength,
      consonant: consonant ?? {
        consonant: token,
        cvs: [],
        type: "value",
        lengthValue: note.msLength,
        crossfade: false,
      },
    };
  }

  /**
   * 前のノートの末尾にVCが挿入される場合(planVC)、または前のノートがVCノートである場合の、
   * 後続ノートの自動調節に必要な情報を返す。どちらでもなければnullを返す。
   */
  private getPrevVcInfo(
    prev: Note | undefined,
    vb: BaseVoiceBank | undefined = this.vb,
  ): Pick<VCPlan, "length" | "consonant"> | null {
    if (!prev) return null;
    return this.planVC(prev, vb) ?? this.getVcNoteInfo(prev);
  }

  /**
   * VCのwavtoolでの出力長(ms)を返す。
   * 後方ノートとクロスフェードする場合、後方ノートの先行発声とオーバーラップはVCの子音部分の長さとなる(_autoFitParamを参照)。
   */
  private getVCOutputMs(note: Note, plan: VCPlan): number {
    const next = note.next;
    const nextPreutter = plan.consonant.crossfade
      ? plan.length
      : next.atPreutter
        ? next.atPreutter
        : 0;
    const nextOverlap = plan.consonant.crossfade
      ? plan.length
      : next.atOverlap
        ? next.atOverlap
        : 0;
    return Math.max(
      plan.length + plan.preutter - nextPreutter + nextOverlap,
      0,
    );
  }

  /**
   * VCの末尾のフェードアウトの長さ(ms)を返す。クロスフェードする場合はVCの子音部分の長さ、しない場合は10msとする。
   */
  private getVCFadeOutMs(plan: VCPlan, vcOutputMs: number): number {
    const requestedFadeOutMs = plan.consonant.crossfade ? plan.length : 10;
    return Math.max(Math.min(requestedFadeOutMs, vcOutputMs - plan.overlap), 0);
  }

  /**
   * VCを挿入する(休符の場合は分割する)ノートを、実ノートとして並べられる区間に分解する。
   * 通常ノートはCV部分とVCノートに、休符は無音部の休符とVCノートに分ける。休符全体をVCに置き換える場合は分解しない。
   * VCノートの入力値は、VCを挿入した場合と同じ合成結果になるようplanVCの値を使う。
   */
  public override decompose(
    note: Note,
    vb: BaseVoiceBank,
  ): DecomposeSegment[] | null {
    this.vb = vb;
    const plan = this.planVC(note, vb);
    if (!plan || plan.mode === "replace") return null;
    const isRest = note.lyric === "R";
    /** 休符の場合のみ、後置ノートの値を使う */
    const src = isRest ? note.next : note;
    const vcOutputMs = this.getVCOutputMs(note, plan);
    const fadeOutMs = this.getVCFadeOutMs(plan, vcOutputMs);
    const overrides: DecomposeOverrides = {
      notenum: src.notenum,
      velocity: 100 /** VCのベロシティは固定値 */,
      preutter: plan.preutter,
      overlap: plan.overlap,
      stp: plan.stp,
      envelope: {
        point: [0, plan.overlap, fadeOutMs, 0],
        value: [0, 100, 100, 0],
      },
    };
    if (src.voiceColor !== undefined && src.voiceColor !== null) {
      overrides.voiceColor = src.voiceColor;
    }
    if (src.flags !== undefined && src.flags !== null && src.flags !== "") {
      overrides.flags = src.flags;
    }
    if (src.intensity !== undefined && src.intensity !== null) {
      overrides.intensity = src.intensity;
    }
    if (src.modulation !== undefined && src.modulation !== null) {
      overrides.modulation = src.modulation;
    }
    return [
      {
        ms: note.msLength - plan.length,
        lyric: note.lyric,
      },
      {
        ms: plan.length,
        lyric: plan.alias,
        overrides,
      },
    ];
  }

  protected _getNotesCount(vb: BaseVoiceBank, note: Note): number {
    this.vb = vb;
    /**
     * VCを挿入する場合はparamsも2つに分割する。ただし休符全体をVCに置き換える場合はparamsは1つ。
     * 挿入可否の判定はgetRequestParamと同じplanVCを使う。
     */
    const plan = this.planVC(note, vb);
    return plan && plan.mode !== "replace" ? 2 : 1;
  }

  protected _getRequestParamm(
    vb: BaseVoiceBank,
    note: Note,
    flags: string,
    defaultValue: defaultParam,
  ): { resamp: ResampRequest | undefined; append: AppendRequestBase }[] {
    this.vb = vb;
    if (note.oto === undefined) {
      note.applyOto(vb);
    } else {
      note.autoFitParam();
    }
    /** 後続ノートのatPreutterなどは自ノートのVC挿入結果に依存するため、あらかじめ最新の値に更新しておく */
    if (note.next !== undefined) {
      note.next.autoFitParam();
    }
    const plan = this.planVC(note, vb);
    /** 休符全体をVCに置き換える場合、リクエストはVCのみとなる */
    if (plan && plan.mode === "replace") {
      return [this.getVCRequest(note, plan, flags, defaultValue)];
    }
    /** 休符を分割する場合、リクエストは先頭の無音部とVCの2つとなる */
    if (plan && plan.mode === "split") {
      return [
        {
          resamp: undefined,
          append: {
            stp: 0,
            length: plan.silentLength,
            envelope: { point: [0, 0], value: [] },
            overlap: 0,
          },
        },
        this.getVCRequest(note, plan, flags, defaultValue),
      ];
    }
    const atPreutter = note.atPreutter ? note.atPreutter : 0;
    const atStp = note.atStp ? note.atStp : 0;
    const prevPlan = this.getPrevVcInfo(note.prev, vb);
    /** 次のノートが休符で、休符全体がVCに置き換えられる場合、そのVCの先行発声とオーバーラップが後方ノートの値として振る舞う */
    const replacedNext = this.getReplacedNextTerms(note, vb);
    const params: {
      resamp: ResampRequest | undefined;
      append: AppendRequestBase;
    }[] = [{ resamp: undefined, append: undefined }];
    const cvPitch = note.getRenderPitch();
    /**
     * Note.outputMsは後方ノートのatPreutterとatOverlapを前提とした長さを返す。
     * VCを挿入する場合や、次の休符がVCに置き換えられる場合はその前提と一致しないため、ここで求め直す。
     */
    let cvOutputMs = note.outputMs;
    let cvTargetMs = note.targetLength;
    if (plan) {
      cvOutputMs = Math.max(
        atPreutter + note.msLength - plan.length - plan.preutter + plan.overlap,
        0,
      );
    } else if (replacedNext) {
      cvOutputMs = Math.max(
        atPreutter +
          note.msLength -
          replacedNext.preutter +
          replacedNext.overlap,
        0,
      );
    }
    if (plan || replacedNext) {
      cvTargetMs = roundTargetMs(cvOutputMs + atStp);
    }
    /** ノートの値を書き換えず、レンダリング用のエンベロープを作る */
    const cvEnvelope = this.getCvEnvelope(
      note,
      defaultValue,
      plan,
      prevPlan,
      replacedNext,
    );
    /** VCを挿入する場合は2つ目のparamsを追加する */
    if (plan) {
      params.push(this.getVCRequest(note, plan, flags, defaultValue, cvPitch));
    }
    /**
     * 1つ目のparamsの設定
     * */
    if (note.oto !== undefined && !note.direct) {
      params[0]["resamp"] = {
        inputWav:
          note.oto.dirpath !== ""
            ? note.oto.dirpath + "/" + note.oto.filename
            : note.oto.filename,
        targetTone: noteNumToTone(note.notenum),
        velocity:
          note.velocity !== undefined &&
          note.velocity !== null &&
          !Number.isNaN(note.velocity)
            ? note.velocity
            : defaultValue.velocity,
        flags:
          note.flags !== null && note.flags !== undefined && note.flags !== ""
            ? note.flags
            : flags,
        offsetMs: Math.max(0, note.oto.offset),
        targetMs: cvTargetMs,
        fixedMs: note.oto.velocity,
        cutoffMs: note.oto.blank,
        intensity:
          note.intensity !== undefined &&
          note.intensity !== null &&
          !Number.isNaN(note.intensity)
            ? note.intensity
            : defaultValue.intensity,
        modulation:
          note.modulation !== undefined &&
          note.modulation !== null &&
          !Number.isNaN(note.modulation)
            ? note.modulation
            : defaultValue.modulation,
        tempo: `!${note.tempo.toFixed(2)}`,
        pitches: encodePitch(cvPitch),
      } as ResampRequest;
    }
    if (note.oto !== undefined && note.direct) {
      params[0]["append"] = {
        inputWav:
          note.oto.dirpath !== ""
            ? note.oto.dirpath + "/" + note.oto.filename
            : note.oto.filename,
        stp: note.atStp + note.oto.offset,
        length: cvOutputMs,
        envelope: cvEnvelope,
        overlap: note.atOverlap,
      } as AppendRequestBase;
    } else if (note.oto !== undefined) {
      params[0]["append"] = {
        stp: note.atStp,
        length: cvOutputMs,
        envelope: cvEnvelope,
        overlap: note.atOverlap,
      } as AppendRequestBase;
    } else {
      params[0]["append"] = {
        stp: 0,
        length: cvOutputMs,
        envelope: { point: [0, 0], value: [] },
        overlap: 0,
      } as AppendRequestBase;
    }

    return params;
  }

  /**
   * 次のノートが休符で、その休符全体がVCに置き換えられる場合に、そのVCが後方ノートとして振る舞う先行発声とオーバーラップを返す。
   * 休符の先頭から数えて、VCの先行発声の先頭はノート長のうち休符側の長さ(gap)分だけ後ろにあるため、gapを差し引く。
   */
  private getReplacedNextTerms(
    note: Note,
    vb: BaseVoiceBank,
  ): { preutter: number; overlap: number } | null {
    if (!note.next || note.next.lyric !== "R") return null;
    const nextPlan = this.planVC(note.next, vb);
    if (!nextPlan || nextPlan.mode !== "replace") return null;
    return {
      preutter: nextPlan.preutter - nextPlan.gap,
      overlap: nextPlan.overlap,
    };
  }

  /**
   * レンダリング用のエンベロープを返す。ノートのエンベロープやdefaultValue.envelopeは変更しない。
   * - 頭のフェードイン(p1,p2): 前のノートのVCとクロスフェードする場合はVCの子音部分の長さ、VCを伴わない場合は前のノートが休符でなく、
   *   かつオーバーラップが20ms以上の場合にオーバーラップの長さ。
   * - 末尾のフェードアウト(p3,p4): 自ノートがVCを伴う場合はVCのオーバーラップ、次の休符がVCに置き換えられる場合はそのVCのオーバーラップ、
   *   VCを伴わない場合は次のノートが休符でなく、かつオーバーラップが20ms以上の場合にそのオーバーラップの長さ。
   */
  private getCvEnvelope(
    note: Note,
    defaultValue: defaultParam,
    plan: VCPlan | null,
    prevPlan: Pick<VCPlan, "length" | "consonant"> | null,
    replacedNext: { preutter: number; overlap: number } | null,
  ): { point: Array<number>; value: Array<number> } {
    /** VCノートのエンベロープはノートの値をそのまま使う(歌詞自動変換を適用した結果の保持) */
    if (this.isVcNote(note) && note.envelope) {
      return {
        point: [...note.envelope.point],
        value: [...note.envelope.value],
      };
    }
    const base = note.envelope ? note.envelope : defaultValue.envelope;
    const envelope = { point: [...base.point], value: [...base.value] };
    while (envelope.point.length < 3) {
      envelope.point.push(defaultNote.envelope.point[envelope.point.length]);
    }
    while (envelope.value.length < 4) {
      envelope.value.push(defaultNote.envelope.value[envelope.value.length]);
    }
    const fadeIn = (ms: number) => {
      envelope.point[0] = 0;
      envelope.value[0] = 0;
      envelope.point[1] = ms;
      envelope.value[1] = 100;
    };
    const fadeOut = (ms: number) => {
      envelope.point[2] = ms;
      envelope.value[2] = 100;
      envelope.point[3] = 0;
      envelope.value[3] = 0;
    };
    if (prevPlan) {
      if (prevPlan.consonant.crossfade) {
        fadeIn(prevPlan.length);
      }
    } else if (
      note.prev !== undefined &&
      note.prev.lyric !== "R" &&
      note.atOverlap >= 20
    ) {
      fadeIn(note.atOverlap);
    }
    if (plan) {
      fadeOut(plan.overlap);
    } else if (replacedNext) {
      fadeOut(replacedNext.overlap);
    } else if (note.next !== undefined && this.isVcNote(note.next)) {
      /** 直後がVCノートの場合、VCを挿入した場合と同様にVCのオーバーラップをフェードアウトの長さとする */
      fadeOut(note.next.atOverlap);
    } else if (
      note.next !== undefined &&
      note.next.lyric !== "R" &&
      note.next.atOverlap >= 20
    ) {
      fadeOut(note.next.atOverlap);
    }
    return envelope;
  }

  /**
   * VCのリクエストを作る。
   * @param note VCを挿入するノート(休符の場合もある)
   * @param plan VCの計画
   * @param cvPitch 自ノートのピッチ列。省略した場合や休符の場合、VCのピッチは平坦とする
   */
  private getVCRequest(
    note: Note,
    plan: VCPlan,
    flags: string,
    defaultValue: defaultParam,
    cvPitch?: Array<number>,
  ): { resamp: ResampRequest; append: AppendRequestBase } {
    const isRest = note.lyric === "R";
    /** 休符の場合のみ、後置ノートの値を使う */
    const src = isRest ? note.next : note;
    const vcOutputMs = this.getVCOutputMs(note, plan);
    const vcTargetMs = roundTargetMs(vcOutputMs + plan.stp);

    /**
     * VCのピッチ列を求める。
     * 時間軸には、ノートの開始を0とするノート時間と、resamplerの出力の先頭を0とするピッチ列の時間の2種類がある。
     * cvPitchの0は、ノート時間で-(atPreutter+atStp)の位置にあたる。
     * VCの出力の先頭は、ノート時間でノート長-V-VCの先行発声-VCのstpの位置にあるため、
     * cvPitchのこの位置から後ろを切り出せばよい。
     * cvPitchはnote.pitchSpan(s)で等間隔にサンプリングされているため、msをindexに変換するにはnote.pitchSpanで割る。
     */
    const pitchCount = Math.ceil(vcTargetMs / 1000 / note.pitchSpan) + 1;
    let vcPitch: Array<number>;
    if (isRest || cvPitch === undefined) {
      vcPitch = new Array(pitchCount).fill(0);
    } else {
      const baseNotePitchOffset =
        (note.atPreutter ? note.atPreutter : 0) + (note.atStp ? note.atStp : 0);
      const vcPitchStartIndex = Math.floor(
        (baseNotePitchOffset +
          note.msLength -
          plan.length -
          plan.preutter -
          plan.stp) /
          1000 /
          note.pitchSpan,
      );
      vcPitch =
        vcPitchStartIndex >= 0
          ? cvPitch.slice(vcPitchStartIndex)
          : [
              ...new Array(-vcPitchStartIndex).fill(
                cvPitch.length > 0 ? cvPitch[0] : 0,
              ),
              ...cvPitch,
            ];
      while (vcPitch.length < pitchCount) {
        vcPitch.push(vcPitch.length > 0 ? vcPitch[vcPitch.length - 1] : 0);
      }
    }

    const record = plan.record;
    const resamp = {
      inputWav:
        record.dirpath !== ""
          ? record.dirpath + "/" + record.filename
          : record.filename,
      targetTone: noteNumToTone(src.notenum),
      velocity: 100 /** VCのベロシティは固定値 */,
      flags:
        src.flags !== null && src.flags !== undefined && src.flags !== ""
          ? src.flags
          : flags,
      offsetMs: Math.max(0, record.offset),
      targetMs: vcTargetMs,
      fixedMs: record.velocity,
      cutoffMs: record.blank,
      intensity:
        src.intensity !== undefined &&
        src.intensity !== null &&
        !Number.isNaN(src.intensity)
          ? src.intensity
          : defaultValue.intensity,
      modulation:
        src.modulation !== undefined &&
        src.modulation !== null &&
        !Number.isNaN(src.modulation)
          ? src.modulation
          : defaultValue.modulation,
      tempo: `!${note.tempo.toFixed(2)}`,
      pitches: encodePitch(vcPitch),
    } as ResampRequest;
    /** クロスフェードしない場合、VCの末尾のフェードアウトは10msとする */
    const fadeOutMs = this.getVCFadeOutMs(plan, vcOutputMs);
    const append = {
      stp: plan.stp,
      length: vcOutputMs,
      envelope: {
        point: [0, plan.overlap, fadeOutMs, 0],
        value: [0, 100, 100, 0],
      },
      overlap: plan.overlap,
    } as AppendRequestBase;
    return { resamp, append };
  }

  /**
   * VCのノート部分の長さ(子音部分の長さ)を返す。
   * - stretch: VCの原音設定のblankが負の場合は、offsetからblankまでの長さからpreを引いた長さ。
   *   blankが正の場合は正確な長さの取得にwavの解析が必要となるため、後方ノートの原音設定上の先行発声で代用する。
   * - preutter: 後方ノートの原音設定上の先行発声。
   * - value: consonantParamのlengthValue。
   * 後方ノートの原音設定が負のoverlapを持つ場合は、先行発声からoverlapを減ずる。
   * 後方ノートの先行発声は、後方ノートの子音速度による伸縮を反映する。
   * 後方ノートの原音設定が見つからない場合は、consonantParamのlengthValueを返す。
   * @param nextOto 後方ノートの原音設定。省略時はnote.next.otoを参照する。nullは原音設定が見つからないことを表す。
   */
  getVCTargetLength(
    note: Note,
    vcOtoRecord: OtoRecord,
    consonantParam: ConsonantParam,
    nextOto?: OtoRecord | null,
  ): number {
    const resolvedNextOto = nextOto !== undefined ? nextOto : note.next?.oto;
    const nextPreutter = (): number | undefined => {
      if (!resolvedNextOto) return undefined;
      const base =
        resolvedNextOto.overlap < 0
          ? resolvedNextOto.pre - resolvedNextOto.overlap
          : resolvedNextOto.pre;
      return base * (note.next ? note.next.velocityRate : 1);
    };
    if (consonantParam.type === "stretch") {
      /** blankが負の数の場合、blankの絶対値はoffsetからblankまでの長さmsを意味する。 */
      if (vcOtoRecord.blank < 0) {
        return vcOtoRecord.blank * -1 - vcOtoRecord.pre;
      }
      /** blankが正の場合、blankはwavファイル末尾から左方向にブランクの位置をmsで表すが、wavの読込とかをここでするのは計算量的に好ましくないので、後方ノートの先行発声で代用する */
      const length = nextPreutter();
      return length !== undefined ? length : consonantParam.lengthValue;
    } else if (consonantParam.type === "preutter") {
      const length = nextPreutter();
      return length !== undefined ? length : consonantParam.lengthValue;
    } else {
      /** その他の場合は、consonantParamのlengthValueを返す */
      return consonantParam.lengthValue;
    }
  }

  /**
   * VCの先行発声とオーバーラップとstpをautofitする。
   * @param prevMsLength VCより前側に使える長さ。
   * 省略時は、ノート長からVCのノート部分を除いた長さに、休符なら1.0、それ以外なら0.5を掛けた値を使う(本家UTAU準拠)。
   */
  vcAutoFitParam(
    note: Note,
    vcOtoRecord: OtoRecord,
    vcTargetNoteLength: number,
    prevMsLength?: number,
  ): { preutter: number; overlap: number; stp: number } {
    const prevLength = Math.max(
      prevMsLength !== undefined
        ? prevMsLength
        : (note.msLength - vcTargetNoteLength) * (note.lyric === "R" ? 1 : 0.5),
      0,
    );
    const realPreutter = vcOtoRecord.pre;
    const realOverlap = vcOtoRecord.overlap;
    const realStp = 0;
    const returnParams: { preutter: number; overlap: number; stp: number } = {
      preutter: 0,
      overlap: 0,
      stp: 0,
    };
    if (Number.isNaN(realPreutter) || Number.isNaN(realOverlap)) {
    } else if (prevLength < realPreutter - realOverlap) {
      returnParams.preutter =
        (realPreutter / (realPreutter - realOverlap)) * prevLength;
      returnParams.overlap =
        (realOverlap / (realPreutter - realOverlap)) * prevLength;
      returnParams.stp = realPreutter - returnParams.preutter + realStp;
    } else {
      returnParams.preutter = realPreutter;
      returnParams.overlap = realOverlap;
      returnParams.stp = realStp;
    }
    return returnParams;
  }
}
