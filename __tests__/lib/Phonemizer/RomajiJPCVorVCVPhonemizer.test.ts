import OtoRecord from "utauoto/dist/OtoRecord";
import { describe, expect, it, vi } from "vitest";
import { defaultNote } from "../../../src/config/note";
import { Note } from "../../../src/lib/Note";
import { JPCVorVCVPhonemizer } from "../../../src/lib/Phonemizer/JPCVorVCVPhonemizer";
import { RomajiJPCVorVCVPhonemizer } from "../../../src/lib/Phonemizer/RomajiJPCVorVCVPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";

describe("RomajiJPCVorVCVPhonemizer", () => {
  const romaji = new RomajiJPCVorVCVPhonemizer();
  const jp = new JPCVorVCVPhonemizer();

  const createTestNotes = (
    lyrics: string[],
    phonemizer: JPCVorVCVPhonemizer = romaji,
  ): Note[] => {
    const notes = lyrics.map((lyric) => {
      const n = new Note();
      n.lyric = lyric;
      n.tempo = 120;
      n.notenum = 60;
      n.length = 480;
      n.phonemizer = phonemizer;
      return n;
    });
    notes.forEach((n, i) => {
      // @ts-ignore
      n.prev = i === 0 ? undefined : notes[i - 1];
      // @ts-ignore
      n.next = i === notes.length - 1 ? undefined : notes[i + 1];
    });
    return notes;
  };

  const rec = (alias: string, pre: number, overlap: number) =>
    ({
      alias,
      pre,
      overlap,
      offset: 0,
      velocity: 100,
      blank: 0,
      dirpath: "",
      filename: alias.replace(/ /g, "_") + ".wav",
    }) as OtoRecord;
  const makeVb = (records: OtoRecord[]) => {
    const map = new Map(records.map((r) => [r.alias, r]));
    return {
      getOtoRecord: vi.fn((alias: string) => map.get(alias) ?? null),
    } as unknown as BaseVoiceBank;
  };

  it("JPCVorVCVPhonemizerを継承している", () => {
    expect(romaji).toBeInstanceOf(JPCVorVCVPhonemizer);
  });

  describe("getLastPhoneme", () => {
    const vb = makeVb([]);
    const last = (lyric: string) =>
      romaji.getLastPhoneme(createTestNotes([lyric])[0], vb);

    it("ローマ字の歌詞から母音を抽出する", () => {
      expect(last("ka")).toBe("a");
      expect(last("shi")).toBe("i");
      expect(last("tsu")).toBe("u");
      expect(last("ke")).toBe("e");
      expect(last("ro")).toBe("o");
      expect(last("n")).toBe("n");
    });

    it("平仮名の歌詞もJPCVorVCVPhonemizerと同様に扱う", () => {
      expect(last("か")).toBe("a");
      expect(last("・あ")).toBe("a");
      expect(last("R")).toBe("-");
      expect(romaji.getLastPhoneme(undefined, vb)).toBe("-");
    });
  });

  describe("applyOto", () => {
    it("ローマ字の歌詞を平仮名に変換してotoを検索する", () => {
      const vb = makeVb([rec("か", 60, 10)]);
      const [note] = createTestNotes(["ka"]);
      note.applyOto(vb);
      expect(note.atAlias).toBe("か");
    });

    it("前のノートの母音を使ってVCVを検索する(母音eを含む)", () => {
      const vb = makeVb([rec("e か", 90, 20), rec("a か", 80, 20)]);
      const [, ka] = createTestNotes(["e", "ka"]);
      ka.applyOto(vb);
      expect(ka.atAlias).toBe("e か");
    });

    it("!付きの歌詞は変換せず、!を除いて検索する", () => {
      const vb = makeVb([rec("ka", 60, 10)]);
      const [note] = createTestNotes(["!ka"]);
      note.applyOto(vb);
      expect(note.atAlias).toBe("ka");
    });

    it("空文字列の歌詞は原音なしとして扱う", () => {
      const vb = makeVb([rec("か", 60, 10)]);
      const [note] = createTestNotes([""]);
      note.applyOto(vb);
      expect(note.oto).toBeUndefined();
      expect(vb.getOtoRecord).not.toHaveBeenCalled();
    });
  });

  describe("getRequestParam", () => {
    it("ローマ字でも平仮名と同じリクエストを返し、エンベロープを永続化しない", () => {
      const records = [rec("あ", 80, 40), rec("か", 60, 25)];
      const vbRomaji = makeVb(records);
      const vbJp = makeVb(records);
      const [a, ka] = createTestNotes(["a", "ka"]);
      const [あ, か] = createTestNotes(["あ", "か"], jp);
      [a, ka].forEach((n) => n.applyOto(vbRomaji));
      [あ, か].forEach((n) => n.applyOto(vbJp));

      const romajiParams = [a, ka].map((n) =>
        romaji.getRequestParam(vbRomaji, n, "", defaultNote),
      );
      const jpParams = [あ, か].map((n) =>
        jp.getRequestParam(vbJp, n, "", defaultNote),
      );

      expect(romajiParams).toEqual(jpParams);
      expect(romajiParams[0][0].append.envelope.point).toEqual([0, 5, 25, 0]);
      expect(romajiParams[1][0].append.envelope.point).toEqual([0, 25, 35]);
      expect(a.envelope).toBeUndefined();
      expect(ka.envelope).toBeUndefined();
    });
  });
});
