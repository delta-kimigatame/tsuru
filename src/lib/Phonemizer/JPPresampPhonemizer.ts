/**
 * ########## TODO ##########
 * - presamp.iniのALIAS_PRIORITY系(normalPriority, differentVoiceColorPriority, differentPrefixMapPriority)による歌詞変換ルールの優先順位の反映
 */

import OtoRecord from "utauoto/dist/OtoRecord";
import { defaultNote } from "../../config/note";
import { defaultParam } from "../../types/note";
import { AppendRequestBase, ResampRequest } from "../../types/request";
import { noteNumToTone } from "../../utils/Notenum";
import { encodePitch } from "../../utils/pitch";
import { BasePhonemizer } from "../BasePhonemizer";
import { Note } from "../Note";
import { BaseVoiceBank } from "../VoiceBanks/BaseVoiceBank";
import { Presamp, PresampConsonantParams } from "../VoiceBanks/Presamp";

/**
 * 後続ノートが単独音形式の場合に挿入するVC(前置母音-子音)の計画。
 * 挿入可否の判定結果と、autofit後の各パラメータをまとめて保持する。
 * getNotesCount, getLastLength, autoFitParam, getRequestParamのすべてがこの計画を共通の判定元とする。
 */
interface VCPlan {
  /**
   * VCの挿入方法。
   * - insert: ノート末尾にVCを挿入する(通常ノートと、語尾音に変換された休符)。
   * - split: 無音の休符を先頭の無音部とVCに分割する。
   * - replace: 無音の休符全体をVCに置き換える。
   */
  mode: "insert" | "split" | "replace";
  /** VCの原音設定 */
  record: OtoRecord;
  /** 後続ノートの子音 */
  consonant: PresampConsonantParams;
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
  /** 休符のうちVCのノート部分を除いた長さ(ms)。休符以外は0 */
  gap: number;
}

/**
 * presamp.iniから導出される、歌詞の解釈に使う正規表現などの一式。
 */
interface PresampRules {
  /** 導出元。presampの内容が差し替えられた場合に再計算するための比較に使う */
  source: {
    vowels: Presamp["vowels"];
    consonants: Presamp["consonants"];
    cv: string;
    vcvPad: string;
  };
  /** CV部分を特定する正規表現。match[2]がCV、match[3]がsuffix */
  cvRegex: RegExp;
  /** 連続音を判定する正規表現 */
  vcvRegex: RegExp;
  /** 母音の判定用の正規表現と母音記号。後方一致で使用する */
  vowelRegs: { reg: RegExp; symbol: string }[];
  /** CVから子音を引くための索引。CVsに重複がある場合は先に定義されたものを優先する */
  consonantByCv: Map<string, PresampConsonantParams>;
}

/**
 * presamp.iniを持たない音源に使用する、デフォルト値のpresamp。
 */
const defaultPresamp = new Presamp();

const presampRulesCache = new WeakMap<Presamp, PresampRules>();

/**
 * presampから導出される正規表現などを返す。CVRegexなどのgetterは呼ぶたびに正規表現を組み立てるため、結果を保持する。
 */
const getRules = (presamp: Presamp): PresampRules => {
  const cached = presampRulesCache.get(presamp);
  if (
    cached !== undefined &&
    cached.source.vowels === presamp.vowels &&
    cached.source.consonants === presamp.consonants &&
    cached.source.cv === presamp.alias.cv &&
    cached.source.vcvPad === presamp.alias.vcvPad
  ) {
    return cached;
  }
  const consonantByCv = new Map<string, PresampConsonantParams>();
  for (const consonant of presamp.consonants) {
    for (const cv of consonant.CVs) {
      if (!consonantByCv.has(cv)) consonantByCv.set(cv, consonant);
    }
  }
  const rules: PresampRules = {
    source: {
      vowels: presamp.vowels,
      consonants: presamp.consonants,
      cv: presamp.alias.cv,
      vcvPad: presamp.alias.vcvPad,
    },
    cvRegex: presamp.CVRegex,
    vcvRegex: presamp.VCVRegExp,
    vowelRegs: presamp.vowelRegs,
    consonantByCv,
  };
  presampRulesCache.set(presamp, rules);
  return rules;
};

/** 音源のpresamp.ini。存在しない場合はデフォルト値を返す */
const getPresamp = (vb: BaseVoiceBank): Presamp =>
  vb.presamp !== undefined ? vb.presamp : defaultPresamp;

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

/**
 * 子音がVCとクロスフェードするかを返す。
 * presamp.iniの`[CONSONANT]`のcrossfade値は、tsuruの実装(JPAutoPhonemizer)におけるクロスフェードの有無と逆の向きで扱う。
 * (crossfade=trueの子音はVCとクロスフェードせず、falseの子音はクロスフェードする)
 */
const isVCCrossfade = (consonant: PresampConsonantParams): boolean =>
  !consonant.crossfade;

/**
 * 後続ノートの原音設定が見つからない場合に使う、VCのノート部分の長さ(ms)。
 */
const DEFAULT_VC_LENGTH_MS = 60;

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

/**
 * suffix付きのエイリアスを優先して検索し、見つからなければsuffix無しのエイリアスを検索する。
 */
const lookupOtoWithSuffix = (
  vb: BaseVoiceBank,
  alias: string,
  suffix: string,
  notenum: number,
  voiceColor: string,
): OtoRecord | null => {
  if (suffix !== "") {
    const withSuffix = lookupOto(vb, alias + suffix, notenum, voiceColor);
    if (withSuffix) return withSuffix;
  }
  return lookupOto(vb, alias, notenum, voiceColor);
};

const voiceColorOf = (note: Note): string =>
  note.voiceColor ? note.voiceColor : "";

export class JPPresampPhonemizer extends BasePhonemizer {
  name = "phonemizer.JPPresampPhonemizer";
  /**
   * 直近に使用された音源。
   * autoFitParamやgetLastLengthは引数に音源を取らないが、VCの有無の判定には音源のotoが必要となるため保持する。
   * 判定結果自体はキャッシュせず、毎回ノート列とこの音源から計算する。
   */
  private vb: BaseVoiceBank | undefined = undefined;

  /**
   * 歌詞を解釈する前に、presamp.iniのREPLACEに従って歌詞を置き換える。
   * 歌詞の解釈(oto検索、直前の母音の判定、子音の判定)はすべてこの結果に対して行う。
   * 置き換えは歌詞全体との完全一致のみを対象とする。
   */
  protected normalizeLyric(lyric: string, presamp: Presamp): string {
    const replacements = presamp.replacements;
    if (Object.prototype.hasOwnProperty.call(replacements, lyric)) {
      const replaced = replacements[lyric];
      if (replaced !== undefined) return replaced;
    }
    return lyric;
  }

  /**
   * 歌詞に対応するoto(単独音・連続音・母音結合・R)を検索する。VCは検索しない。
   * @param note lyricを持つノート。直前のノートの情報を参照する。
   */
  protected getOtoRecord(
    vb: BaseVoiceBank,
    prevPhoneme: string,
    note: Note,
    lyric: string,
    notenum: number,
    voiceColor: string,
  ): OtoRecord | null {
    const presamp = getPresamp(vb);
    const rules = getRules(presamp);
    lyric = this.normalizeLyric(lyric, presamp);
    /** lyricが空文字列の場合nullを返す */
    if (lyric === "") {
      return null;
    }
    if (lyric === "R") {
      /** 休符はnotenumを前方ノートから引き継ぐ。prefix.mapの参照も前方ノートの音高で行う */
      return this.getEndingRecord(
        vb,
        presamp,
        prevPhoneme,
        note,
        note.prev ? this.getRenderNotenum(note.prev) : notenum,
        voiceColor,
      );
    }
    /** 変換要否を判定する。!マークがある場合変換しない */
    if (lyric.includes("!")) {
      return lookupOto(vb, lyric.replace("!", ""), notenum, voiceColor);
    }
    /** 入力されている歌詞からCV部分を抽出する。CV部分はmatch[2]に格納されるはず */
    const match = rules.cvRegex.exec(lyric);
    if (!match) return lookupOto(vb, lyric, notenum, voiceColor);
    const cvPart = match[2];
    const suffixPart = match[3];
    /** prefix.map無効フラグはmatch[2]に含まれてないため、別途含まれているか確認しておく*/
    const prefix = lyric.includes("?") ? "?" : "";
    const vcvPad = presamp.alias.vcvPad;
    const prev = note.prev;

    /** 前のノートからこのノートの子音へのVCが存在するか。子音が決まらない場合や、前のノートが休符などの場合は存在しない */
    const consonant = this.consonantOf(lyric, rules, null);
    const prevVC =
      consonant && prev && prevPhoneme !== "-"
        ? this.findVCRecord(vb, prevPhoneme, consonant.symbol, prev)
        : null;

    /**
     * 前のノートとsuffix,map,voiceColorの結合値が異なり、かつVCが存在する場合、CVVC変換はVCVよりも優先される。
     */
    if (prevVC) {
      const prevLyric = this.normalizeLyric(
        prev.lyric ? prev.lyric : "",
        presamp,
      );
      const prevMatch = rules.cvRegex.exec(prevLyric);
      const prevSuffix = prevMatch ? prevMatch[3] : "";
      const mapPart = vb.getSuffix(notenum, voiceColor);
      const prevMapPart = vb.getSuffix(prev.notenum, voiceColorOf(prev));
      if (
        suffixPart + voiceColor + mapPart !==
        prevSuffix + voiceColorOf(prev) + prevMapPart
      ) {
        const cvRecord = lookupOtoWithSuffix(
          vb,
          prefix + cvPart,
          suffixPart,
          notenum,
          voiceColor,
        );
        if (cvRecord) return cvRecord;
      }
    }

    /**
     * priorityに含まれる子音は、VCが存在する場合VCVを生成しない。
     * priorityはVCを優先する指定であり、VCが存在しなければ通常どおりVCVを使う。
     */
    const isPriority =
      consonant !== null && presamp.priority.includes(consonant.symbol);
    if (!(prevVC && isPriority)) {
      /** 連続音エイリアスの有無をチェックし、非nullならその値を返す */
      const vcvRecord = lookupOtoWithSuffix(
        vb,
        prefix + prevPhoneme + vcvPad + cvPart,
        suffixPart,
        notenum,
        voiceColor,
      );
      if (vcvRecord) return vcvRecord;
    }

    /** フレーズの先頭ノートではない場合、母音結合エイリアスの有無をチェックする */
    if (prevPhoneme !== "-") {
      const autoConnectCVRecord = lookupOtoWithSuffix(
        vb,
        prefix + "*" + vcvPad + cvPart,
        suffixPart,
        notenum,
        voiceColor,
      );
      if (autoConnectCVRecord) return autoConnectCVRecord;
    }

    /** 単独音用のエイリアスの有無をチェックする */
    const cvRecord = lookupOtoWithSuffix(
      vb,
      prefix + cvPart,
      suffixPart,
      notenum,
      voiceColor,
    );
    if (cvRecord) return cvRecord;

    /** いずれにも該当しない場合、入力値を返す。戻り値はnullの場合もあり得る */
    return lookupOto(vb, lyric, notenum, voiceColor);
  }

  /**
   * 休符(R)を語尾音として変換したotoを検索する。
   * presamp.iniのendingTypeがrestかautoで、直前の母音が決まる場合のみ存在し得る。見つからない場合はnullを返す(無音の休符となる)。
   */
  private getEndingRecord(
    vb: BaseVoiceBank,
    presamp: Presamp,
    prevPhoneme: string,
    note: Note,
    notenum: number,
    voiceColor: string,
  ): OtoRecord | null {
    if (presamp.endingType === "none" || presamp.endingType === "final") {
      return null;
    }
    if (prevPhoneme === "-") {
      return null;
    }
    const vowelType = presamp.vowels.find((v) => v.symbol === prevPhoneme);
    if (!vowelType) return null;
    /** 1つ前のノートのsuffixを求める */
    const prevLyric = note.prev
      ? this.normalizeLyric(note.prev.lyric ? note.prev.lyric : "", presamp)
      : "";
    const prevMatch = getRules(presamp).cvRegex.exec(prevLyric);
    const prevSuffix = prevMatch ? prevMatch[3] : "";
    /** %v%→prevPhoneme、%V%→母音を代表するCV、%VCPAD%→alias.vcPad、%VCVPAD%→alias.vcvPad */
    const alias = presamp.alias.endingRest
      .replace(/%v%/g, prevPhoneme)
      .replace(/%V%/g, vowelType.representative)
      .replace(/%VCPAD%/g, presamp.alias.vcPad)
      .replace(/%VCVPAD%/g, presamp.alias.vcvPad);
    return lookupOtoWithSuffix(vb, alias, prevSuffix, notenum, voiceColor);
  }

  /**
   * VC(前置母音-子音)のotoレコードを検索する。
   * エイリアスは`{前置母音}{vcPad}{子音}`とする。suffix付きを優先しsuffix無しにはフォールバックするが、
   * 子音のフォールバックや母音結合・単独音へのフォールバックは行わない。
   * @param consonant 子音を代表するローマ字
   * @param src notenum, voiceColor, suffix, prefix.map無効フラグの参照元ノート。VCを挿入するノートを渡す。
   */
  protected findVCRecord(
    vb: BaseVoiceBank,
    prevPhoneme: string,
    consonant: string,
    src: Note,
  ): OtoRecord | null {
    const presamp = getPresamp(vb);
    const lyric = this.normalizeLyric(src.lyric ? src.lyric : "", presamp);
    const match = getRules(presamp).cvRegex.exec(lyric);
    const suffixPart = match ? match[3] : "";
    const alias =
      (lyric.includes("?") ? "?" : "") +
      prevPhoneme +
      presamp.alias.vcPad +
      consonant;
    return lookupOtoWithSuffix(
      vb,
      alias,
      suffixPart,
      src.notenum,
      voiceColorOf(src),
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
      note,
      note.lyric,
      note.notenum,
      voiceColorOf(note),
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
    const prevPlan = this.planVC(note.prev);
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
     * 前のVCが次ノートとクロスフェードする(後方ノートの先行発声とオーバーラップがVCの子音部分の長さと一致する)場合、
     * 先行発声とオーバーラップはVCの子音部分の長さとする。VCの長さは原音設定値のみから決まるためUSTのPreUtteranceは参照しない。
     */
    if (prevPlan && isVCCrossfade(prevPlan.consonant)) {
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
    const presamp = getPresamp(vb);
    const rules = getRules(presamp);
    const match = rules.cvRegex.exec(
      this.normalizeLyric(note.lyric ? note.lyric : "", presamp),
    );
    if (!match) return "-";
    const found = rules.vowelRegs.find((v) => v.reg.test(match[2]));
    return found ? found.symbol : "-";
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
   * 歌詞とotoから子音を求める。
   * !が含まれる場合、歌詞や変換後のエイリアスが連続音の場合、CVが見つからない場合はnullを返す。
   * @param oto 変換後のoto。nullやundefinedの場合は参照しない。
   */
  private consonantOf(
    lyric: string,
    rules: PresampRules,
    oto: OtoRecord | null | undefined,
  ): PresampConsonantParams | null {
    /** !が含まれる場合は変換しない指定なので、直前へのVC挿入も行わない */
    if (lyric.includes("!")) return null;
    /** 入力値がVCVの場合はnullを返す */
    if (rules.vcvRegex.test(lyric)) return null;
    /** 変換値がVCVの場合もnullを返す。ただしotoが存在しない場合無視する */
    if (oto && rules.vcvRegex.test(oto.alias)) return null;
    /** CV要素が見つからなければnullを返す */
    const match = rules.cvRegex.exec(lyric);
    if (!match) return null;
    return rules.consonantByCv.get(match[2]) ?? null;
  }

  /**
   * 次の子音を取得する。presamp.iniがない音源ではデフォルト値のpresampを使う。
   * @param note 対象のノート
   * @param resolvedOto 対象のノートのエイリアスを再解決した結果。
   * 指定するとnote.otoではなくこれを参照する(nullはエイリアスが見つからなかったことを表す)。
   * @returns
   */
  getNextConsonant(
    note: Note,
    vb: BaseVoiceBank,
    resolvedOto?: OtoRecord | null,
  ): PresampConsonantParams | null {
    if (!note) return null;
    const presamp = getPresamp(vb);
    return this.consonantOf(
      this.normalizeLyric(note.lyric ? note.lyric : "", presamp),
      getRules(presamp),
      resolvedOto !== undefined ? resolvedOto : note.oto,
    );
  }

  /**
   * ノート末尾に挿入するVCの計画を返す。VCを挿入しない場合はnullを返す。
   * 結果はキャッシュせず、ノート列と音源から毎回計算する。
   *
   *  - ノート長Lが、VCのノート部分の長さVに最低クロスフェード長さ3つ分を加えた長さ以上であること。
   *  - VCの(先行発声 - オーバーラップ)が元ノートの保護範囲にかからないように、VCをautofitする。
   *    保護範囲 = max(min(L * VC_PROTECT_RATIO, 固定範囲の終端(ノート時間換算)), 最低クロスフェード長さ)
   *    固定範囲の終端 = max(F - atStp - atPreutter, 0)
   *    前側に使える余白 = L - V - 保護範囲
   *    余白が最低クロスフェード長さ未満の場合は挿入しない。
   *  - VCの先行発声がL - Vを超える場合(VCの頭がノート時間0より前に出る場合)は、
   *    オーバーラップの終端を保ったまま先行発声とオーバーラップを同量縮め、stpで補う。
   *  - 後続ノートの子音がpresamp.iniのpriorityに含まれる場合は、後続ノートがVCVとならずVCが必須となるため、
   *    Vの余裕・余白が不足していてもVを縮め、余白を0以上として挿入する。
   *
   * 休符(R)の場合は`- 子音`のVCを検索し、後続ノートのnotenum,voiceColor,suffix,?で検索する。
   *  - 語尾音に変換される休符(endingTypeがrestかauto)は、通常ノートと同じ保護範囲でinsertする。余白が足りない場合は挿入しない。
   *    語尾音を消さないため、split・replaceにはならない。
   *  - 無音の休符は、先頭の無音部を残せる場合はsplit、残せない場合はreplace(休符全体をVCに置き換える)。
   *
   * @param note VCを挿入するノート
   * @param vb UTAU音源。省略時は直近に使用された音源
   */
  planVC(
    note: Note | undefined,
    vb: BaseVoiceBank | undefined = this.vb,
  ): VCPlan | null {
    if (!vb || !note || !note.next) return null;
    const next = note.next;
    if (note.lyric === undefined || next.lyric === undefined) return null;
    const isRest = note.lyric === "R";
    /**
     * 歌詞から子音が決まらない場合(休符、VCV形式、!指定など)は、oto検索を行わずに終了する。
     * 変換後のエイリアスがVCVかどうかの判定は、nextOtoを解決した後のgetNextConsonantで行う。
     */
    if (!this.getNextConsonant(next, vb, null)) return null;
    const prevPhoneme = this.getLastPhoneme(note, vb);
    /** 後続ノートのエイリアスは毎回解決し直す。note.next.otoは古い場合や未解決の場合があるため参照しない */
    const nextOto: OtoRecord | null =
      this.getOtoRecord(
        vb,
        prevPhoneme,
        next,
        next.lyric,
        next.notenum,
        voiceColorOf(next),
      ) || null;
    const consonant = this.getNextConsonant(next, vb, nextOto);
    if (!consonant) return null;
    /** 休符の場合のみ、後置ノートの値(notenum,voiceColor,suffix,?)でVCを検索する */
    const record = this.findVCRecord(
      vb,
      prevPhoneme,
      consonant.symbol,
      isRest ? next : note,
    );
    if (!record) return null;

    const msLength = note.msLength;
    /** 語尾音に変換される休符の原音設定。無音の休符の場合はnull */
    const endingOto = isRest
      ? this.getOtoRecord(
          vb,
          note.prev ? note.prev.phonemizer.getLastPhoneme(note.prev, vb) : "-",
          note,
          "R",
          note.notenum,
          voiceColorOf(note),
        )
      : null;
    let vcLength = this.getVCTargetLength(note, record, consonant, nextOto);

    if (isRest && endingOto === null) {
      /** 無音の休符。VCのノート部分が休符より長い場合は休符の長さに縮める */
      const length = Math.min(vcLength, msLength);
      const gap = msLength - length;
      const needed = record.pre - record.overlap;
      if (gap > needed) {
        return {
          mode: "split",
          record,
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
        consonant,
        length,
        preutter: fit.preutter,
        overlap: fit.overlap,
        stp: fit.stp,
        silentLength: 0,
        gap,
      };
    }

    /** 語尾音に変換された休符は、VCが必須ではないためpriorityによる例外は適用しない */
    const isPriority =
      !isRest && getPresamp(vb).priority.includes(consonant.symbol);
    if (isPriority) {
      vcLength = Math.min(vcLength, msLength - VC_MIN_MARGIN_MS);
    } else if (msLength < vcLength + VC_MIN_MARGIN_MS) {
      return null;
    }
    if (vcLength <= 0) return null;

    const atPreutter = note.atPreutter ? note.atPreutter : 0;
    const atStp = note.atStp ? note.atStp : 0;
    const noteOto = isRest ? endingOto : note.oto;
    const fixedRange =
      (noteOto && Number.isFinite(noteOto.velocity) ? noteOto.velocity : 0) *
      note.velocityRate;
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
    if (space < MIN_CROSSFADE_MS && !isPriority) return null;
    let fit = this.vcAutoFitParam(note, record, vcLength, Math.max(space, 0));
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
      consonant,
      length: vcLength,
      preutter: fit.preutter,
      overlap: fit.overlap,
      stp: fit.stp,
      silentLength: 0,
      gap: 0,
    };
  }

  /**
   * ノートを後続のautofitに使うときの、前側に使える長さ(係数適用後)を返す。
   * VCが挿入されている場合はVCのノート部分の長さ(係数は1.0)、それ以外はノート長×(休符なら1.0、それ以外は0.5)。
   */
  private getPrevSpace(prev: Note): number {
    const plan = this.planVC(prev);
    if (plan) return plan.length;
    return prev.phonemizer.getLastLength(prev) * (prev.lyric === "R" ? 1 : 0.5);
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
    /** 無音の休符全体をVCに置き換える場合、リクエストはVCのみとなる */
    if (plan && plan.mode === "replace") {
      return [this.getVCRequest(note, plan, vb, flags, defaultValue)];
    }
    /** 無音の休符を分割する場合、リクエストは先頭の無音部とVCの2つとなる */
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
        this.getVCRequest(note, plan, vb, flags, defaultValue),
      ];
    }
    const atPreutter = note.atPreutter ? note.atPreutter : 0;
    const atStp = note.atStp ? note.atStp : 0;
    const prevPlan = note.prev ? this.planVC(note.prev, vb) : null;
    /** 次のノートが無音の休符で、休符全体がVCに置き換えられる場合、そのVCの先行発声とオーバーラップが後方ノートの値として振る舞う */
    const replacedNext = this.getReplacedNextTerms(note, vb);
    const params: {
      resamp: ResampRequest | undefined;
      append: AppendRequestBase;
    }[] = [{ resamp: undefined, append: undefined }];
    const cvPitch = this.getRenderPitch(note);
    /**
     * Note.outputMsは後方ノートのatPreutterとatOverlapを前提とした長さを返すが、次が休符(R)の場合は後方ノートの値を無視する。
     * VCを挿入する場合や、次の休符がVCに置き換えられる場合、次の休符が語尾音に変換されている場合はその前提と一致しないため、ここで求め直す。
     * 語尾音の先行発声による出力の延びは、前のノートの出力を同量縮めることで吸収し、ノート全体の長さを変えない。
     */
    const endingNext = this.getEndingNextTerms(note);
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
    } else if (endingNext) {
      cvOutputMs = Math.max(
        atPreutter + note.msLength - endingNext.preutter + endingNext.overlap,
        0,
      );
    }
    if (plan || replacedNext || endingNext) {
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
      params.push(
        this.getVCRequest(note, plan, vb, flags, defaultValue, cvPitch),
      );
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
        targetTone: noteNumToTone(this.getRenderNotenum(note)),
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
   * 音を出す際に使う音高を返す。休符(R)は語尾音に変換された場合に前方ノートの音高を引き継ぐ。
   * 前方ノートがない場合や休符以外は、ノート自身のnotenum。
   */
  private getRenderNotenum(note: Note): number {
    let n = note;
    while (n.lyric === "R" && n.prev !== undefined) {
      n = n.prev;
    }
    return n.notenum;
  }

  /**
   * レンダリング用のピッチ列を返す。休符が前方ノートの音高を引き継ぐ場合、
   * Noteの基準ピッチ計算が休符自身のnotenumを参照するため、計算の間だけnotenumを引き継ぎ先に差し替える。
   * 引き継ぎ先は休符の次のノートとの音高差や、前ノートからの音高差が0になる基準となる。
   */
  private getRenderPitch(note: Note): Array<number> {
    const renderNotenum = this.getRenderNotenum(note);
    if (renderNotenum === note.notenum) return note.getRenderPitch();
    const original = note.notenum;
    note.notenum = renderNotenum;
    try {
      return note.getRenderPitch();
    } finally {
      note.notenum = original;
    }
  }

  /**
   * 次のノートが語尾音に変換された休符である場合に、その語尾音が後方ノートとして振る舞う先行発声とオーバーラップを返す。
   * 語尾音の先行発声分の出力は、前のノートの出力を縮めて吸収する。
   */
  private getEndingNextTerms(
    note: Note,
  ): { preutter: number; overlap: number } | null {
    const next = note.next;
    if (!next || next.lyric !== "R" || next.oto === undefined) return null;
    return {
      preutter: next.atPreutter ? next.atPreutter : 0,
      overlap: next.atOverlap ? next.atOverlap : 0,
    };
  }

  /**
   * 次のノートが無音の休符で、その休符全体がVCに置き換えられる場合に、そのVCが後方ノートとして振る舞う先行発声とオーバーラップを返す。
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
   *   ただし語尾音に変換された休符は、挿入されるVCとクロスフェードしないためフェードアウトを変更しない。
   */
  private getCvEnvelope(
    note: Note,
    defaultValue: defaultParam,
    plan: VCPlan | null,
    prevPlan: VCPlan | null,
    replacedNext: { preutter: number; overlap: number } | null,
  ): { point: Array<number>; value: Array<number> } {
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
      if (isVCCrossfade(prevPlan.consonant)) {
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
      if (note.lyric !== "R") fadeOut(plan.overlap);
    } else if (replacedNext) {
      fadeOut(replacedNext.overlap);
    } else if (
      note.lyric !== "R" &&
      note.next !== undefined &&
      (note.next.lyric !== "R" || note.next.oto !== undefined) &&
      note.next.atOverlap >= 20
    ) {
      fadeOut(note.next.atOverlap);
    }
    return envelope;
  }

  /**
   * VCのリクエストを作る。
   * 休符に挿入する`- C`の場合は、後置ノートの値(notenum,flags,intensity,modulation)を使い、ピッチは平坦とし、
   * フラグにはpresamp.iniのconsonantFlagsを付加する。
   * @param note VCを挿入するノート(休符の場合もある)
   * @param plan VCの計画
   * @param cvPitch 自ノートのピッチ列。休符の場合は参照しない
   */
  private getVCRequest(
    note: Note,
    plan: VCPlan,
    vb: BaseVoiceBank,
    flags: string,
    defaultValue: defaultParam,
    cvPitch?: Array<number>,
  ): { resamp: ResampRequest; append: AppendRequestBase } {
    const isRest = note.lyric === "R";
    /** 休符の場合のみ、後置ノートの値を使う */
    const src = isRest ? note.next : note;
    const next = note.next;
    /** 後方ノートとクロスフェードする場合、後方ノートの先行発声とオーバーラップはVCの子音部分の長さとなる(_autoFitParamを参照) */
    const nextPreutter = isVCCrossfade(plan.consonant)
      ? plan.length
      : next.atPreutter
        ? next.atPreutter
        : 0;
    const nextOverlap = isVCCrossfade(plan.consonant)
      ? plan.length
      : next.atOverlap
        ? next.atOverlap
        : 0;
    const vcOutputMs = Math.max(
      plan.length + plan.preutter - nextPreutter + nextOverlap,
      0,
    );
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

    const baseFlags =
      src.flags !== null && src.flags !== undefined && src.flags !== ""
        ? src.flags
        : flags;
    /** `- C`が適用される部分のみ、consonantFlagsを付加する */
    const vcFlags = isRest
      ? baseFlags + getPresamp(vb).consonantFlags
      : baseFlags;
    const record = plan.record;
    const resamp = {
      inputWav:
        record.dirpath !== ""
          ? record.dirpath + "/" + record.filename
          : record.filename,
      targetTone: noteNumToTone(src.notenum),
      velocity: 100 /** VCのベロシティは固定値 */,
      flags: vcFlags,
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
    const requestedFadeOutMs = isVCCrossfade(plan.consonant) ? plan.length : 10;
    const fadeOutMs = Math.max(
      Math.min(requestedFadeOutMs, vcOutputMs - plan.overlap),
      0,
    );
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
   * - useCVLengthがfalseでVCの原音設定のblankが負の場合は、offsetからblankまでの長さからpreを引いた長さ。
   * - それ以外は、後方ノートの原音設定上の先行発声。
   *   blankが正の場合は正確な長さの取得にwavの解析が必要となるため、後方ノートの先行発声で代用する。
   * 後方ノートの原音設定が負のoverlapを持つ場合は、先行発声からoverlapを減ずる。
   * 後方ノートの先行発声は、後方ノートの子音速度による伸縮を反映する。
   * 後方ノートの原音設定が見つからない場合は、DEFAULT_VC_LENGTH_MSを返す。
   * @param nextOto 後方ノートの原音設定。省略時はnote.next.otoを参照する。nullは原音設定が見つからないことを表す。
   */
  getVCTargetLength(
    note: Note,
    vcOtoRecord: OtoRecord,
    consonantParam: PresampConsonantParams,
    nextOto?: OtoRecord | null,
  ): number {
    /** blankが負の数の場合、blankの絶対値はoffsetからblankまでの長さmsを意味する。 */
    if (!consonantParam.useCVLength && vcOtoRecord.blank < 0) {
      return vcOtoRecord.blank * -1 - vcOtoRecord.pre;
    }
    const resolvedNextOto = nextOto !== undefined ? nextOto : note.next?.oto;
    if (!resolvedNextOto) return DEFAULT_VC_LENGTH_MS;
    const base =
      resolvedNextOto.overlap < 0
        ? resolvedNextOto.pre - resolvedNextOto.overlap
        : resolvedNextOto.pre;
    return base * (note.next ? note.next.velocityRate : 1);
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
