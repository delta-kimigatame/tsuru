import { defaultNote } from "../../config/note";
import { AppendRequestBase, ResampRequest } from "../../types/request";
import { decodePitch } from "../../utils/pitch";
import { BaseBatchProcess } from "../BaseBatchProcess";
import {
  BasePhonemizer,
  DecomposeOverrides,
  DecomposeSegment,
} from "../BasePhonemizer";
import { LogLevel } from "../Logging";
import { Note } from "../Note";
import { BaseVoiceBank } from "../VoiceBanks/BaseVoiceBank";

type Request = {
  resamp: ResampRequest | undefined;
  append: AppendRequestBase;
};

type Unit = {
  source: Note;
  pieces: Note[];
};

/** 分割した結果。後続ノートのピッチ曲線を書き換えた場合は、書き換え後の後続ノートを持つ */
type UnitResult = {
  pieces: Note[];
  rewrittenNext?: Note;
};

type PitchMode = "" | "s" | "r" | "j";

/**
 * 後続ノートのmode2ピッチ曲線を、分割で生じる末尾のpieceと後続ノートに振り分ける際の切断点。
 * 切断する区間は、切断点より前(wa, ma)と後(wb, mb)に分かれる。waが0の場合は区間の始点で切断する。
 */
type CutPoint = {
  /** 切断する区間のindex */
  j: number;
  /** 切断点(後続ノートの頭を0とするms) */
  c: number;
  wa: number;
  ma: PitchMode;
  wb: number;
  mb: PitchMode;
  /** 切断点での、前のノートを基準とした音高(cent) */
  valueAtCut: number;
};

/**
 * 歌詞自動変換(Phonemizer)の結果を実際のノートに書き出す(焼き込む)。
 * 書き出した後もPhonemizerは有効なまま、書き出す前と同じ合成結果になる変換だけを適用する。
 * 適用できない変換は元のノートを保つ。
 *
 * 特定のPhonemizerの文法や分割ルールはここに書かない。Phonemizerの知識は
 * BasePhonemizer.getBakeLyricCandidates と BasePhonemizer.decompose だけに置き、
 * ここでは「書き出した後のノート列が、書き出す前と同じgetRequestParamを返すか」という
 * Phonemizerに依存しない検証だけで採否を決める。
 */
export class ApplyPhonemizerBatchProcess extends BaseBatchProcess<void> {
  title = "batchprocess.applyPhonemizerBatchProcess.title";
  summary = "total:歌詞自動変換を適用";

  /** 文脈を変えて原音設定の解決結果を確かめる際の、probeノートの最大数 */
  private static readonly MAX_PROBES = 32;
  /** ピッチ比較の許容差(cent) */
  private static readonly PITCH_TOLERANCE_CENT = 15;
  /** ピッチ比較で、各リクエストの両端から除外する時間(ms) */
  private static readonly PITCH_EDGE_GUARD_MS = 10;
  /** targetMsの許容差(ms)。resampの出力長は50ms単位に丸められる */
  private static readonly TARGET_MS_TOLERANCE = 50;
  /** ピッチ曲線を末尾のpieceから後続ノートへ受け渡す、曲線の終点以降に足す区間の長さ(ms) */
  private static readonly HANDOVER_MS = 10;
  /** 同一のリクエストとみなすresampのフィールド */
  private static readonly RESAMP_KEYS: Array<keyof ResampRequest> = [
    "inputWav",
    "targetTone",
    "velocity",
    "flags",
    "offsetMs",
    "fixedMs",
    "cutoffMs",
    "intensity",
    "modulation",
    "tempo",
  ];

  /**
   * ノート列にPhonemizerの変換結果を書き出す。
   * 各ノートは元のノートのindexを引き継ぐため、呼び出し側は同じindexのノート群を元のノートの置き換えとして扱える。
   * 総length・合成内容(getRequestParam)が変わる変換は適用されない。
   * @param notes 対象のノート。prev/nextが元のプロジェクトの並びを指していること
   */
  protected _process(notes: Note[]): Note[] {
    const vb = this.vb;
    if (vb === undefined) {
      this.log("vbがロードされていないため何も適用しません", LogLevel.WARN);
      return notes.map((n) => n.deepCopy());
    }
    if (notes.length === 0) return [];
    const probes = this.buildProbes(notes, vb);
    const selected = new Set(notes);
    /** 直前のノートの分割に伴い、ピッチ曲線を書き換えたノート(元のノート → 書き換え後) */
    const rewritten = new Map<Note, Note>();
    const units: Unit[] = [];
    notes.forEach((source, k) => {
      const left =
        k > 0 && units[k - 1].source === source.prev
          ? units[k - 1].pieces
          : undefined;
      const work = rewritten.get(source) ?? source;
      let pieces: Note[];
      try {
        const result = this.processUnit(
          source,
          work,
          left,
          vb,
          probes,
          selected,
        );
        pieces = result.pieces;
        if (result.rewrittenNext !== undefined && source.next !== undefined) {
          rewritten.set(source.next, result.rewrittenNext);
        }
      } catch (e) {
        this.log(`ノート#${source.index}の処理で例外:${e}`, LogLevel.WARN);
        pieces = [this.cloneNote(work)];
      }
      units.push({ source, pieces });
    });
    return units.flatMap((u) => u.pieces);
  }

  /**
   * Noteを複製する。deepCopyはphonemizerを複製しないため明示的に引き継ぐ。
   */
  private cloneNote(note: Note): Note {
    const copy = note.deepCopy();
    copy.phonemizer = note.phonemizer;
    return copy;
  }

  /**
   * 配列の並びどおりにprev/nextを張り直す。両端の外側はundefinedとする。
   */
  private linkChain(chain: Note[]): void {
    chain.forEach((n, i) => {
      n.prev = i === 0 ? undefined : chain[i - 1];
      n.next = i === chain.length - 1 ? undefined : chain[i + 1];
    });
  }

  /**
   * 原音設定の解決結果が同じかを比較するためのキー
   */
  private keyOfOto(oto: Note["oto"]): string {
    return oto === undefined
      ? ""
      : [
          oto.dirpath,
          oto.filename,
          oto.alias,
          oto.offset,
          oto.velocity,
          oto.blank,
          oto.pre,
          oto.overlap,
        ].join("|");
  }

  /**
   * 直前のノートを入れ替えながら解決結果を確かめるための、probeノートを作る。
   * プロジェクトに現れる「最後のphoneme」ごとに1つずつ、最大MAX_PROBES個。
   */
  private buildProbes(targets: Note[], vb: BaseVoiceBank): Note[] {
    const head: Note[] = [];
    for (let n = targets[0].prev; n !== undefined; n = n.prev) head.push(n);
    const tail: Note[] = [];
    for (
      let n = targets[targets.length - 1].next;
      n !== undefined;
      n = n.next
    ) {
      tail.push(n);
    }
    const probes = new Map<string, Note>();
    [...head, ...targets, ...tail].forEach((n) => {
      if (probes.size >= ApplyPhonemizerBatchProcess.MAX_PROBES) return;
      let phoneme: string;
      try {
        phoneme = n.phonemizer.getLastPhoneme(n, vb);
      } catch {
        return;
      }
      if (!probes.has(phoneme)) {
        const probe = this.cloneNote(n);
        probe.prev = undefined;
        probe.next = undefined;
        probes.set(phoneme, probe);
      }
    });
    return Array.from(probes.values());
  }

  /**
   * 歌詞candidateが、実際の文脈でも別の文脈でも同じ原音設定に解決されるかを確かめる。
   * 実際の文脈で同じになるだけでは何も保証できないため、直前のノートを入れ替えても確かめる。
   */
  private isStableLyric(
    piece: Note,
    candidate: string,
    expectedKey: string,
    vb: BaseVoiceBank,
    probes: Note[],
  ): boolean {
    const phonemizer = piece.phonemizer;
    const q = this.cloneNote(piece);
    q.next = undefined;
    q.lyric = candidate;
    const contexts: Array<{ prev: Note | undefined; next: Note | undefined }> =
      [
        { prev: piece.prev, next: piece.next },
        { prev: undefined, next: undefined },
        ...probes.map((p) => ({ prev: p, next: undefined })),
      ];
    return contexts.every((ctx) => {
      q.prev = ctx.prev;
      q.next = ctx.next;
      phonemizer.applyOto(q, vb);
      return this.keyOfOto(q.oto) === expectedKey;
    });
  }

  /**
   * pieceの歌詞を、文脈に依存しない形に書き換える。
   * @returns "kept": 元の歌詞のまま安定 / "baked": 書き換えた / "unstable": どの候補も安定せず元の歌詞を保った / "none": 原音設定が解決されず対象外
   */
  private bakeLyric(
    piece: Note,
    vb: BaseVoiceBank,
    probes: Note[],
  ): "kept" | "baked" | "unstable" | "none" {
    piece.applyOto(vb);
    if (piece.oto === undefined) return "none";
    const original = piece.lyric;
    const expectedKey = this.keyOfOto(piece.oto);
    const candidates = piece.phonemizer.getBakeLyricCandidates(piece, vb);
    for (const candidate of candidates) {
      if (this.isStableLyric(piece, candidate, expectedKey, vb, probes)) {
        if (candidate !== original) {
          piece.lyric = candidate;
          piece.applyOto(vb);
          return "baked";
        }
        return "kept";
      }
    }
    return "unstable";
  }

  /**
   * 区間のmsをtickに配分する。累積で丸めるため合計はノートのlengthと一致する。
   * 区間のmsの合計がノート長と合わない、もしくは1tick未満の区間が生じる場合はnull。
   */
  private allocateTicks(
    note: Note,
    segments: DecomposeSegment[],
  ): number[] | null {
    const tickPerMs = note.tempo / 125;
    const totalMs = segments.reduce((sum, s) => sum + s.ms, 0);
    if (
      segments.some((s) => !Number.isFinite(s.ms) || s.ms <= 0) ||
      Math.abs(totalMs - note.msLength) > Math.max(0.5 / tickPerMs, 1e-6)
    ) {
      return null;
    }
    const lengths: number[] = [];
    let cumulativeMs = 0;
    let previousTick = 0;
    segments.forEach((s, i) => {
      cumulativeMs += s.ms;
      const tick =
        i === segments.length - 1
          ? note.length
          : Math.round(cumulativeMs * tickPerMs);
      lengths.push(tick - previousTick);
      previousTick = tick;
    });
    return lengths.every((l) => l >= 1) ? lengths : null;
  }

  /**
   * 元のノートのビブラートを、ノートのうち[a,b](ms)を担当するpieceのビブラート指定に変換する。
   * @returns 指定文字列 / undefined: この区間にビブラートはない / null: 再現できない
   */
  private pieceVibrato(
    source: Note,
    a: number,
    b: number,
    isLast: boolean,
  ): string | undefined | null {
    const v = source.vibrato;
    const total = source.msLength;
    const start = (total * (100 - v.length)) / 100;
    const span = total - start;
    if (v.length <= 0 || span <= 0 || b <= start) return undefined;
    const fadeIn = (span * v.fadeInTime) / 100;
    const fadeOut = (span * v.fadeOutTime) / 100;
    const eps = 0.5;
    const from = Math.max(a, start);
    const len = b - from;
    if (len <= 0) return undefined;
    let fadeInPercent = 0;
    if (a <= start) {
      // フェードインがこのpieceの中で終わらないと、割合では再現できない
      if (start + fadeIn > b + eps) return null;
      fadeInPercent = (100 * fadeIn) / len;
    } else if (start + fadeIn > from + eps) {
      return null;
    }
    let fadeOutPercent = 0;
    if (isLast) {
      if (total - fadeOut < from - eps) return null;
      fadeOutPercent = (100 * fadeOut) / len;
    } else if (b > total - fadeOut + eps) {
      return null;
    }
    const rawPhase = v.phase + (100 * (from - start)) / v.cycle;
    const phase = rawPhase - 100 * Math.round(rawPhase / 100);
    const lengthPercent = (100 * len) / (b - a);
    return [
      lengthPercent,
      v.cycle,
      v.depth,
      fadeInPercent,
      fadeOutPercent,
      phase,
      v.height,
    ].join(",");
  }

  private applyOverrides(piece: Note, o: DecomposeOverrides | undefined) {
    if (o === undefined) return;
    if (o.notenum !== undefined) piece.notenum = o.notenum;
    if (o.voiceColor !== undefined) piece.voiceColor = o.voiceColor;
    if (o.flags !== undefined) piece.flags = o.flags;
    if (o.intensity !== undefined) piece.intensity = o.intensity;
    if (o.modulation !== undefined) piece.modulation = o.modulation;
    if (o.velocity !== undefined) piece.velocity = o.velocity;
    if (o.preutter !== undefined) piece.preutter = o.preutter;
    if (o.overlap !== undefined) piece.overlap = o.overlap;
    if (o.stp !== undefined) piece.stp = o.stp;
    if (o.envelope !== undefined) piece.setEnvelope(o.envelope);
  }

  /**
   * 区間の宣言から、分割後のノート列を作る。
   * 先頭のpieceは元のノートを引き継ぎ、それ以外は新規ノートに宣言された入力値だけを与える。
   * ポルタメント(mode2)は先頭に残し、ビブラートはpieceごとに再計算する。
   * 長さの配分やビブラートを再現できない場合はnullを返す。
   */
  private buildPieces(
    source: Note,
    segments: DecomposeSegment[],
  ): Note[] | null {
    const lengths = this.allocateTicks(source, segments);
    if (lengths === null) return null;
    const tickPerMs = source.tempo / 125;
    const pieces: Note[] = [];
    let startTick = 0;
    for (let i = 0; i < segments.length; i++) {
      const isFirst = i === 0;
      const isLast = i === segments.length - 1;
      const endTick = startTick + lengths[i];
      let piece: Note;
      if (isFirst) {
        piece = source.deepCopy();
        piece.prev = undefined;
        piece.next = undefined;
        piece.length = lengths[i];
        piece.lyric = segments[i].lyric;
        if (!isLast) piece.regionEnd = undefined;
      } else {
        piece = new Note();
        piece.tempo = source.tempo;
        piece.hasTempo = false;
        piece.notenum = source.notenum;
        piece.length = lengths[i];
        piece.lyric = segments[i].lyric;
        if (isLast) piece.regionEnd = source.regionEnd;
      }
      this.applyOverrides(piece, segments[i].overrides);
      piece.phonemizer = source.phonemizer;
      piece.index = source.index;
      if (source.vibrato !== undefined) {
        const vibrato = this.pieceVibrato(
          source,
          startTick / tickPerMs,
          endTick / tickPerMs,
          isLast,
        );
        if (vibrato === null) return null;
        piece.vibrato = vibrato;
      }
      pieces.push(piece);
      startTick = endTick;
    }
    return pieces;
  }

  private timeline(requests: Request[]) {
    const pos: number[] = [];
    requests.forEach((r, i) => {
      pos.push(
        i === 0
          ? 0
          : pos[i - 1] + requests[i - 1].append.length - r.append.overlap,
      );
    });
    const last = requests.length - 1;
    const end = last >= 0 ? pos[last] + requests[last].append.length : 0;
    return { pos, end };
  }

  /** 時刻tau(ms)における、requestのピッチ(cent)。配列の範囲外ならundefined */
  private pitchAt(
    pitches: number[],
    zeroMs: number,
    spanMs: number,
    tau: number,
  ): number | undefined {
    const x = (tau - zeroMs) / spanMs;
    if (x < 0) return undefined;
    const i = Math.floor(x);
    if (i + 1 >= pitches.length) return undefined;
    const r = x - i;
    return pitches[i] * (1 - r) + pitches[i + 1] * r;
  }

  /**
   * 2つのリクエスト列が同じ合成内容かを確かめる。
   * @returns 一致するならnull、違いがあるならその内容
   */
  private compareRequests(
    before: Request[],
    after: Request[],
    tolMs: number,
  ): string | null {
    if (before.length !== after.length) {
      return `request count ${before.length} != ${after.length}`;
    }
    const tb = this.timeline(before);
    const ta = this.timeline(after);
    if (Math.abs(tb.end - ta.end) > tolMs * 2) {
      return `end ${tb.end} != ${ta.end}`;
    }
    for (let i = 0; i < before.length; i++) {
      const x = before[i];
      const y = after[i];
      if ((x.resamp === undefined) !== (y.resamp === undefined)) {
        return `request ${i}: resamp presence`;
      }
      if (x.append.inputWav !== y.append.inputWav) {
        return `request ${i}: append.inputWav`;
      }
      if (
        Math.abs(x.append.stp - y.append.stp) > tolMs ||
        Math.abs(x.append.length - y.append.length) > tolMs ||
        Math.abs(x.append.overlap - y.append.overlap) > tolMs
      ) {
        return `request ${i}: append stp/length/overlap`;
      }
      const ex = x.append.envelope;
      const ey = y.append.envelope;
      if (
        ex.point.length !== ey.point.length ||
        ex.value.length !== ey.value.length ||
        ex.point.some((p, j) => Math.abs(p - ey.point[j]) > tolMs) ||
        ex.value.some((v, j) => Math.abs(v - ey.value[j]) > 0.5)
      ) {
        return `request ${i}: envelope`;
      }
      if (x.resamp === undefined || y.resamp === undefined) continue;
      for (const key of ApplyPhonemizerBatchProcess.RESAMP_KEYS) {
        if (x.resamp[key] !== y.resamp[key]) {
          return `request ${i}: resamp.${key}`;
        }
      }
      if (
        Math.abs(x.resamp.targetMs - y.resamp.targetMs) >
        ApplyPhonemizerBatchProcess.TARGET_MS_TOLERANCE + 1e-6
      ) {
        return `request ${i}: resamp.targetMs`;
      }
      // ピッチはノートの分割で格子が変わるため、絶対時刻で補間して比べる
      const tempo = Number(x.resamp.tempo.replace("!", ""));
      const spanMs = 625 / tempo;
      const px = decodePitch(x.resamp.pitches);
      const py = decodePitch(y.resamp.pitches);
      const zx = tb.pos[i] - x.append.stp;
      const zy = ta.pos[i] - y.append.stp;
      const guard = ApplyPhonemizerBatchProcess.PITCH_EDGE_GUARD_MS;
      const from =
        Math.max(tb.pos[i] + x.append.overlap, ta.pos[i] + y.append.overlap) +
        guard;
      const to =
        Math.min(tb.pos[i] + x.append.length, ta.pos[i] + y.append.length) -
        guard;
      for (let tau = from; tau <= to; tau += spanMs) {
        const vx = this.pitchAt(px, zx, spanMs, tau);
        const vy = this.pitchAt(py, zy, spanMs, tau);
        if (
          vx !== undefined &&
          vy !== undefined &&
          Math.abs(vx - vy) > ApplyPhonemizerBatchProcess.PITCH_TOLERANCE_CENT
        ) {
          return `request ${i}: pitch ${vx} != ${vy} at ${tau}ms`;
        }
      }
    }
    return null;
  }

  private requestsOf(chain: Note[], vb: BaseVoiceBank): Request[] {
    return chain.flatMap((n) => n.getRequestParam(vb, "", defaultNote));
  }

  /**
   * 変換前の窓([prev, source, next])と、変換後の窓を比べる。
   * @param leftChain 変換後の窓の左側。すでに採用済みのpiece、もしくは元のprevの複製
   */
  private verifyUnit(
    source: Note,
    pieces: Note[],
    leftChain: Note[],
    vb: BaseVoiceBank,
    rewrittenNext?: Note,
  ): string | null {
    const before = [
      ...(source.prev ? [this.cloneNote(source.prev)] : []),
      this.cloneNote(source),
      ...(source.next ? [this.cloneNote(source.next)] : []),
    ];
    this.linkChain(before);
    const rightSource = rewrittenNext ?? source.next;
    const right = rightSource ? this.cloneNote(rightSource) : undefined;
    const after = [...leftChain, ...pieces, ...(right ? [right] : [])];
    this.linkChain(after);
    right?.applyOto(vb);
    const tolMs = Math.max(2, (125 / source.tempo) * 1.5);
    return this.compareRequests(
      this.requestsOf(before, vb),
      this.requestsOf(after, vb),
      tolMs,
    );
  }

  /**
   * pieceを順に、窓の中で歌詞を書き出す。
   * @returns 各pieceの書き出し結果
   */
  private bakeLyrics(
    pieces: Note[],
    leftChain: Note[],
    source: Note,
    vb: BaseVoiceBank,
    probes: Note[],
  ) {
    const right = source.next ? this.cloneNote(source.next) : undefined;
    this.linkChain([...leftChain, ...pieces, ...(right ? [right] : [])]);
    return pieces.map((p) => this.bakeLyric(p, vb, probes));
  }

  /**
   * @param source 元のノート。変換前の合成内容の基準とする
   * @param work 変換の対象とするノート。直前のノートの分割でピッチ曲線を書き換えた場合はsourceの書き換え後、それ以外はsourceと同じ
   */
  private processUnit(
    source: Note,
    work: Note,
    left: Note[] | undefined,
    vb: BaseVoiceBank,
    probes: Note[],
    selected: Set<Note>,
  ): UnitResult {
    const leftChain = () =>
      left ?? (source.prev ? [this.cloneNote(source.prev)] : []);
    const phonemizer: BasePhonemizer = work.phonemizer;

    // 1. 分割して書き出す。直接wavtoolを使うノートは分割しない
    if (!work.direct) {
      let segments: DecomposeSegment[] | null = null;
      try {
        segments = phonemizer.decompose(work, vb);
      } catch (e) {
        this.log(`decomposeで例外:${e}`, LogLevel.WARN);
      }
      if (segments !== null && segments.length >= 2) {
        const pieces = this.buildPieces(work, segments);
        if (pieces !== null) {
          const lc = leftChain();
          const outcomes = this.bakeLyrics(pieces, lc, work, vb, probes);
          if (!outcomes.some((o, i) => i > 0 && o === "unstable")) {
            const diff = this.verifyUnit(source, pieces, lc, vb);
            if (diff === null) return { pieces };
            this.log(
              `分割の検証に失敗(#${source.index}):${diff}`,
              LogLevel.DEBUG,
            );
            const rewritten = this.tryRewriteNext(
              source,
              work,
              pieces,
              lc,
              vb,
              selected,
            );
            if (rewritten !== null) return rewritten;
          }
        }
      }
    }

    // 2. 歌詞だけ書き出す
    const piece = this.cloneNote(work);
    const lc = leftChain();
    const [outcome] = this.bakeLyrics([piece], lc, work, vb, probes);
    if (outcome === "baked") {
      const diff = this.verifyUnit(source, [piece], lc, vb);
      if (diff === null) return { pieces: [piece] };
      this.log(`歌詞の検証に失敗(#${source.index}):${diff}`, LogLevel.DEBUG);
    } else if (outcome !== "unstable") {
      return { pieces: [piece] };
    }

    // 3. 何も適用しない
    const kept = this.cloneNote(work);
    kept.applyOto(vb);
    return { pieces: [kept] };
  }

  /**
   * 後続ノートのピッチ曲線が、分割で生じる末尾のpieceの手前まで伸びている場合に、曲線を末尾のpieceと後続ノートに振り分ける。
   *
   * 分割前は、後続ノートの曲線は元のノート全体のピッチに含まれる。分割後は元のノートの後ろに末尾のpieceが入るため、
   * 末尾のpieceがフェードインを終えるまで(元のノートが鳴る範囲)には、後続ノートの曲線は届かなくなる。
   * 曲線を後続ノートの頭から数えた時刻cで切り、c以前を末尾のpieceの曲線で、c以降を末尾のpieceと後続ノートの曲線の和で表す。
   * 切断した区間では、末尾のpieceの曲線は元の音高からゼロへ、後続ノートの曲線はゼロから元の終点へ、同じ補間方法で向かう。
   * 補間方法の形をgとすると、a(1-g) + b*g = a + (b-a)*g であるため、和は元の曲線と厳密に一致する。
   * 後続ノートはcより前に値を持たない。ただしcが後続ノートの鳴り始めより後の場合は、鳴り始めからcまでの平坦な区間を持つ。
   * この区間は前のノートの音高のまま変化しない(末尾のpieceの曲線と足して元と一致する)。
   *
   * 次の場合は書き換えない:
   * - 後続ノートが選択範囲外。選択範囲外のノートのピッチは書き換えない
   * - 休符(休符のピッチ曲線は参照されない)
   *
   * @returns 書き換えて検証に通った場合はその結果。書き換えない、もしくは検証に通る切断点がない場合はnull
   */
  private tryRewriteNext(
    source: Note,
    work: Note,
    pieces: Note[],
    leftChain: Note[],
    vb: BaseVoiceBank,
    selected: Set<Note>,
  ): UnitResult | null {
    const x = source.next;
    const tail = pieces[pieces.length - 1];
    if (
      x === undefined ||
      pieces.length < 2 ||
      !selected.has(x) ||
      x.lyric === "R" ||
      work.lyric === "R" ||
      tail.notenum !== work.notenum ||
      (tail.pbw !== undefined && tail.pbw.length > 0) ||
      x.pbs === undefined ||
      x.pbw === undefined ||
      x.pbw.length === 0
    ) {
      return null;
    }
    const widths = [...x.pbw];
    const count = widths.length;
    // 曲線の終点は後続ノート自身の音高(0)であること。終点の値を別に持つ場合は再現しない
    if (
      (x.pby !== undefined && x.pby.length > count) ||
      (x.pby?.[count - 1] ?? 0) !== 0 ||
      widths.some((w) => !(w > 0))
    ) {
      return null;
    }
    const modes: PitchMode[] = widths.map((_, i) => x.pbm?.[i] ?? "");
    /** 後続ノートの音高と、その前のノートの音高の差(cent) */
    const diff = (x.notenum - work.notenum) * 100;
    /** 後続ノートの曲線の制御点の音高(cent)。後続ノートの音高を基準とする。最初の点は前のノートの音高 */
    const own = (i: number) => (i === 0 ? -diff : (x.pby?.[i - 1] ?? 0) * 10);
    /** 前のノートの音高を基準とする制御点の音高(cent) */
    const rel = (i: number) => (i === 0 ? 0 : diff + own(i));
    const starts: number[] = [x.pbs.time];
    widths.forEach((w, i) => starts.push(starts[i] + w));
    /** 末尾のpieceのフェードインが終わる時刻。これより前は元のノートが鳴り、そこにも後続ノートの曲線が必要となる */
    const tailMs = tail.msLength;
    const fadeInEnd =
      -tailMs - (tail.atPreutter ? tail.atPreutter : 0) + (tail.atOverlap ?? 0);
    if (fadeInEnd <= starts[0] + 1e-6) return null;

    const cuts: CutPoint[] = [];
    for (let j = 0; j < count; j++) {
      const w = widths[j];
      if (j >= 1) {
        cuts.push({
          j,
          c: starts[j],
          wa: 0,
          ma: modes[j],
          wb: w,
          mb: modes[j],
          valueAtCut: rel(j),
        });
      }
      if (modes[j] === "") {
        // S字は、中点で前半をj、後半をrに分けると、同じ値を再現できる
        cuts.push({
          j,
          c: starts[j] + w / 2,
          wa: w / 2,
          ma: "j",
          wb: w / 2,
          mb: "r",
          valueAtCut: (rel(j) + rel(j + 1)) / 2,
        });
      } else if (modes[j] === "s") {
        // 直線は、どこで切っても同じ補間方法で表せる
        const c = Math.min(Math.max(fadeInEnd, starts[j]), starts[j + 1]);
        if (c > starts[j] && c < starts[j + 1]) {
          const wa = c - starts[j];
          cuts.push({
            j,
            c,
            wa,
            ma: "s",
            wb: starts[j + 1] - c,
            mb: "s",
            valueAtCut: rel(j) + ((rel(j + 1) - rel(j)) * wa) / w,
          });
        }
      }
    }
    /**
     * 曲線の終点以降、後続ノートの音高は前のノートとの音高差で一定となる。この一定の区間には、値を変えずに制御点を足せる。
     * 終点(曲線が終わっていて元のノートが鳴る範囲にかかる場合は、フェードインの終了点)で切り、
     * 末尾のpieceは一定の音高からゼロへ、後続ノートはゼロから同じ音高へ、同じ補間方法で向かう。
     */
    cuts.push({
      j: count,
      c: Math.max(starts[count], fadeInEnd),
      wa: Math.max(fadeInEnd - starts[count], 0),
      ma: "s",
      wb: ApplyPhonemizerBatchProcess.HANDOVER_MS,
      mb: "s",
      valueAtCut: rel(count),
    });
    const candidates = cuts
      .filter((cut) => cut.c >= fadeInEnd - 1e-6)
      .sort((a, b) => a.c - b.c);

    /**
     * 後続ノートが鳴り始める時刻。後続ノートのピッチ列は、前のノートとの音高差を補正する範囲が曲線の始点の2サンプル手前で終わり、
     * 曲線の始点の1つ手前のサンプルだけどちらにも含まれない。この1サンプルを鳴っている範囲に置かないため、曲線の始点はこれ以前とする。
     */
    const probe = this.cloneNote(x);
    this.linkChain([...leftChain, ...pieces, probe]);
    probe.applyOto(vb);
    const audibleStart = -(probe.atPreutter ? probe.atPreutter : 0);
    const needsLead = (cutMs: number) => cutMs > audibleStart + 1e-6;

    for (const cut of candidates) {
      // 末尾のpiece: 切断点までは元の曲線をなぞり、切断した区間では音高ゼロへ戻る
      const tailWidths: number[] = [];
      const tailModes: PitchMode[] = [];
      const tailEnds: number[] = [];
      for (let i = 0; i < cut.j; i++) {
        tailWidths.push(widths[i]);
        tailModes.push(modes[i]);
        tailEnds.push(rel(i + 1));
      }
      if (cut.wa > 0) {
        tailWidths.push(cut.wa);
        tailModes.push(cut.ma);
        tailEnds.push(cut.valueAtCut);
      }
      tailWidths.push(cut.wb);
      tailModes.push(cut.mb);
      tailEnds.push(0);
      const tailPby = tailEnds.slice(0, -1).map((v) => v / 10);
      if (tailPby.some((v) => Math.abs(v) > 200)) continue;

      // 後続ノート: 切断点から始まり、切断した区間では音高ゼロから元の終点へ向かう
      const nextWidths = [cut.wb, ...widths.slice(cut.j + 1)];
      const nextModes = [cut.mb, ...modes.slice(cut.j + 1)];
      const nextPby: number[] = [];
      for (let i = cut.j + 1; i < count; i++) nextPby.push(own(i) / 10);
      /**
       * 切断点が後続ノートの鳴り始めより後の場合は、鳴り始めまでに曲線を始め、切断点までは前のノートとの音高差のまま(合計がゼロ)で保つ。
       * 平坦な区間は、前のノートの音高を基準にすると、何も足さない。
       */
      let startMs = cut.c;
      if (needsLead(cut.c)) {
        if (Math.abs(own(0)) / 10 > 200) continue;
        startMs = audibleStart;
        nextWidths.unshift(cut.c - startMs);
        nextModes.unshift("s");
        nextPby.unshift(own(0) / 10);
      }

      const newTail = this.cloneNote(tail);
      newTail.pbsTime = starts[0] + tailMs;
      newTail.setPbw(tailWidths);
      newTail.setPby(tailPby);
      newTail.setPbm(tailModes);
      const newNext = this.cloneNote(x);
      newNext.pbsTime = startMs;
      newNext.setPbw(nextWidths);
      newNext.setPby(nextPby);
      newNext.setPbm(nextModes);
      newNext.prev = x.prev;
      newNext.next = x.next;
      const candidate = [...pieces.slice(0, -1), newTail];
      const reason = this.verifyUnit(source, candidate, leftChain, vb, newNext);
      if (reason === null) return { pieces: candidate, rewrittenNext: newNext };
      this.log(
        `ピッチ曲線の振り分けの検証に失敗(#${source.index}, c=${cut.c}):${reason}`,
        LogLevel.DEBUG,
      );
    }
    return null;
  }
}
