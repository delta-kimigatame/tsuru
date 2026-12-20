import OtoRecord from "utauoto/dist/OtoRecord";
import { defaultNote } from "../../config/note";
import { defaultParam } from "../../types/note";
import { AppendRequestBase, ResampRequest } from "../../types/request";
import { noteNumToTone } from "../../utils/Notenum";
import { encodePitch } from "../../utils/pitch";
import { BasePhonemizer } from "../BasePhonemizer";
import { Note } from "../Note";
import { BaseVoiceBank } from "../VoiceBanks/BaseVoiceBank";

const reg = /^([^ぁ-んァ-ヶ・]*)(・?[ぁ-んァ-ヶ]+)([^ ]*)$/;
/** `a か`のように、前置要素(母音・語頭・撥音)と空白のあとにかなが続く明示的な連続音の歌詞、および`* あ`のような母音結合の歌詞。先頭の?(prefix.map無効)を許す */
const explicitVcvReg = /^\??[-aiueonN*] [ぁ-んァ-ヶ・]/;
/** `a k`のように、前置要素と空白のあとに子音が続く明示的なVCの歌詞。先頭の?(prefix.map無効)を許す */
const explicitVcReg = /^\??[-aiueonN*] ([^ぁ-んァ-ヶ・\s]+)$/;
/** VCで終わるノートの直後のノートが、直前の音素として受け取る値。VCは子音で終わるため連続音ではなく単独音として解決する */
const AFTER_VC_PHONEME = "(VC)";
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

/**
 * 連続音(VCV)と単独音(CV)のみを対象とする日本語のphonemizer。
 */
export class JPCVorVCVPhonemizer extends BasePhonemizer {
  name = "phonemizer.JPCVorVCVPhonemizer";

  /**
   * 歌詞を解釈する前に、歌詞を平仮名などの標準的な表記へ正規化する。
   * 歌詞の解釈(oto検索、直前の母音の判定)はすべてこの結果に対して行う。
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
      return vb.getOtoRecord(lyric.replace("!", ""), notenum, voiceColor);
    }
    /**
     * 歌詞に明示された連続音(a か)や母音結合(* あ)は、有効なエイリアスであれば直前の音素に関わらずそのまま尊重する。
     * 見つからない場合は、従来どおり自動変換にフォールバックする。
     */
    if (explicitVcvReg.test(lyric)) {
      const explicitRecord = vb.getOtoRecord(lyric, notenum, voiceColor);
      if (explicitRecord) return explicitRecord;
    }
    /** 入力されている歌詞からCV部分を抽出する。CV部分はmatch[2]に格納されるはず */
    const match = reg.exec(lyric);
    if (!match) return vb.getOtoRecord(lyric, notenum, voiceColor);
    const cvPart = match[2];
    const suffixPart = match[3];
    /** prefix.map無効フラグはmatch[2]に含まれてないため、別途含まれているか確認しておく*/
    const noPrefixMap: boolean = lyric.includes("?");
    /** 直前がVCの場合、VCは子音で終わるため連続音や母音結合は検索せず、単独音として解決する */
    const afterVc = prevPhoneme === AFTER_VC_PHONEME;

    /** suffix付き連続音のエイリアスの有無をチェックし、非nullならその値を返す */
    const withSuffixVCVRecord = afterVc
      ? null
      : vb.getOtoRecord(
          (noPrefixMap ? "?" : "") + prevPhoneme + " " + cvPart + suffixPart,
          notenum,
          voiceColor,
        );
    if (withSuffixVCVRecord) return withSuffixVCVRecord;

    /** 連続音エイリアスの有無をチェックし、非nullならその値を返す */
    const VCVRecord = afterVc
      ? null
      : vb.getOtoRecord(
          (noPrefixMap ? "?" : "") + prevPhoneme + " " + cvPart,
          notenum,
          voiceColor,
        );
    if (VCVRecord) return VCVRecord;

    /** フレーズの先頭ノートではない場合、母音結合エイリアスの有無をチェックする */
    if (prevPhoneme !== "-" && !afterVc) {
      const withSuffixAutoConnectCVRecord = vb.getOtoRecord(
        (noPrefixMap ? "?" : "") + "* " + cvPart + suffixPart,
        notenum,
        voiceColor,
      );
      if (withSuffixAutoConnectCVRecord) return withSuffixAutoConnectCVRecord;
      const autoConnectCVRecord = vb.getOtoRecord(
        (noPrefixMap ? "?" : "") + "* " + cvPart,
        notenum,
        voiceColor,
      );
      if (autoConnectCVRecord) return autoConnectCVRecord;
    }

    /** 単独音用のエイリアスの有無をチェックする */
    const withSuffixCVRecord = vb.getOtoRecord(
      (noPrefixMap ? "?" : "") + cvPart + suffixPart,
      notenum,
      voiceColor,
    );
    if (withSuffixCVRecord) return withSuffixCVRecord;

    const CVRecord = vb.getOtoRecord(
      (noPrefixMap ? "?" : "") + cvPart,
      notenum,
      voiceColor,
    );

    if (CVRecord) return CVRecord;

    /** いずれにも該当しない場合、入力値を返す。戻り値はnullの場合もあり得る */
    return vb.getOtoRecord(lyric, notenum, voiceColor);
  }
  protected _getNotesCount(vb: BaseVoiceBank, note: Note): number {
    return 1;
  }

  protected _applyOto(note: Note, vb: BaseVoiceBank): void {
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
    const prevMsLength =
      note.prev.phonemizer.getLastLength(note.prev) *
      (note.prev.lyric === "R" ? 1 : 0.5);
    const realPreutter =
      (note.preutter !== undefined ? note.preutter : note.otoPreutter) * rate;
    const realOverlap =
      (note.overlap !== undefined ? note.overlap : note.otoOverlap) * rate;
    const realStp = note.stp !== undefined ? note.stp : 0;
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
  protected _getLastLength(note: Note): number {
    return note.msLength;
  }

  /**
   * レンダリング用のエンベロープを返す。ノートのエンベロープやdefaultValue.envelopeは変更しない。
   * - 頭のフェードイン(p1,p2): 前のノートが休符でなく、かつオーバーラップが20ms以上の場合にオーバーラップの長さ。
   * - 末尾のフェードアウト(p3,p4): 次のノートが休符でなく、かつ次のノートのオーバーラップが20ms以上の場合にそのオーバーラップの長さ。
   */
  protected getRenderEnvelope(
    note: Note,
    defaultValue: defaultParam,
  ): { point: Array<number>; value: Array<number> } {
    const base = note.envelope ? note.envelope : defaultValue.envelope;
    const envelope = { point: [...base.point], value: [...base.value] };
    while (envelope.point.length < 3) {
      envelope.point.push(defaultNote.envelope.point[envelope.point.length]);
    }
    while (envelope.value.length < 4) {
      envelope.value.push(defaultNote.envelope.value[envelope.value.length]);
    }
    if (
      note.prev !== undefined &&
      note.prev.lyric !== "R" &&
      note.atOverlap >= 20
    ) {
      envelope.point[0] = 0;
      envelope.value[0] = 0;
      envelope.point[1] = note.atOverlap;
      envelope.value[1] = 100;
    }
    if (
      note.next !== undefined &&
      note.next.lyric !== "R" &&
      note.next.atOverlap >= 20
    ) {
      envelope.point[2] = note.next.atOverlap;
      envelope.value[2] = 100;
      envelope.point[3] = 0;
      envelope.value[3] = 0;
    }
    return envelope;
  }

  protected _getRequestParamm(
    vb: BaseVoiceBank,
    note: Note,
    flags: string,
    defaultValue: defaultParam,
  ): { resamp: ResampRequest | undefined; append: AppendRequestBase }[] {
    if (note.oto === undefined) {
      note.applyOto(vb);
    } else {
      note.autoFitParam();
    }
    /** 後続ノートのatOverlapは末尾のフェードアウトに使うため、あらかじめ最新の値に更新しておく */
    if (note.next !== undefined) {
      note.next.autoFitParam();
    }
    const envelope = this.getRenderEnvelope(note, defaultValue);
    const params = [{ resamp: undefined, append: undefined }];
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
        targetMs: note.targetLength,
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
        pitches: encodePitch(note.getRenderPitch()),
      } as ResampRequest;
    }
    if (note.oto !== undefined && note.direct) {
      params[0]["append"] = {
        inputWav:
          note.oto.dirpath !== ""
            ? note.oto.dirpath + "/" + note.oto.filename
            : note.oto.filename,
        stp: note.atStp + note.oto.offset,
        length: note.outputMs,
        envelope,
        overlap: note.atOverlap,
      } as AppendRequestBase;
    } else if (note.oto !== undefined) {
      params[0]["append"] = {
        stp: note.atStp,
        length: note.outputMs,
        envelope,
        overlap: note.atOverlap,
      } as AppendRequestBase;
    } else {
      params[0]["append"] = {
        stp: 0,
        length: note.outputMs,
        envelope: { point: [0, 0], value: [] },
        overlap: 0,
      } as AppendRequestBase;
    }
    return params;
  }
}
