import { defaultParam } from "../types/note";
import { AppendRequestBase, ResampRequest } from "../types/request";
import { Note } from "./Note";
import { BaseVoiceBank } from "./VoiceBanks/BaseVoiceBank";

/**
 * decomposeで新しく作るノートに設定できる入力値。
 * Noteの公開setterで設定できる値に限る。指定しなかった値は設定しない。
 */
export interface DecomposeOverrides {
  notenum?: number;
  voiceColor?: string;
  flags?: string;
  intensity?: number;
  modulation?: number;
  velocity?: number;
  preutter?: number;
  overlap?: number;
  stp?: number;
  envelope?: { point: Array<number>; value: Array<number> };
}

/**
 * ノートを分割した結果の1区間。
 */
export interface DecomposeSegment {
  /** 区間の長さ(ms)。すべての区間の合計はノートの長さ(msLength)と一致させる */
  ms: number;
  /** 区間のノートの歌詞 */
  lyric: string;
  /**
   * 区間のノートへ設定する入力値。
   * 先頭の区間は元のノートのパラメータを引き継ぎ、これで上書きする。
   * それ以外の区間は、これで指定した値以外は未設定となる。
   */
  overrides?: DecomposeOverrides;
}

/**
 * phonemizerを作成するための抽象クラス
 *
 * このプロジェクトを継承した個別の処理はsrc/lib/Phonemizer[名前].tsに保存されることが期待されます。
 * phonemizer名はsrc/i18n/ja.tsなどの言語リソースファイルにおいて、phonemizer.[処理クラス名]に作成してください。
 */
export abstract class BasePhonemizer {
  /**
   * このphonemizerの名称
   */
  abstract name: string;

  constructor() {}

  /**
   * 合成に必要なパラメータを返す処理のphonemizer固有の実装部分
   * @param vb UTAU音源
   * @param note 合成するノート
   * @param flags プロジェクトのフラグ設定
   * @param defaultValue ノートのデフォルト値
   * @returns エンジンに渡すための値
   */
  protected abstract _getRequestParamm(
    vb: BaseVoiceBank,
    note: Note,
    flags: string,
    defaultValue: defaultParam,
  ): {
    resamp: ResampRequest | undefined;
    append: AppendRequestBase;
  }[];
  /**
   * 内部ノートの最後の要素の長さを返す処理のphonemizer固有の実装部分
   * 内部ノートの最後の要素の長さは、次のノートの先行発声やオーバーラップを自動調節する処理に必要となる。
   * @param note 対象ノート
   * @returns ノート長(ms)
   */
  protected abstract _getLastLength(note: Note): number;

  /**
   * 内部ノートの最後のphonemeを返す処理のphonemizer固有の実装部分
   * @param note 対象ノート
   * @param vb UTAU音源
   * @returns phoneme
   */
  protected abstract _getLastPhoneme(note: Note, vb: BaseVoiceBank): string;

  /**
   * 原音設定値を読み込んでatPre,atOve,atStp,atAlias,atFileNameを更新する処理のphonemizer固有の実装部分
   * @param note 変更するノート
   * @param vb UTAU音源
   */
  protected abstract _applyOto(note: Note, vb: BaseVoiceBank): void;

  /**
   * pre,ove,stp,velocity,prev.length,prev.tempoを勘案して、atpre,atove,atstpを更新する処理のphonemizer固有の実装部分
   */
  protected abstract _autoFitParam(note: Note): void;

  protected abstract _getNotesCount(vb: BaseVoiceBank, note: Note): number;

  /**
   * 合成に必要なパラメータを返す処理のエンドポイント
   * @param vb UTAU音源
   * @param note 合成するノート
   * @param flags プロジェクトのフラグ設定
   * @param defaultValue ノートのデフォルト値
   * @returns エンジンに渡すための値
   */
  public getRequestParam(
    vb: BaseVoiceBank,
    note: Note,
    flags: string,
    defaultValue: defaultParam,
  ): {
    resamp: ResampRequest | undefined;
    append: AppendRequestBase;
  }[] {
    return this._getRequestParamm(vb, note, flags, defaultValue);
  }

  /**
   * 内部ノートの最後の要素の長さを返す処理のエンドポイント
   * 内部ノートの最後の要素の長さは、次のノートの先行発声やオーバーラップを自動調節する処理に必要となる。
   * @param note 対象ノート
   * @returns ノート長(ms)
   */
  public getLastLength(note: Note): number {
    return this._getLastLength(note);
  }

  /**
   * 内部ノートの最後のphonemeを返す処理のエンドポイント
   * @param note 対象ノート
   * @param vb UTAU音源
   * @returns phoneme
   */
  public getLastPhoneme(note: Note | undefined, vb: BaseVoiceBank): string {
    return this._getLastPhoneme(note, vb);
  }

  /**
   * 原音設定値を読み込んでatPre,atOve,atStp,atAlias,atFileNameを更新する処理のエンドポイント
   * @param note 変更するノート
   * @param vb UTAU音源
   */
  public applyOto(note: Note, vb: BaseVoiceBank): void {
    this._applyOto(note, vb);
  }

  /**
   * pre,ove,stp,velocity,prev.length,prev.tempoを勘案して、atpre,atove,atstpを更新します。
   * @throws prev.length,prev.lyric,prev.tempoのいずれかが未定義の場合
   */
  public autoFitParam(note: Note): void {
    this._autoFitParam(note);
  }

  public getNotesCount(vb: BaseVoiceBank, note: Note): number {
    return this._getNotesCount(vb, note);
  }

  /**
   * 歌詞自動変換の結果を歌詞に書き出す(歌詞自動変換を適用する)際の、歌詞の候補を優先順に返す。
   * 呼び出し側は、先頭から順に「どの文脈でも同じ原音設定に解決されるか」を検証し、最初に通った候補を採用する。
   * どれも通らなければ元の歌詞を保つため、先頭は常に元の歌詞とする。
   * 歌詞の文法(!や?などの記法)を知っているphonemizerは、このメソッドを上書きして候補を追加できる。
   * @param note 対象のノート。applyOto済みで、note.otoが現在の文脈における解決結果であること
   * @param vb UTAU音源
   * @returns 歌詞の候補。重複しない
   */
  public getBakeLyricCandidates(note: Note, vb: BaseVoiceBank): string[] {
    const candidates: string[] = [note.lyric];
    const oto = note.oto;
    if (oto) {
      const alias = oto.alias !== "" ? oto.alias : note.lyric;
      const prefixMap =
        typeof vb.getPrefixMap === "function"
          ? vb.getPrefixMap(
              note.notenum,
              note.voiceColor ? note.voiceColor : "",
            )
          : { prefix: "", suffix: "" };
      /** prefix.mapは音高とボイスカラーに追従する層なので、適用済みのprefix/suffixを除いたエイリアスを優先する */
      if (
        (prefixMap.prefix !== "" || prefixMap.suffix !== "") &&
        alias.length > prefixMap.prefix.length + prefixMap.suffix.length &&
        alias.startsWith(prefixMap.prefix) &&
        alias.endsWith(prefixMap.suffix)
      ) {
        candidates.push(
          alias.slice(
            prefixMap.prefix.length,
            alias.length - prefixMap.suffix.length,
          ),
        );
      }
      candidates.push(alias, `?${alias}`);
    }
    return Array.from(new Set(candidates));
  }

  /**
   * ノートを、このphonemizerが合成時に内部で分割して扱う区間に分解する(歌詞自動変換を適用する際に使う)。
   * 分割しない場合はnullを返す。区間ごとの長さ・歌詞・新規ノートの入力値だけを宣言し、
   * tickへの配分、ピッチやビブラートの引き継ぎ、結果の検証は呼び出し側が行う。
   *
   * 契約: 返した区間をそのまま実ノートとして並べたとき、同じphonemizerのgetRequestParamが、
   * 分割前のノートと(許容差内で)同じ結果を返すこと。満たせない場合は呼び出し側の検証で分割が取り消される。
   * @param note 対象のノート。applyOto済みであること
   * @param vb UTAU音源
   * @returns 区間の配列。分割しない場合はnull
   */
  public decompose(note: Note, vb: BaseVoiceBank): DecomposeSegment[] | null {
    return null;
  }
}
