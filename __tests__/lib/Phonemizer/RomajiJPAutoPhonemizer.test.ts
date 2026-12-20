import { describe, expect, it, vi } from "vitest";
import { Note } from "../../../src/lib/Note";
import { JPAutoPhonemizer } from "../../../src/lib/Phonemizer/JPAutoPhonemizer";
import { RomajiJPAutoPhonemizer } from "../../../src/lib/Phonemizer/RomajiJPAutoPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";

describe("RomajiJPAutoPhonemizer", () => {
  const romaji = new RomajiJPAutoPhonemizer();
  const jp = new JPAutoPhonemizer();

  const createTestNote = (
    lyric: string,
    phonemizer: JPAutoPhonemizer = romaji,
  ): Note => {
    const note = new Note();
    note.lyric = lyric;
    note.tempo = 120;
    note.notenum = 60;
    note.length = 480;
    note.phonemizer = phonemizer;
    return note;
  };

  const rec = (
    alias: string,
    pre: number,
    overlap: number,
    velocity: number = 100,
  ) => ({
    alias,
    pre,
    overlap,
    offset: 0,
    velocity,
    blank: 0,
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
  const setup = (
    vb: BaseVoiceBank,
    phonemizer: JPAutoPhonemizer,
    ...notes: Note[]
  ) => {
    notes.forEach((n, i) => {
      n.index = i;
      n.prev = (i === 0 ? undefined : notes[i - 1]) as Note;
      n.next = (i === notes.length - 1 ? undefined : notes[i + 1]) as Note;
      n.phonemizer = phonemizer;
    });
    notes.forEach((n) => n.applyOto(vb));
    return notes;
  };
  const records = () => [
    rec("あ", 80, 40, 100),
    rec("か", 60, 10, 50),
    rec("a k", 70, 30, 60),
  ];

  it("JPAutoPhonemizerを継承している", () => {
    expect(romaji).toBeInstanceOf(JPAutoPhonemizer);
  });

  describe("getLastPhoneme", () => {
    const vb = makeVb([]);
    const last = (lyric: string) =>
      romaji.getLastPhoneme(createTestNote(lyric), vb);

    it("ローマ字の歌詞から母音を抽出する", () => {
      expect(last("ka")).toBe("a");
      expect(last("shi")).toBe("i");
      expect(last("tsu")).toBe("u");
      expect(last("ke")).toBe("e");
      expect(last("ro")).toBe("o");
      expect(last("n")).toBe("n");
    });

    it("平仮名の歌詞もJPAutoPhonemizerと同様に扱う", () => {
      expect(last("か")).toBe("a");
      expect(last("・あ")).toBe("a");
      expect(last("R")).toBe("-");
      expect(romaji.getLastPhoneme(undefined, vb)).toBe("-");
    });
  });

  describe("getNextConsonant", () => {
    it("ローマ字の歌詞から子音を返す", () => {
      expect(romaji.getNextConsonant(createTestNote("ka"))?.consonant).toBe(
        "k",
      );
      expect(romaji.getNextConsonant(createTestNote("sha"))?.consonant).toBe(
        "sh",
      );
      expect(romaji.getNextConsonant(createTestNote("kya"))?.consonant).toBe(
        "ky",
      );
      expect(romaji.getNextConsonant(createTestNote("a"))).toBeNull();
    });

    it("JPAutoPhonemizerと同じ判定をする(!、VCV、・)", () => {
      expect(romaji.getNextConsonant(createTestNote("!か"))).toBeNull();
      expect(
        romaji.getNextConsonant(createTestNote("e か"), {
          alias: "e か",
        } as never),
      ).toBeNull();
      expect(romaji.getNextConsonant(createTestNote("・あ"))?.consonant).toBe(
        "・",
      );
    });

    it("変換後のエイリアスがVCVの場合は、再解決したotoを優先して子音を返さない", () => {
      const note = createTestNote("ka");
      expect(
        romaji.getNextConsonant(note, rec("a か", 60, 10) as never),
      ).toBeNull();
    });
  });

  describe("applyOto", () => {
    it("ローマ字の歌詞を平仮名に変換してotoを検索する", () => {
      const vb = makeVb(records());
      const [note] = setup(vb, romaji, createTestNote("ka"));
      expect(note.oto?.alias).toBe("か");
      expect(note.atAlias).toBe("か");
    });

    it("前のノートの母音を使ってVCVを検索する", () => {
      const vb = makeVb([...records(), rec("a か", 90, 20)]);
      const [, ka] = setup(
        vb,
        romaji,
        createTestNote("a"),
        createTestNote("ka"),
      );
      expect(ka.oto?.alias).toBe("a か");
    });
  });

  describe("VCの挿入", () => {
    it("ローマ字の歌詞でも、平仮名と同じVCが挿入される", () => {
      const vbRomaji = makeVb(records());
      const [a] = setup(
        vbRomaji,
        romaji,
        createTestNote("a"),
        createTestNote("ka"),
      );
      const vbJp = makeVb(records());
      const [あ] = setup(
        vbJp,
        jp,
        createTestNote("あ", jp),
        createTestNote("か", jp),
      );
      const planRomaji = romaji.planVC(a, vbRomaji);
      const planJp = jp.planVC(あ, vbJp);
      expect(planRomaji?.mode).toBe("insert");
      expect(planRomaji?.record.alias).toBe("a k");
      expect({
        mode: planRomaji?.mode,
        length: planRomaji?.length,
        preutter: planRomaji?.preutter,
        overlap: planRomaji?.overlap,
        stp: planRomaji?.stp,
      }).toEqual({
        mode: planJp?.mode,
        length: planJp?.length,
        preutter: planJp?.preutter,
        overlap: planJp?.overlap,
        stp: planJp?.stp,
      });
      expect(romaji.getNotesCount(vbRomaji, a)).toBe(2);
    });
  });
});
