import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultNote } from "../../../src/config/note";
import { translationJa } from "../../../src/i18n/ja";
import { BasePhonemizer } from "../../../src/lib/BasePhonemizer";
import { ApplyPhonemizerBatchProcess } from "../../../src/lib/BatchProcess/ApplyPhonemizerBatchProcess";
import { Note } from "../../../src/lib/Note";
import { DefaultPhonemizer } from "../../../src/lib/Phonemizer/DefaultPhonemizer";
import { JPAutoPhonemizer } from "../../../src/lib/Phonemizer/JPAutoPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";
import { loadPhonemizerClasses } from "../../../src/utils/loadPhonemizer";
import { decodePitch } from "../../../src/utils/pitch";

const rec = (
  alias: string,
  pre: number,
  overlap: number,
  velocity: number = 100,
  blank: number = 0,
) => ({
  alias,
  pre,
  overlap,
  offset: 0,
  velocity,
  blank,
  dirpath: "",
  filename: alias.replace(/ /g, "_") + ".wav",
});

const makeVb = (records: Array<ReturnType<typeof rec>>) => {
  const map = new Map(records.map((r) => [r.alias, r]));
  return {
    getOtoRecord: vi.fn(
      (alias: string) => map.get(alias.replace(/^\?/, "")) ?? null,
    ),
  } as unknown as BaseVoiceBank;
};

const createNote = (
  lyric: string,
  phonemizer: BasePhonemizer,
  length = 480,
  notenum = 60,
): Note => {
  const note = new Note();
  note.lyric = lyric;
  note.tempo = 120;
  note.notenum = notenum;
  note.length = length;
  note.phonemizer = phonemizer;
  return note;
};

/** ノートを連結し、前から順にapplyOtoする */
const setup = (vb: BaseVoiceBank, notes: Note[]) => {
  notes.forEach((n, i) => {
    n.index = i;
    n.prev = i === 0 ? undefined : notes[i - 1];
    n.next = i === notes.length - 1 ? undefined : notes[i + 1];
  });
  notes.forEach((n) => n.applyOto(vb));
  return notes;
};

const totalLength = (notes: Note[]) =>
  notes.reduce((sum, n) => sum + n.length, 0);

/** 全ノートのリクエスト列(適用前後の比較用) */
const requestsOf = (notes: Note[], vb: BaseVoiceBank) =>
  notes.flatMap((n) => n.getRequestParam(vb, "", defaultNote));

/** 結果をプロジェクトとして並べ直し、ストアのsetNotesと同様に連結してoto適用する */
const asProject = (
  notes: Note[],
  vb: BaseVoiceBank,
  phonemizer: BasePhonemizer,
) => {
  notes.forEach((n, i) => {
    n.index = i;
    n.prev = i === 0 ? undefined : notes[i - 1];
    n.next = i === notes.length - 1 ? undefined : notes[i + 1];
    n.phonemizer = phonemizer;
    if (n.prev !== undefined && !n.hasTempo) n.tempo = n.prev.tempo;
    n.applyOto(vb);
  });
  return notes;
};

const apply = (notes: Note[], vb: BaseVoiceBank | undefined) => {
  const bp = new ApplyPhonemizerBatchProcess();
  bp.vb = vb;
  return bp.process(notes);
};

/**
 * 2つのリクエスト列の、鳴っている区間全体(フェードイン・フェードアウトを含む)でのピッチ差の最大値(cent)。
 * 各リクエストの末尾10msだけは除く。
 */
const maxPitchDiff = (
  before: ReturnType<typeof requestsOf>,
  after: ReturnType<typeof requestsOf>,
) => {
  expect(after.length).toBe(before.length);
  const positions = (reqs: typeof before) => {
    const pos: number[] = [];
    reqs.forEach((r, i) =>
      pos.push(
        i === 0 ? 0 : pos[i - 1] + reqs[i - 1].append.length - r.append.overlap,
      ),
    );
    return pos;
  };
  const pb = positions(before);
  const pa = positions(after);
  const valueAt = (
    pitches: number[],
    zero: number,
    span: number,
    tau: number,
  ) => {
    const x = (tau - zero) / span;
    const i = Math.floor(x);
    if (x < 0 || i + 1 >= pitches.length) return undefined;
    return pitches[i] * (1 - (x - i)) + pitches[i + 1] * (x - i);
  };
  let max = 0;
  before.forEach((b, i) => {
    const a = after[i];
    if (b.resamp === undefined || a.resamp === undefined) return;
    const span = 625 / Number(b.resamp.tempo.replace("!", ""));
    const vb = decodePitch(b.resamp.pitches);
    const va = decodePitch(a.resamp.pitches);
    const from = Math.max(pb[i], pa[i]);
    const to = Math.min(pb[i] + b.append.length, pa[i] + a.append.length) - 10;
    for (let tau = from; tau <= to; tau += span) {
      const x = valueAt(vb, pb[i] - b.append.stp, span, tau);
      const y = valueAt(va, pa[i] - a.append.stp, span, tau);
      if (x !== undefined && y !== undefined) {
        max = Math.max(max, Math.abs(x - y));
      }
    }
  });
  return max;
};

describe("ApplyPhonemizerBatchProcess", () => {
  it("日本語名称は「歌詞自動変換を適用する」", () => {
    const bp = new ApplyPhonemizerBatchProcess();
    expect(bp.title).toBe("batchprocess.applyPhonemizerBatchProcess.title");
    expect(translationJa.batchprocess.applyPhonemizerBatchProcess.title).toBe(
      "歌詞自動変換を適用する",
    );
  });

  it("vbがない場合は何も適用しない", () => {
    const phonemizer = new JPAutoPhonemizer();
    const vb = makeVb([rec("あ", 80, 40), rec("か", 60, 10, 50)]);
    const notes = setup(vb, [
      createNote("あ", phonemizer),
      createNote("か", phonemizer),
    ]);
    const result = apply(notes, undefined);
    expect(result.map((n) => n.lyric)).toEqual(["あ", "か"]);
  });

  describe("JPAutoPhonemizer", () => {
    const phonemizer = new JPAutoPhonemizer();
    let vb: BaseVoiceBank;

    beforeEach(() => {
      vb = makeVb([
        rec("あ", 80, 40, 100),
        rec("か", 60, 10, 50),
        rec("a k", 70, 30, 60),
        rec("- k", 70, 30, 60),
      ]);
    });

    it("VCVに解決されている歌詞は、明示的なVCVに書き出される", () => {
      const vcvVb = makeVb([
        rec("あ", 80, 40, 100),
        rec("か", 60, 10, 50),
        rec("a か", 65, 20, 100),
      ]);
      const notes = setup(vcvVb, [
        createNote("あ", phonemizer),
        createNote("か", phonemizer),
      ]);
      const result = apply(notes, vcvVb);
      expect(result.map((n) => n.lyric)).toEqual(["あ", "a か"]);
      // 先行ノートが変わっても、明示したVCVは保たれる
      const project = asProject(result, vcvVb, phonemizer);
      expect(project[1].oto.alias).toBe("a か");
      project[0].lyric = "い";
      project[1].applyOto(vcvVb);
      expect(project[1].oto.alias).toBe("a か");
    });

    it("VCの挿入を実ノートに分割し、総ノート長と合成内容を保つ", () => {
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("か", phonemizer),
      ]);
      const before = requestsOf(notes, vb);
      const result = apply(notes, vb);
      expect(result.map((n) => n.lyric)).toEqual(["あ", "a k", "か"]);
      expect(totalLength(result)).toBe(totalLength(notes));
      // すべてのノートは元のノートのindexを引き継ぐ
      expect(result.map((n) => n.index)).toEqual([0, 0, 1]);
      const project = asProject(result, vb, phonemizer);
      const after = requestsOf(project, vb);
      expect(after.length).toBe(before.length);
      after.forEach((r, i) => {
        expect(r.resamp?.inputWav).toBe(before[i].resamp?.inputWav);
        expect(r.append.length).toBeCloseTo(before[i].append.length, 0);
        expect(r.append.overlap).toBeCloseTo(before[i].append.overlap, 0);
      });
    });

    it("焼き込み後に再度適用しても、VCを二重に挿入しない", () => {
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("か", phonemizer),
      ]);
      const first = apply(notes, vb);
      const project = asProject(first, vb, phonemizer);
      const second = apply(project, vb);
      expect(second.map((n) => n.lyric)).toEqual(["あ", "a k", "か"]);
      expect(totalLength(second)).toBe(totalLength(notes));
    });

    it("ビブラートを持つノートを分割しても、総ノート長が変わらずビブラートが分配される", () => {
      const first = createNote("あ", phonemizer, 960);
      first.vibrato = "65,180,35,20,20,0,0";
      const notes = setup(vb, [first, createNote("か", phonemizer)]);
      const result = apply(notes, vb);
      if (result.length === 3) {
        const pieces = result.filter((n) => n.index === 0);
        expect(totalLength(pieces)).toBe(960);
        // VC部分はビブラートを持たない
        expect(pieces[pieces.length - 1].vibrato).toBeUndefined();
      } else {
        // 再現できない場合は元のノートを保つ
        expect(result.length).toBe(2);
        expect(result[0].length).toBe(960);
      }
    });

    it("元のノートを変更しない", () => {
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("か", phonemizer),
      ]);
      apply(notes, vb);
      expect(notes.map((n) => n.lyric)).toEqual(["あ", "か"]);
      expect(notes.map((n) => n.length)).toEqual([480, 480]);
    });

    describe("後続ノートのpbsがVCより長い場合", () => {
      /** 後続ノートのピッチ曲線を与えて、「あ」「か」を作る */
      const build = (
        pbs: string,
        pbw: string,
        pby: string,
        pbm: string,
        nextNotenum = 62,
      ) => {
        const first = createNote("あ", phonemizer);
        const next = createNote("か", phonemizer, 480, nextNotenum);
        next.pbs = pbs;
        next.pbw = pbw;
        next.pby = pby;
        next.pbm = pbm;
        return setup(vb, [first, next]);
      };

      it.each([
        ["S字", "-300", "120,130", "-30", ",", 62],
        ["直線", "-300", "120,130", "-30", "s,s", 62],
        ["r", "-300", "120,130", "-30", "r,r", 62],
        ["j", "-300", "120,130", "-30", "j,j", 62],
        ["混在", "-300", "60,90,100", "-20,10", "j,,r", 62],
        ["下降", "-300", "250", "", "", 62],
        ["曲線がフェードインの前で終わる", "-300", "100", "", "", 62],
        ["同じ音高", "-300", "120,130", "-30", ",", 60],
        ["低い音高", "-300", "100", "", "s", 58],
        ["S字の中点で切る", "-150", "100,40", "20", ",", 62],
      ])(
        "%s: 分割し、鳴っている区間全体でピッチを保つ",
        (_name, pbs, pbw, pby, pbm, nextNotenum) => {
          const notes = build(pbs, pbw, pby, pbm, nextNotenum);
          const before = requestsOf(notes, vb);
          const result = apply(notes, vb);
          expect(result.map((n) => n.lyric)).toEqual(["あ", "a k", "か"]);
          const project = asProject(result, vb, phonemizer);
          expect(maxPitchDiff(before, requestsOf(project, vb))).toBeLessThan(
            15,
          );
        },
      );

      it("後続ノートも分割される連続したノートでも、ピッチを保つ", () => {
        const make = (notenum: number) => {
          const n = createNote("か", phonemizer, 480, notenum);
          n.pbs = "-300";
          n.pbw = "120,130";
          n.pby = "-30";
          n.pbm = ",";
          return n;
        };
        const notes = setup(vb, [
          createNote("あ", phonemizer),
          make(62),
          make(59),
        ]);
        const before = requestsOf(notes, vb);
        const result = apply(notes, vb);
        expect(result.map((n) => n.lyric)).toEqual([
          "あ",
          "a k",
          "か",
          "a k",
          "か",
        ]);
        const project = asProject(result, vb, phonemizer);
        expect(maxPitchDiff(before, requestsOf(project, vb))).toBeLessThan(15);
      });

      it("後続ノートは切断点より前に値を持たない", () => {
        const notes = build("-300", "120,130", "-30", ",");
        const result = apply(notes, vb);
        expect(result.map((n) => n.lyric)).toEqual(["あ", "a k", "か"]);
        expect(result[2].pbs.time).toBeGreaterThan(-300);
        // VC側が、後続ノートの曲線の手前部分を持つ
        expect(result[1].pbw.length).toBeGreaterThan(0);
      });

      it("後続ノートが選択範囲外の場合は、後続ノートを書き換えない", () => {
        const notes = build("-300", "120,130", "-30", ",");
        const result = apply([notes[0]], vb);
        expect(result.map((n) => n.lyric)).not.toContain("a k");
        expect(notes[1].pbs.time).toBe(-300);
      });
    });
  });

  describe("Phonemizerに依存しない検証", () => {
    /** 合成内容が変わる、誤った分解を返すPhonemizer */
    class WrongDecomposePhonemizer extends DefaultPhonemizer {
      name = "test.wrongDecompose";
      decompose(note: Note) {
        return [
          { ms: note.msLength / 2, lyric: note.lyric },
          { ms: note.msLength / 2, lyric: "x" },
        ];
      }
    }
    /** JPとは無関係なPhonemizer。文脈に依存しない */
    class ContextFreePhonemizer extends DefaultPhonemizer {
      name = "test.contextFree";
    }

    it("誤った分解は検証で取り消され、元のノートが保たれる", () => {
      const phonemizer = new WrongDecomposePhonemizer();
      const vb = makeVb([
        rec("あ", 80, 40),
        rec("い", 60, 10),
        rec("x", 10, 5),
      ]);
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("い", phonemizer),
      ]);
      const result = apply(notes, vb);
      expect(result.map((n) => n.lyric)).toEqual(["あ", "い"]);
      expect(result.map((n) => n.length)).toEqual([480, 480]);
    });

    it("文脈に依存しない歌詞は書き換えない", () => {
      const phonemizer = new ContextFreePhonemizer();
      const vb = makeVb([rec("あ", 80, 40), rec("い", 60, 10)]);
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("い", phonemizer),
      ]);
      const result = apply(notes, vb);
      expect(result.map((n) => n.lyric)).toEqual(["あ", "い"]);
    });

    it("原音設定が見つからないノートは何もせず保たれる", () => {
      const phonemizer = new ContextFreePhonemizer();
      const vb = makeVb([rec("あ", 80, 40)]);
      const notes = setup(vb, [
        createNote("あ", phonemizer),
        createNote("ないよ", phonemizer),
      ]);
      const result = apply(notes, vb);
      expect(result.map((n) => n.lyric)).toEqual(["あ", "ないよ"]);
    });
  });

  describe("すべてのPhonemizerに共通する契約", () => {
    /** どのエイリアスでも見つかる音源 */
    const anyVb = () =>
      ({
        getOtoRecord: vi.fn((alias: string) =>
          rec(alias.replace(/^\?/, ""), 60, 20, 100),
        ),
        getPrefixMap: vi.fn(() => ({ prefix: "", suffix: "" })),
        getSuffix: vi.fn(() => ""),
      }) as unknown as BaseVoiceBank;

    it("総ノート長を保ち、2回適用しても結果が変わらない", async () => {
      const classes = await loadPhonemizerClasses();
      expect(classes.length).toBeGreaterThan(0);
      for (const { name, cls } of classes) {
        const phonemizer = new cls();
        const vb = anyVb();
        const notes = setup(
          vb,
          ["あ", "か", "R", "さ", "ん", "い", "きゃ"].map((l) =>
            createNote(l, phonemizer, l === "R" ? 960 : 480),
          ),
        );
        const first = apply(notes, vb);
        expect(totalLength(first), name).toBe(totalLength(notes));
        const project = asProject(first, vb, phonemizer);
        const second = apply(project, vb);
        expect(
          second.map((n) => n.lyric),
          name,
        ).toEqual(project.map((n) => n.lyric));
        expect(totalLength(second), name).toBe(totalLength(notes));
      }
    });
  });
});
