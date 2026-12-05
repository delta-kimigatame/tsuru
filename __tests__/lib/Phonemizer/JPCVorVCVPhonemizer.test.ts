import OtoRecord from "utauoto/dist/OtoRecord";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultNote } from "../../../src/config/note";
import { Note } from "../../../src/lib/Note";
import { JPCVorVCVPhonemizer } from "../../../src/lib/Phonemizer/JPCVorVCVPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";

describe("JPCVorVCVPhonemizer", () => {
  const phonemizer = new JPCVorVCVPhonemizer();
  let vb: BaseVoiceBank;
  const createTestNotes = (lyrics: string[]): Note[] => {
    const notes = new Array<Note>();
    lyrics.forEach((lyric) => {
      const n = new Note();
      n.lyric = lyric;
      n.tempo = 120;
      n.notenum = 60;
      n.phonemizer = phonemizer;
      notes.push(n);
    });
    notes.forEach((n, i) => {
      // @ts-ignore
      n.prev = i === 0 ? undefined : notes[i - 1];
      // @ts-ignore
      n.next = i === notes.length - 1 ? undefined : notes[i + 1];
    });
    return notes;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    vb = {
      getOtoRecord: vi.fn(), // vb.getOtoRecord をモック
    } as unknown as BaseVoiceBank;
  });

  it("getLastPhoneme:aの場合", () => {
    const notes = createTestNotes(["あ", "a あ", "あA4", "か", "a しゃF4"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("a");
    });
  });
  it("getLastPhoneme:iの場合", () => {
    const notes = createTestNotes(["い", "a い", "いA4", "き", "a いぃF4"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("i");
    });
  });
  it("getLastPhoneme:uの場合", () => {
    const notes = createTestNotes([
      "う",
      "a う",
      "うA4",
      "く",
      "a しゅF4",
      "ヴ",
    ]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("u");
    });
  });
  it("getLastPhoneme:eの場合", () => {
    const notes = createTestNotes(["え", "a え", "えA4", "け", "a しぇF4"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("e");
    });
  });
  it("getLastPhoneme:oの場合", () => {
    const notes = createTestNotes(["お", "a お", "おA4", "こ", "a しょF4"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("o");
    });
  });
  it("getLastPhoneme:nの場合", () => {
    const notes = createTestNotes(["ん"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("n");
    });
  });
  it("getLastPhoneme:-の場合", () => {
    const notes = createTestNotes(["R", "unknown", "不明"]);
    notes.forEach((n) => {
      expect(phonemizer.getLastPhoneme(n)).toBe("-");
    });
    expect(phonemizer.getLastPhoneme(undefined)).toBe("-");
  });

  it("applyOto:lyricに!が含まれるときgetOtoRecordに入力値が渡る", () => {
    const notes = createTestNotes(["!あ"]);
    const mockOtoRecord = {
      alias: "あ",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>).mockReturnValue(
      mockOtoRecord,
    );
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).toHaveBeenCalledWith("あ", 60, "");
    expect(notes[0].atAlias).toBe("あ");
  });
  it("applyOto:平仮名が含まれない歌詞の時、そのままの値を返す", () => {
    const notes = createTestNotes(["?息"]);
    const mockOtoRecord = {
      alias: "息",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>).mockReturnValue(
      mockOtoRecord,
    );
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).toHaveBeenCalledWith("?息", 60, "");
    expect(notes[0].atAlias).toBe("息");
  });

  it("applyOto:suffix付きlyricをVCV化したエイリアスが見つかった場合", () => {
    const notes = createTestNotes(["あA4"]);
    const mockOtoRecord = {
      alias: "- あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>).mockReturnValue(
      mockOtoRecord,
    );
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).toHaveBeenCalledWith("- あA4", 60, "");
    expect(notes[0].atAlias).toBe("- あA4");
  });

  it("applyOto:suffix付きlyricをVCV化したエイリアスが見つかず、VCV化したエイリアスは見つかった場合", () => {
    const notes = createTestNotes(["あA4"]);
    const mockOtoRecord = {
      alias: "- あ",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null) // 1回目の呼び出しで null を返す
      .mockReturnValueOnce(mockOtoRecord); // 2回目の呼び出しで mockOtoRecord を返す
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "- あA4", 60, ""); // 1回目
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "- あ", 60, ""); // 2回目
    expect(notes[0].atAlias).toBe("- あ");
  });
  it("applyOto:VCVエイリアスが見つからず、suffix付き母音結合エイリアスが見つかる場合", () => {
    const notes = createTestNotes(["あ", "あA4"]);
    const mockOtoRecord = {
      alias: "* あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(notes[1].atAlias).toBe("* あA4");
  });
  it("applyOto:VCVエイリアスが見つからず、suffix無し母音結合エイリアスが見つかる場合", () => {
    const notes = createTestNotes(["あ", "あA4"]);
    const mockOtoRecord = {
      alias: "* あ",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "* あ", 60, "");
    expect(notes[1].atAlias).toBe("* あ");
  });
  it("applyOto:VCV,母音結合が見つからずsuffix付きCVが見つかる", () => {
    const notes = createTestNotes(["あ", "あA4"]);
    const mockOtoRecord = {
      alias: "あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "* あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "あA4", 60, "");
    expect(notes[1].atAlias).toBe("あA4");
  });
  it("applyOto:VCV,母音結合が見つからずCVが見つかる", () => {
    const notes = createTestNotes(["あ", "あA4"]);
    const mockOtoRecord = {
      alias: "あ",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "* あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(6, "あ", 60, "");
    expect(notes[1].atAlias).toBe("あ");
  });
  it("applyOto:VCV,母音結合,CVまで見つからず、元のlyricが見つかる", () => {
    const notes = createTestNotes(["あ", "test/あA4"]);
    const mockOtoRecord = {
      alias: "test/あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "* あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(6, "あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(7, "test/あA4", 60, "");
    expect(notes[1].atAlias).toBe("test/あA4");
  });
  it("applyOto:最後までエイリアスが見つからない", () => {
    const notes = createTestNotes(["あ", "test/あA4"]);
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "* あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(6, "あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(7, "test/あA4", 60, "");
    expect(notes[1].atAlias).toBe("R");
  });
  it("applyOto:?マークがついている場合", () => {
    const notes = createTestNotes(["あ", "?test/あA4"]);
    const mockOtoRecord = {
      alias: "test/あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[1], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "?a あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "?a あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "?* あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "?* あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "?あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(6, "?あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(7, "?test/あA4", 60, "");
    expect(notes[1].atAlias).toBe("test/あA4");
  });
  it("applyOto:prevPhonemeが-の場合、母音結合ノートの処理は飛ばされる", () => {
    const notes = createTestNotes(["?test/あA4", "?test/あA4"]);
    const mockOtoRecord = {
      alias: "test/あA4",
      pre: 100,
      overlap: 50,
      dirpath: "path/to",
      filename: "file.wav",
    } as OtoRecord;
    (vb.getOtoRecord as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(mockOtoRecord);
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(1, "?- あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(2, "?- あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(3, "?あA4", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(4, "?あ", 60, "");
    expect(vb.getOtoRecord).toHaveBeenNthCalledWith(5, "?test/あA4", 60, "");
    expect(notes[0].atAlias).toBe("test/あA4");
  });

  it("applyOto:空文字の歌詞は原音設定を検索せず、原音なし(R)として扱う", () => {
    const notes = createTestNotes([""]);
    phonemizer.applyOto(notes[0], vb);
    expect(vb.getOtoRecord).not.toHaveBeenCalled();
    expect(notes[0].oto).toBeUndefined();
    expect(notes[0].atAlias).toBe("R");
  });

  it("applyOto:直前のノートの母音(a,i,u,e,o,n)を使って連続音を検索する", () => {
    const cases: Array<[string, string]> = [
      ["あ", "a"],
      ["い", "i"],
      ["う", "u"],
      ["え", "e"],
      ["お", "o"],
      ["ん", "n"],
    ];
    cases.forEach(([prevLyric, vowel]) => {
      const notes = createTestNotes([prevLyric, "か"]);
      const vcvVb = {
        getOtoRecord: vi.fn((alias: string) =>
          alias === `${vowel} か`
            ? ({
                alias,
                pre: 100,
                overlap: 50,
                dirpath: "",
                filename: "ka.wav",
              } as OtoRecord)
            : null,
        ),
      } as unknown as BaseVoiceBank;
      phonemizer.applyOto(notes[1], vcvVb);
      expect(notes[1].atAlias).toBe(`${vowel} か`);
    });
  });

  describe("・を含む歌詞", () => {
    it("「・あ」は「・あ」をCV要素として検索し、最後の音素はaとなる", () => {
      const notes = createTestNotes(["・あ"]);
      (vb.getOtoRecord as ReturnType<typeof vi.fn>).mockImplementation(
        (alias: string) =>
          alias === "・あ"
            ? ({
                alias: "・あ",
                pre: 100,
                overlap: 50,
                dirpath: "",
                filename: "q_a.wav",
              } as OtoRecord)
            : null,
      );
      phonemizer.applyOto(notes[0], vb);
      expect(notes[0].atAlias).toBe("・あ");
      // ・を除いた「あ」で検索してはいけない
      expect(vb.getOtoRecord).not.toHaveBeenCalledWith("あ", 60, "");
      expect(vb.getOtoRecord).not.toHaveBeenCalledWith("- あ", 60, "");
      expect(phonemizer.getLastPhoneme(notes[0])).toBe("a");
    });
  });

  describe("エンベロープ", () => {
    const rec = (alias: string, pre: number, overlap: number) => ({
      alias,
      pre,
      overlap,
      offset: 0,
      velocity: 100,
      blank: 0,
      dirpath: "",
      filename: alias.replace(/ /g, "_") + ".wav",
    });
    const makeVb = (records: Array<ReturnType<typeof rec>>) => {
      const map = new Map(records.map((r) => [r.alias, r]));
      return {
        getOtoRecord: vi.fn((alias: string) => map.get(alias) ?? null),
      } as unknown as BaseVoiceBank;
    };
    /** 長さを設定し、前から順にapplyOtoする */
    const setup = (vbToUse: BaseVoiceBank, lyrics: string[]): Note[] => {
      const notes = createTestNotes(lyrics);
      notes.forEach((n) => {
        n.length = 480;
      });
      notes.forEach((n) => n.applyOto(vbToUse));
      return notes;
    };

    it("autoFitParamはノートのエンベロープを書き換えない(永続化しない)", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 25)]);
      const [a, i] = setup(vb2, ["あ", "い"]);
      expect(i.atOverlap).toBe(25);
      expect(a.envelope).toBeUndefined();
      expect(i.envelope).toBeUndefined();
    });

    it("オーバーラップが20ms以上の場合、レンダリング時にだけクロスフェードを反映する", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 25)]);
      const [a, i] = setup(vb2, ["あ", "い"]);
      const defaultEnvelopeBefore = JSON.stringify(defaultNote.envelope);

      const first = phonemizer.getRequestParam(vb2, a, "", defaultNote);
      const second = phonemizer.getRequestParam(vb2, i, "", defaultNote);

      // 後方ノートのオーバーラップをフェードアウトに、自ノートのオーバーラップをフェードインに使う
      expect(first[0].append.envelope.point).toEqual([0, 5, 25, 0]);
      expect(first[0].append.envelope.value).toEqual([0, 100, 100, 0]);
      expect(second[0].append.envelope.point).toEqual([0, 25, 35]);
      expect(second[0].append.envelope.value).toEqual([0, 100, 100, 0]);
      // ノートとデフォルト値のエンベロープは変更されない
      expect(a.envelope).toBeUndefined();
      expect(i.envelope).toBeUndefined();
      expect(JSON.stringify(defaultNote.envelope)).toBe(defaultEnvelopeBefore);
    });

    it("オーバーラップが20ms未満の場合、クロスフェードしない", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 10)]);
      const [a, i] = setup(vb2, ["あ", "い"]);
      const first = phonemizer.getRequestParam(vb2, a, "", defaultNote);
      const second = phonemizer.getRequestParam(vb2, i, "", defaultNote);
      expect(first[0].append.envelope.point).toEqual([0, 5, 35]);
      expect(second[0].append.envelope.point).toEqual([0, 5, 35]);
    });

    it("休符(R)に隔てられている場合、クロスフェードしない", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 25)]);
      const [a, r, i] = setup(vb2, ["あ", "R", "い"]);
      // Rの後ろのノートのフェードインと、Rの前のノートのフェードアウトはデフォルトのまま
      const first = phonemizer.getRequestParam(vb2, a, "", defaultNote);
      const third = phonemizer.getRequestParam(vb2, i, "", defaultNote);
      expect(first[0].append.envelope.point).toEqual([0, 5, 35]);
      expect(third[0].append.envelope.point).toEqual([0, 5, 35]);
      expect(r.envelope).toBeUndefined();
    });

    it("ノートのUST由来のエンベロープはクロスフェードで上書きされる部分以外を保つ。結果はコピーでありノートを変更しない", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 25)]);
      const [a, i] = setup(vb2, ["あ", "い"]);
      i.setEnvelope({ point: [0, 12, 40], value: [0, 80, 90, 0] });
      const second = phonemizer.getRequestParam(vb2, i, "", defaultNote);
      // フェードイン(p1,p2,v1,v2)はクロスフェードで上書きされ、末尾(p3,v3)はUSTの値が残る
      expect(second[0].append.envelope.point).toEqual([0, 25, 40]);
      expect(second[0].append.envelope.value).toEqual([0, 100, 90, 0]);
      expect(second[0].append.envelope).not.toBe(i.envelope);
      expect(i.envelope.point).toEqual([0, 12, 40]);
      expect(i.envelope.value).toEqual([0, 80, 90, 0]);
      expect(a.envelope).toBeUndefined();
    });

    it("後方ノートのオーバーラップが変わると、フェードアウトも最新の値になり、古い値が残らない", () => {
      const vb2 = makeVb([rec("あ", 80, 40), rec("い", 60, 25)]);
      const [a, i] = setup(vb2, ["あ", "い"]);
      expect(
        phonemizer.getRequestParam(vb2, a, "", defaultNote)[0].append.envelope
          .point,
      ).toEqual([0, 5, 25, 0]);
      i.otoOverlap = 10;
      expect(
        phonemizer.getRequestParam(vb2, a, "", defaultNote)[0].append.envelope
          .point,
      ).toEqual([0, 5, 35]);
      expect(a.envelope).toBeUndefined();
    });
  });
});
