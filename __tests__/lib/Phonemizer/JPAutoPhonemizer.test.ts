import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultNote } from "../../../src/config/note";
import { Note } from "../../../src/lib/Note";
import { JPAutoPhonemizer } from "../../../src/lib/Phonemizer/JPAutoPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";
import { noteNumToTone } from "../../../src/utils/Notenum";

describe("JPAutoPhonemizer", () => {
  const phonemizer = new JPAutoPhonemizer();
  let vb: BaseVoiceBank;

  const createTestNote = (
    lyric: string,
    notenum: number = 60,
    tempo: number = 120,
    length: number = 480,
  ): Note => {
    const note = new Note();
    note.lyric = lyric;
    note.tempo = tempo;
    note.notenum = notenum;
    note.length = length;
    note.phonemizer = phonemizer;
    return note;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vb = {
      getOtoRecord: vi.fn(),
    } as unknown as BaseVoiceBank;
  });

  describe("getLastPhoneme", () => {
    it("「あ」系の文字から母音「a」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("あ"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("か"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("さ"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("た"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("な"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("は"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("ま"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("や"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("ら"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("わ"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("が"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("ざ"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("だ"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("ば"))).toBe("a");
      expect(phonemizer.getLastPhoneme(createTestNote("ぱ"))).toBe("a");
    });

    it("「い」系の文字から母音「i」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("い"))).toBe("i");
      expect(phonemizer.getLastPhoneme(createTestNote("き"))).toBe("i");
      expect(phonemizer.getLastPhoneme(createTestNote("し"))).toBe("i");
      expect(phonemizer.getLastPhoneme(createTestNote("ち"))).toBe("i");
    });

    it("「う」系の文字から母音「u」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("う"))).toBe("u");
      expect(phonemizer.getLastPhoneme(createTestNote("く"))).toBe("u");
      expect(phonemizer.getLastPhoneme(createTestNote("す"))).toBe("u");
      expect(phonemizer.getLastPhoneme(createTestNote("つ"))).toBe("u");
    });

    it("「え」系の文字から母音「e」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("え"))).toBe("e");
      expect(phonemizer.getLastPhoneme(createTestNote("け"))).toBe("e");
      expect(phonemizer.getLastPhoneme(createTestNote("せ"))).toBe("e");
      expect(phonemizer.getLastPhoneme(createTestNote("て"))).toBe("e");
    });

    it("「お」系の文字から母音「o」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("お"))).toBe("o");
      expect(phonemizer.getLastPhoneme(createTestNote("こ"))).toBe("o");
      expect(phonemizer.getLastPhoneme(createTestNote("そ"))).toBe("o");
      expect(phonemizer.getLastPhoneme(createTestNote("と"))).toBe("o");
    });

    it("「ん」から「n」を抽出する", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("ん"))).toBe("n");
    });

    it("マッチしない場合は「-」を返す", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("R"))).toBe("-");
      expect(phonemizer.getLastPhoneme(createTestNote(""))).toBe("-");
      expect(phonemizer.getLastPhoneme(undefined)).toBe("-");
    });
  });

  describe("getLastLength", () => {
    it("note.msLengthを返す", () => {
      const note = createTestNote("あ", 60, 120, 480);
      // msLength = (60 / 120) * 480 / 480 * 1000 = 500ms
      expect(phonemizer.getLastLength(note)).toBe(500);
    });
  });

  describe("getNextConsonant", () => {
    it("CV文字から対応するConsonantParamを返す", () => {
      const note = createTestNote("か");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("k");
      expect(consonant?.type).toBe("stretch");
      expect(consonant?.lengthValue).toBe(100);
      expect(consonant?.crossfade).toBe(false);
    });

    it("「きゃ」から「ky」を抽出する", () => {
      const note = createTestNote("きゃ");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("ky");
      expect(consonant?.type).toBe("stretch");
      expect(consonant?.lengthValue).toBe(130);
    });

    it("「さ」から「s」を抽出する", () => {
      const note = createTestNote("さ");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("s");
      expect(consonant?.type).toBe("preutter");
      expect(consonant?.lengthValue).toBe(150);
      expect(consonant?.crossfade).toBe(true);
    });

    it("「ち」から「ch」を抽出する（preutter, crossfade=false）", () => {
      const note = createTestNote("ち");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("ch");
      expect(consonant?.type).toBe("preutter");
      expect(consonant?.lengthValue).toBe(150);
      expect(consonant?.crossfade).toBe(false);
    });

    it("「つ」から「ts」を抽出する", () => {
      const note = createTestNote("つ");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("ts");
      expect(consonant?.type).toBe("preutter");
      expect(consonant?.lengthValue).toBe(170);
    });

    it("「ば」から「b」を抽出する（stretch, crossfade=false）", () => {
      const note = createTestNote("ば");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("b");
      expect(consonant?.type).toBe("stretch");
      expect(consonant?.lengthValue).toBe(50);
      expect(consonant?.crossfade).toBe(false);
    });

    it("「ら」から「r」を抽出する（preutter, crossfade=true）", () => {
      const note = createTestNote("ら");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).not.toBeNull();
      expect(consonant?.consonant).toBe("r");
      expect(consonant?.type).toBe("preutter");
      expect(consonant?.lengthValue).toBe(70);
      expect(consonant?.crossfade).toBe(true);
    });

    it("歌詞がVCV形式でも、変換後のエイリアスがVCVでなければ子音を返す", () => {
      const note = createTestNote("a か");
      const consonant = phonemizer.getNextConsonant(note, null);
      expect(consonant?.consonant).toBe("k");
    });

    it("歌詞がVCV形式で、実在するVCVに変換される場合はnullを返す", () => {
      const note = createTestNote("a か");
      const consonant = phonemizer.getNextConsonant(note, {
        alias: "a か",
      } as never);
      expect(consonant).toBeNull();
    });

    it("otoがVCV変換される場合はnullを返す", () => {
      const note = createTestNote("か");
      note.oto = {
        alias: "a か", // VCV変換済み
        pre: 100,
        overlap: 50,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "aka.wav",
      };
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).toBeNull();
    });

    it("母音単独の場合はnullを返す", () => {
      const note = createTestNote("あ");
      const consonant = phonemizer.getNextConsonant(note);
      expect(consonant).toBeNull();
    });

    it("nullノートの場合はnullを返す", () => {
      const consonant = phonemizer.getNextConsonant(null as any);
      expect(consonant).toBeNull();
    });
  });

  describe("applyOto", () => {
    it("VCV音源でprevPhonemeからVCV化される", () => {
      const prevNote = createTestNote("あ");
      prevNote.phonemizer = phonemizer;

      const note = createTestNote("か");
      note.prev = prevNote;

      (vb.getOtoRecord as any).mockReturnValue({
        alias: "a か",
        pre: 120,
        overlap: 60,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "test",
        filename: "test.wav",
      });

      phonemizer.applyOto(note, vb);

      // prevPhoneme = "a" なので "a か" を検索
      expect(vb.getOtoRecord).toHaveBeenCalled();
      expect(note.oto).not.toBeUndefined();
      expect(note.otoPreutter).toBe(120);
      expect(note.otoOverlap).toBe(60);
      expect(note.atAlias).toBe("a か");
      expect(note.atFilename).toBe("test/test.wav");
    });

    it("CV音源でフォールバックされる", () => {
      const prevNote = createTestNote("あ");
      prevNote.phonemizer = phonemizer;

      const note = createTestNote("か");
      note.prev = prevNote;

      // VCV検索: null, 母音結合: null, CV検索("か")のみ見つかる
      (vb.getOtoRecord as any).mockImplementation((alias: string) =>
        alias === "か"
          ? {
              alias: "か",
              pre: 100,
              overlap: 50,
              offset: 0,
              velocity: 150,
              blank: 0,
              dirpath: "",
              filename: "ka.wav",
            }
          : null,
      );

      phonemizer.applyOto(note, vb);

      expect(note.oto).not.toBeUndefined();
      expect(note.otoPreutter).toBe(100);
      expect(note.otoOverlap).toBe(50);
      expect(note.atAlias).toBe("か");
      expect(note.atFilename).toBe("ka.wav");
    });

    it("otoが見つからない場合、デフォルト値を設定する", () => {
      const note = createTestNote("未定義");
      (vb.getOtoRecord as any).mockReturnValue(null);

      phonemizer.applyOto(note, vb);

      expect(note.oto).toBeUndefined();
      expect(note.otoPreutter).toBe(0);
      expect(note.otoOverlap).toBe(0);
      expect(note.atAlias).toBe("R");
      expect(note.atFilename).toBe("");
    });

    it("voiceColorが設定されている場合、getOtoRecordに渡される", () => {
      const note = createTestNote("あ");
      note.voiceColor = "color1";

      (vb.getOtoRecord as any).mockReturnValue({
        alias: "あ",
        pre: 100,
        overlap: 50,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "a.wav",
      });

      phonemizer.applyOto(note, vb);

      // voiceColorが渡されることを確認
      const calls = (vb.getOtoRecord as any).mock.calls;
      expect(calls.some((call: any[]) => call[2] === "color1")).toBe(true);
    });

    it("lyricがundefinedの場合、エラーをスローする", () => {
      const note = createTestNote("あ");
      (note as any)._lyric = undefined;

      expect(() => phonemizer.applyOto(note, vb)).toThrow(
        "lyric is not initial.",
      );
    });

    it("notenumがundefinedの場合、エラーをスローする", () => {
      const note = createTestNote("あ");
      (note as any)._notenum = undefined;

      expect(() => phonemizer.applyOto(note, vb)).toThrow(
        "notenum is not initial.",
      );
    });

    it("「!」マークがある場合、変換せずそのまま検索する", () => {
      const note = createTestNote("!あ");

      (vb.getOtoRecord as any).mockReturnValue({
        alias: "あ",
        pre: 100,
        overlap: 50,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "a.wav",
      });

      phonemizer.applyOto(note, vb);

      // "!あ" → "あ" として検索される
      expect(vb.getOtoRecord).toHaveBeenCalled();
      expect(note.atAlias).toBe("あ");
    });
  });

  describe("autoFitParam", () => {
    it("prevがundefinedの場合、preutter/overlapをvelocityRateで調整する", () => {
      const note = createTestNote("あ");
      note.otoPreutter = 100;
      note.otoOverlap = 50;
      note.velocity = 100;
      note.prev = undefined;

      phonemizer.autoFitParam(note);

      expect(note.atPreutter).toBe(100);
      expect(note.atOverlap).toBe(50);
      expect(note.atStp).toBe(0);
    });

    it("prevがある場合、prevMsLengthに基づいて調整する", () => {
      const prevNote = createTestNote("か", 60, 120, 480);
      prevNote.phonemizer = phonemizer;
      const note = createTestNote("き");
      note.prev = prevNote;
      note.otoPreutter = 200;
      note.otoOverlap = 100;
      note.velocity = 100;

      phonemizer.autoFitParam(note);

      // prevMsLength = 500ms * 0.5 = 250ms
      // realPreutter - realOverlap = 200 - 100 = 100
      // 250 > 100 なので調整されない
      expect(note.atPreutter).toBe(200);
      expect(note.atOverlap).toBe(100);
      expect(note.atStp).toBe(0);
    });

    it("prevMsLengthがrealPreutter - realOverlapより小さい場合、調整される", () => {
      const prevNote = createTestNote("か", 60, 120, 60);
      prevNote.phonemizer = phonemizer;
      const note = createTestNote("き");
      note.prev = prevNote;
      note.otoPreutter = 200;
      note.otoOverlap = 100;
      note.velocity = 100;
      note.stp = 10;

      phonemizer.autoFitParam(note);

      // length=60, tempo=120 → msLength = 62.5ms
      // prevMsLength = 62.5ms * 0.5 = 31.25ms
      // realPreutter - realOverlap = 200 - 100 = 100
      // 31.25 < 100 なので調整が必要
      expect(note.atPreutter).toBe(62.5);
      expect(note.atOverlap).toBe(31.25);
      expect(note.atStp).toBe(147.5);
    });

    it("atOverlap >= 20でも、autoFitParamはノートのエンベロープを書き換えない", () => {
      const prevNote = createTestNote("あ", 60, 120, 480);
      prevNote.phonemizer = phonemizer;
      prevNote.lyric = "あ"; // 非R

      const note = createTestNote("か");
      note.prev = prevNote;
      note.otoPreutter = 100;
      note.otoOverlap = 60; // atOverlap = 60 >= 20
      note.velocity = 100;

      phonemizer.autoFitParam(note);

      expect(note.atOverlap).toBe(60);
      // クロスフェードはレンダリング時にだけ反映し、ノートのエンベロープは変更しない
      expect(prevNote.envelope).toBeUndefined();
      expect(note.envelope).toBeUndefined();
    });

    it("prev.lyricが「R」の場合、クロスフェードは適用されない", () => {
      const prevNote = createTestNote("R", 60, 120, 480);
      prevNote.phonemizer = phonemizer;

      const note = createTestNote("か");
      note.prev = prevNote;
      note.otoPreutter = 100;
      note.otoOverlap = 60;
      note.velocity = 100;

      phonemizer.autoFitParam(note);

      // Rなのでクロスフェードは適用されない
      expect(prevNote.envelope).toBeUndefined();
      expect(note.envelope).toBeUndefined();
    });

    it("atOverlap < 20の場合、クロスフェードは適用されない", () => {
      const prevNote = createTestNote("あ", 60, 120, 480);
      prevNote.phonemizer = phonemizer;

      const note = createTestNote("か");
      note.prev = prevNote;
      note.otoPreutter = 100;
      note.otoOverlap = 10; // atOverlap = 10 < 20
      note.velocity = 100;

      phonemizer.autoFitParam(note);

      // atOverlap < 20なのでクロスフェードは適用されない
      expect(prevNote.envelope).toBeUndefined();
      expect(note.envelope).toBeUndefined();
    });
  });

  describe("getNotesCount", () => {
    it("next.consonantが存在せず、VC音源がない場合は1を返す", () => {
      const note = createTestNote("あ");
      note.notenum = 60;

      // nextConsonantがnullの場合
      (vb.getOtoRecord as any).mockReturnValue(null);

      expect(phonemizer.getNotesCount(vb, note)).toBe(1);
    });

    it("next.consonantが存在し、VC音源がある場合は2を返す", () => {
      const note = createTestNote("あ");
      note.notenum = 60;

      const nextNote = createTestNote("か");
      note.next = nextNote;

      // VC音源が存在する
      (vb.getOtoRecord as any).mockReturnValue({
        alias: "a k",
        pre: 50,
        overlap: 25,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "ak.wav",
      });

      expect(phonemizer.getNotesCount(vb, note)).toBe(2);
    });

    it("next.consonantが存在するがVC音源がない場合は1を返す", () => {
      const note = createTestNote("あ");
      note.notenum = 60;

      const nextNote = createTestNote("か");
      note.next = nextNote;

      // VC音源が存在しない
      (vb.getOtoRecord as any).mockReturnValue(null);

      expect(phonemizer.getNotesCount(vb, note)).toBe(1);
    });
  });

  describe("getVCTargetLength", () => {
    it("type=stretchでblankが負の場合、blank絶対値 - preを返す", () => {
      const note = createTestNote("あ");
      const vcOtoRecord = {
        alias: "a k",
        pre: 50,
        overlap: 25,
        offset: 0,
        velocity: 100,
        blank: -200, // 負の場合: offsetからblankまでの長さ
        dirpath: "",
        filename: "ak.wav",
      };
      const consonantParam = {
        consonant: "k",
        cvs: ["k", "か", "く", "け", "こ"],
        type: "stretch" as const,
        lengthValue: 100,
        crossfade: false,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // |blank| - pre = 200 - 50 = 150
      expect(length).toBe(150);
    });

    it("type=stretchでnextが存在し、next.oto.overlapが負の場合", () => {
      const note = createTestNote("あ");
      const nextNote = createTestNote("か");
      nextNote.oto = {
        alias: "か",
        pre: 120,
        overlap: -30, // 負のoverlap
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "ka.wav",
      };
      note.next = nextNote;

      const vcOtoRecord = {
        alias: "a k",
        pre: 50,
        overlap: 25,
        offset: 0,
        velocity: 100,
        blank: 0, // 正の場合
        dirpath: "",
        filename: "ak.wav",
      };
      const consonantParam = {
        consonant: "k",
        cvs: ["k", "か", "く", "け", "こ"],
        type: "stretch" as const,
        lengthValue: 100,
        crossfade: false,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // next.oto.pre - next.oto.overlap = 120 - (-30) = 150
      expect(length).toBe(150);
    });

    it("type=stretchでnextが存在し、blankが正の場合、next.oto.preを返す", () => {
      const note = createTestNote("あ");
      const nextNote = createTestNote("か");
      nextNote.oto = {
        alias: "か",
        pre: 120,
        overlap: 50,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "ka.wav",
      };
      note.next = nextNote;

      const vcOtoRecord = {
        alias: "a k",
        pre: 50,
        overlap: 25,
        offset: 0,
        velocity: 100,
        blank: 100, // 正の場合
        dirpath: "",
        filename: "ak.wav",
      };
      const consonantParam = {
        consonant: "k",
        cvs: ["k", "か", "く", "け", "こ"],
        type: "stretch" as const,
        lengthValue: 100,
        crossfade: false,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // next.oto.pre = 120
      expect(length).toBe(120);
    });

    it("type=preutterでnextが存在する場合、next.oto.preを返す", () => {
      const note = createTestNote("あ");
      const nextNote = createTestNote("さ");
      nextNote.oto = {
        alias: "さ",
        pre: 150,
        overlap: 60,
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "sa.wav",
      };
      note.next = nextNote;

      const vcOtoRecord = {
        alias: "a s",
        pre: 80,
        overlap: 40,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "as.wav",
      };
      const consonantParam = {
        consonant: "s",
        cvs: ["s", "さ", "すぃ", "す", "せ", "そ"],
        type: "preutter" as const,
        lengthValue: 150,
        crossfade: true,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // next.oto.pre = 150
      expect(length).toBe(150);
    });

    it("type=preutterでnext.oto.overlapが負の場合、pre - overlapを返す", () => {
      const note = createTestNote("あ");
      const nextNote = createTestNote("さ");
      nextNote.oto = {
        alias: "さ",
        pre: 150,
        overlap: -20, // 負のoverlap
        offset: 0,
        velocity: 150,
        blank: 0,
        dirpath: "",
        filename: "sa.wav",
      };
      note.next = nextNote;

      const vcOtoRecord = {
        alias: "a s",
        pre: 80,
        overlap: 40,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "as.wav",
      };
      const consonantParam = {
        consonant: "s",
        cvs: ["s", "さ", "すぃ", "す", "せ", "そ"],
        type: "preutter" as const,
        lengthValue: 150,
        crossfade: true,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // next.oto.pre - next.oto.overlap = 150 - (-20) = 170
      expect(length).toBe(170);
    });

    it("type=preutterでnextがない場合、lengthValueを返す", () => {
      const note = createTestNote("あ");
      // note.next = undefined

      const vcOtoRecord = {
        alias: "a s",
        pre: 80,
        overlap: 40,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "as.wav",
      };
      const consonantParam = {
        consonant: "s",
        cvs: ["s", "さ", "すぃ", "す", "せ", "そ"],
        type: "preutter" as const,
        lengthValue: 150,
        crossfade: true,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // lengthValue = 150
      expect(length).toBe(150);
    });

    it("type=valueの場合、consonantParamのlengthValueを返す", () => {
      const note = createTestNote("あ");

      const vcOtoRecord = {
        alias: "a x",
        pre: 80,
        overlap: 40,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "ax.wav",
      };
      const consonantParam = {
        consonant: "x",
        cvs: ["x", "xa"],
        type: "value" as const,
        lengthValue: 200,
        crossfade: false,
      };

      const length = phonemizer.getVCTargetLength(
        note,
        vcOtoRecord,
        consonantParam,
      );
      // lengthValue = 200
      expect(length).toBe(200);
    });
  });

  describe("vcAutoFitParam", () => {
    it("prevMsLength >= realPreutter - realOverlapの場合、そのまま返す", () => {
      const note = createTestNote("あ", 60, 120, 480);
      // msLength = 500ms
      const vcOtoRecord = {
        alias: "a k",
        pre: 100,
        overlap: 50,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "ak.wav",
      };
      const vcTargetNoteLength = 200;

      const result = phonemizer.vcAutoFitParam(
        note,
        vcOtoRecord,
        vcTargetNoteLength,
      );

      // prevMsLength = 500 - 200 = 300ms
      // realPreutter - realOverlap = 100 - 50 = 50ms
      // 300 >= 50 なので調整不要
      expect(result.preutter).toBe(100);
      expect(result.overlap).toBe(50);
      expect(result.stp).toBe(0);
    });

    it("prevMsLength < realPreutter - realOverlapの場合、比例計算される", () => {
      const note = createTestNote("あ", 60, 120, 480);
      // msLength = 500ms
      const vcOtoRecord = {
        alias: "a k",
        pre: 200,
        overlap: 100,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "ak.wav",
      };
      const vcTargetNoteLength = 350;

      const result = phonemizer.vcAutoFitParam(
        note,
        vcOtoRecord,
        vcTargetNoteLength,
      );

      // prevMsLength = (500 - 350) * 0.5 = 75ms (通常ノートと同様に係数0.5を掛ける)
      // realPreutter - realOverlap = 200 - 100 = 100ms
      // 75 < 100 なので調整必要
      // preutter = (200 / 100) * 75 = 150
      // overlap = (100 / 100) * 75 = 75
      // stp = 200 - 150 + 0 = 50
      expect(result.preutter).toBe(150);
      expect(result.overlap).toBe(75);
      expect(result.stp).toBe(50);
    });

    it("休符の場合は係数1.0で比例計算される", () => {
      const note = createTestNote("R", 60, 120, 480);
      const vcOtoRecord = {
        alias: "- k",
        pre: 200,
        overlap: 100,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "k.wav",
      };

      const result = phonemizer.vcAutoFitParam(note, vcOtoRecord, 450);

      // prevMsLength = (500 - 450) * 1.0 = 50ms
      expect(result.preutter).toBe(100);
      expect(result.overlap).toBe(50);
      expect(result.stp).toBe(100);
    });

    it("prevMsLengthを明示した場合はその値を使う", () => {
      const note = createTestNote("R", 60, 120, 480);
      const vcOtoRecord = {
        alias: "- k",
        pre: 200,
        overlap: 100,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "k.wav",
      };

      const result = phonemizer.vcAutoFitParam(note, vcOtoRecord, 450, 0);

      expect(result.preutter).toBe(0);
      expect(result.overlap).toBe(0);
      expect(result.stp).toBe(200);
    });

    it("realPreutterまたはrealOverlapがNaNの場合、デフォルト値を返す", () => {
      const note = createTestNote("あ", 60, 120, 480);
      const vcOtoRecord = {
        alias: "a k",
        pre: NaN, // NaN
        overlap: 50,
        offset: 0,
        velocity: 100,
        blank: 0,
        dirpath: "",
        filename: "ak.wav",
      };
      const vcTargetNoteLength = 200;

      const result = phonemizer.vcAutoFitParam(
        note,
        vcOtoRecord,
        vcTargetNoteLength,
      );

      // NaNなので何も設定されない
      expect(result.preutter).toBe(0);
      expect(result.overlap).toBe(0);
      expect(result.stp).toBe(0);
    });
  });

  describe("・とVCV判定", () => {
    it("「・あ」は子音「・」として抽出され、最後の音素はaになる", () => {
      const note = createTestNote("・あ");
      expect(phonemizer.getNextConsonant(note)?.consonant).toBe("・");
      expect(phonemizer.getLastPhoneme(note)).toBe("a");
    });

    it("母音eに続く連続音は、実在するVCVに解決される場合だけVCVとして判定される", () => {
      const note = createTestNote("e か");
      expect(phonemizer.getNextConsonant(note, null)?.consonant).toBe("k");
      expect(
        phonemizer.getNextConsonant(note, { alias: "e か" } as never),
      ).toBeNull();
    });

    it("!付きのノートは子音を返さない(直前へのVC挿入を拑止する)", () => {
      expect(phonemizer.getNextConsonant(createTestNote("!か"))).toBeNull();
      expect(phonemizer.getNextConsonant(createTestNote("!?か"))).toBeNull();
    });
  });

  describe("VCの挿入(planVC/getNotesCount/getRequestParam)", () => {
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
    /** ノートを連結し、前から順にapplyOtoする */
    const setup = (vbToUse: BaseVoiceBank, ...notes: Note[]) => {
      notes.forEach((n, i) => {
        n.index = i;
        n.prev = i === 0 ? undefined : notes[i - 1];
        n.next = i === notes.length - 1 ? undefined : notes[i + 1];
        n.phonemizer = phonemizer;
      });
      notes.forEach((n) => n.applyOto(vbToUse));
      return notes;
    };
    const baseRecords = () => [
      rec("あ", 80, 40, 100),
      rec("か", 60, 10, 50),
      rec("a k", 70, 30, 60),
    ];

    it("通常ノートではVCを挿入し、Vは後方ノートの原音設定上の先行発声となる", () => {
      const vb2 = makeVb(baseRecords());
      const [a, ka] = setup(vb2, createTestNote("あ"), createTestNote("か"));
      const plan = phonemizer.planVC(a, vb2);
      expect(plan?.mode).toBe("insert");
      expect(plan?.length).toBe(60);
      expect(plan?.preutter).toBe(70);
      expect(plan?.overlap).toBe(30);
      expect(plan?.stp).toBe(0);
      expect(phonemizer.getNotesCount(vb2, a)).toBe(2);
      expect(phonemizer.getLastLength(a)).toBe(60);
      // VCを伴う後方ノートの自動調節はVを前側の長さ(係数1.0)として使う
      expect(ka.atPreutter).toBe(60);
      expect(ka.atOverlap).toBe(10);
    });

    it("後方ノートの子音速度によってVが伸縮する", () => {
      const vb2 = makeVb(baseRecords());
      const next = createTestNote("か");
      next.velocity = 0; // velocityRate = 2
      const [a] = setup(vb2, createTestNote("あ"), next);
      expect(phonemizer.planVC(a, vb2)?.length).toBe(120);
    });

    it("VCのエイリアスがない場合は子音や単独音にフォールバックせず挿入しない", () => {
      const vb2 = makeVb([
        rec("あ", 80, 40, 100),
        rec("か", 60, 10, 50),
        rec("k", 70, 30, 60),
        rec("* k", 70, 30, 60),
      ]);
      const [a] = setup(vb2, createTestNote("あ"), createTestNote("か"));
      expect(phonemizer.planVC(a, vb2)).toBeNull();
      expect(phonemizer.getNotesCount(vb2, a)).toBe(1);
    });

    it("suffix付きVCを優先し、ない場合はsuffix無しVCを使う", () => {
      const withSuffix = makeVb([
        ...baseRecords(),
        rec("あ_B", 80, 40, 100),
        rec("a k_B", 71, 31, 60),
      ]);
      const [a1] = setup(
        withSuffix,
        createTestNote("あ_B"),
        createTestNote("か"),
      );
      expect(phonemizer.planVC(a1, withSuffix)?.record.alias).toBe("a k_B");

      const withoutSuffix = makeVb([
        ...baseRecords(),
        rec("あ_B", 80, 40, 100),
      ]);
      const [a2] = setup(
        withoutSuffix,
        createTestNote("あ_B"),
        createTestNote("か"),
      );
      expect(phonemizer.planVC(a2, withoutSuffix)?.record.alias).toBe("a k");
    });

    it("後方ノートが!付きの場合はVCを挿入しない", () => {
      const vb2 = makeVb(baseRecords());
      const [a] = setup(vb2, createTestNote("あ"), createTestNote("!か"));
      expect(phonemizer.planVC(a, vb2)).toBeNull();
    });

    it("後方ノートが連続音として解決される場合はVCを挿入しない", () => {
      const vb2 = makeVb([...baseRecords(), rec("a か", 90, 45, 100)]);
      const [a] = setup(vb2, createTestNote("あ"), createTestNote("か"));
      expect(phonemizer.planVC(a, vb2)).toBeNull();
    });

    it("後方ノートの原音設定が見つからなくても例外を投げず、lengthValueを使う", () => {
      const vb2 = makeVb([rec("あ", 80, 40, 100), rec("a k", 70, 30, 60)]);
      const [a] = setup(vb2, createTestNote("あ"), createTestNote("か"));
      expect(phonemizer.planVC(a, vb2)?.length).toBe(100);
    });

    it("保護範囲(ノート長の1/4と固定範囲の終端の小さい方)にかからないようにVCの先行発声とオーバーラップをautofitする", () => {
      // ノート長L = 125ms(tempo120, 120tick)、V = 60。固定範囲の終端(ノート時間) = F - atPreutter = F - 80
      // 保護範囲 = min(31.25, F - 80)、余白 = 125 - 60 - 保護範囲
      const makeVb2 = (fixed: number) =>
        makeVb([
          rec("あ", 80, 40, fixed),
          rec("か", 60, 10, 50),
          rec("a k", 70, 30, 60),
        ]);
      const shortNote = () => createTestNote("あ", 60, 120, 120);

      // 固定範囲の終端=20 < 31.25 なので保護範囲=20、余白=45 >= 先行発声-オーバーラップ(40) で比例縮小はしない。
      // ただしVCの頭(L - V - 先行発声 = 125 - 60 - 70 = -5)がノート時間0より前に出るため、
      // オーバーラップの終端(25)を保って先行発声とオーバーラップを5ずつ縮め、stpで補う。
      const roomy = makeVb2(100);
      const [a] = setup(roomy, shortNote(), createTestNote("か"));
      const roomyPlan = phonemizer.planVC(a, roomy);
      expect(roomyPlan?.mode).toBe("insert");
      expect(roomyPlan?.preutter).toBeCloseTo(65);
      expect(roomyPlan?.overlap).toBeCloseTo(25);
      expect(roomyPlan?.stp).toBeCloseTo(5);

      // 固定範囲の終端が大きくても保護範囲は31.25で頭打ちになり、余白=33.75 < 40 なので比例縮小しstpで補う
      const ratio = 33.75 / 40;
      for (const fixed of [451, 500, 1000]) {
        const tight = makeVb2(fixed);
        const [b] = setup(tight, shortNote(), createTestNote("か"));
        const tightPlan = phonemizer.planVC(b, tight);
        expect(tightPlan?.mode).toBe("insert");
        expect(tightPlan?.preutter).toBeCloseTo(70 * ratio);
        expect(tightPlan?.overlap).toBeCloseTo(30 * ratio);
        expect(tightPlan?.stp).toBeCloseTo(70 - 70 * ratio);
        expect(phonemizer.getNotesCount(tight, b)).toBe(2);
      }
    });

    it("VCの頭がノート時間0より前に出る場合は、オーバーラップの終端を保って先行発声とオーバーラップを同量縮める", () => {
      // L = 125ms、V = 60、保護範囲 = 31.25、余白 = 33.75。VCの先行発声=100、オーバーラップ=60
      // 比例縮小で先行発声=84.375、オーバーラップ=50.625。L - V = 65 を超える19.375を同量縮める。
      const vb2 = makeVb([
        rec("あ", 80, 40, 500),
        rec("か", 60, 10, 50),
        rec("a k", 100, 60, 60),
      ]);
      const [a] = setup(
        vb2,
        createTestNote("あ", 60, 120, 120),
        createTestNote("か"),
      );
      const plan = phonemizer.planVC(a, vb2);
      expect(plan?.mode).toBe("insert");
      expect(plan?.preutter).toBeCloseTo(65);
      expect(plan?.overlap).toBeCloseTo(31.25);
      expect(plan?.stp).toBeCloseTo(35);
      // VCの頭はノート時間0以降、オーバーラップの終端は保護範囲の終端(31.25)
      expect(125 - 60 - plan!.preutter).toBeGreaterThanOrEqual(-1e-9);
      expect(125 - 60 - plan!.preutter + plan!.overlap).toBeCloseTo(31.25);
    });

    it("固定範囲の終端が最低クロスフェード長より短い場合も、オーバーラップは最低クロスフェード長(20ms)以上を確保する", () => {
      // 固定範囲の終端 = 80 - 80 = 0。保護範囲は下限の20となる
      const vb2 = makeVb([
        rec("あ", 80, 40, 80),
        rec("か", 60, 10, 50),
        rec("a k", 70, 30, 60),
      ]);
      const [a] = setup(
        vb2,
        createTestNote("あ", 60, 120, 120),
        createTestNote("か"),
      );
      const plan = phonemizer.planVC(a, vb2);
      expect(plan?.mode).toBe("insert");
      expect(plan!.overlap).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(125 - 60 - plan!.preutter).toBeGreaterThanOrEqual(-1e-9);
    });

    it("余白が最低クロスフェード長(20ms)未満の場合は挿入しない", () => {
      // L = 250ms、固定範囲の終端が大きい場合の保護範囲 = 62.5、余白 = 187.5 - V
      const makeVb2 = (vcPre: number) =>
        makeVb([
          rec("あ", 80, 40, 500),
          rec("か", vcPre, 10, 50),
          rec("a k", 70, 30, 60),
        ]);
      const longNote = () => createTestNote("あ", 60, 120, 240);

      // 余白=20は挿入でき、余白<20は挿入しない
      const limit = makeVb2(167.5);
      const [a] = setup(limit, longNote(), createTestNote("か"));
      expect(phonemizer.planVC(a, limit)?.mode).toBe("insert");
      const over = makeVb2(167.51);
      const [b] = setup(over, longNote(), createTestNote("か"));
      expect(phonemizer.planVC(b, over)).toBeNull();
      expect(phonemizer.getNotesCount(over, b)).toBe(1);
    });

    it("固定範囲の終端は子音速度によって伸縮するが、保護範囲はノート長の1/4で頭打ちになる", () => {
      // velocity=0 のとき velocityRate=2。固定範囲の終端 = 300*2 - 80*2 = 440。
      // 保護範囲 = min(500/4, 440) = 125、V = 60、余白 = 500 - 60 - 125 = 315 なので挿入する(上限がなければ余白0で挿入されない)
      const vb2 = makeVb([
        rec("あ", 80, 40, 300),
        rec("か", 60, 10, 50),
        rec("a k", 70, 30, 60),
      ]);
      const first = createTestNote("あ");
      first.velocity = 0;
      const [a] = setup(vb2, first, createTestNote("か"));
      const plan = phonemizer.planVC(a, vb2);
      expect(plan?.mode).toBe("insert");
      expect(plan?.stp).toBe(0);
    });

    it("ノート長がVに最低クロスフェード長さ3つ分(60ms)を加えた長さ未満の場合はVCを挿入しない", () => {
      const vb2 = makeVb(baseRecords());
      // length=115 → 119.79ms < 60 + 60
      const [a] = setup(
        vb2,
        createTestNote("あ", 60, 120, 115),
        createTestNote("か"),
      );
      expect(phonemizer.planVC(a, vb2)).toBeNull();
      // length=116 → 120.83ms >= 120
      const [b] = setup(
        vb2,
        createTestNote("あ", 60, 120, 116),
        createTestNote("か"),
      );
      expect(phonemizer.planVC(b, vb2)?.mode).toBe("insert");
    });

    it("Vがノート長を超える場合はVCを挿入しない", () => {
      const vb2 = makeVb(baseRecords());
      const first = createTestNote("あ", 60, 120, 30); // 31.25ms
      const [a] = setup(vb2, first, createTestNote("か"));
      expect(phonemizer.planVC(a, vb2)).toBeNull();
    });

    it("getRequestParamの件数がgetNotesCountと一致し、エンベロープを永続化しない", () => {
      const vb2 = makeVb(baseRecords());
      const [a, ka] = setup(vb2, createTestNote("あ"), createTestNote("か"));
      const defaultEnvelopeBefore = JSON.stringify(defaultNote.envelope);

      const params = phonemizer.getRequestParam(vb2, a, "", defaultNote);

      expect(params.length).toBe(phonemizer.getNotesCount(vb2, a));
      expect(params.length).toBe(2);
      // CVの出力長 = atPreutter + ノート長 - V - VCの先行発声 + VCのオーバーラップ = 80 + 500 - 60 - 70 + 30
      expect(params[0].append.length).toBe(480);
      expect(params[0].resamp?.targetMs).toBe(550);
      // CV→VCのクロスフェードはVCのオーバーラップ
      expect(params[0].append.envelope.point[2]).toBe(30);
      expect(params[0].append.envelope.point[3]).toBe(0);
      // VCの出力長 = V + VCの先行発声 - 後方ノートの先行発声 + 後方ノートのオーバーラップ = 60 + 70 - 60 + 10
      expect(params[1].append.length).toBe(80);
      expect(params[1].append.overlap).toBe(30);
      expect(params[1].resamp?.velocity).toBe(100);
      expect(params[1].resamp?.inputWav).toBe("a_k.wav");
      expect(params[1].resamp?.targetMs).toBe(150);
      // 破裂音(crossfade=false)のVC末尾のフェードアウトは10ms
      expect(params[1].append.envelope.point).toEqual([0, 30, 10, 0]);
      // ノートとデフォルト値のエンベロープは変更されない
      expect(a.envelope).toBeUndefined();
      expect(ka.envelope).toBeUndefined();
      expect(JSON.stringify(defaultNote.envelope)).toBe(defaultEnvelopeBefore);
    });

    it("クロスフェードする子音では後方ノートの先行発声とオーバーラップがVとなる", () => {
      const vb2 = makeVb([
        rec("あ", 80, 40, 100),
        rec("さ", 90, 20, 50),
        rec("a s", 70, 30, 60),
      ]);
      const [a, sa] = setup(vb2, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb2)?.length).toBe(90);
      expect(sa.atPreutter).toBe(90);
      expect(sa.atOverlap).toBe(90);
      expect(sa.atStp).toBe(0);

      const params = phonemizer.getRequestParam(vb2, a, "", defaultNote);
      // VCの出力長 = V + VCの先行発声 = 90 + 70
      expect(params[1].append.length).toBe(160);
      expect(params[1].append.envelope.point).toEqual([0, 30, 90, 0]);
      // 後方ノートのフェードインもV
      const nextParams = phonemizer.getRequestParam(vb2, sa, "", defaultNote);
      expect(nextParams[0].append.envelope.point[0]).toBe(0);
      expect(nextParams[0].append.envelope.point[1]).toBe(90);
      expect(sa.envelope).toBeUndefined();
    });

    it("VCを伴わないCV→CVはオーバーラップが20ms以上ならレンダリング時にクロスフェードする", () => {
      const vb2 = makeVb([rec("あ", 80, 40, 100), rec("い", 60, 25, 50)]);
      const [a, i] = setup(vb2, createTestNote("あ"), createTestNote("い"));
      const first = phonemizer.getRequestParam(vb2, a, "", defaultNote);
      const second = phonemizer.getRequestParam(vb2, i, "", defaultNote);
      expect(first.length).toBe(1);
      expect(first[0].append.envelope.point[2]).toBe(25);
      expect(second[0].append.envelope.point[1]).toBe(25);
      expect(a.envelope).toBeUndefined();
      expect(i.envelope).toBeUndefined();
    });

    describe("明示的なVCVとVC", () => {
      it("明示的なVCV(a か)は、実際の先行音素が違っても有効なら尊重される", () => {
        const vb2 = makeVb([
          rec("い", 80, 40),
          rec("か", 60, 10),
          rec("a か", 65, 20),
        ]);
        const [, ka] = setup(vb2, createTestNote("い"), createTestNote("a か"));
        expect(ka.oto?.alias).toBe("a か");
      });

      it("明示的なVCVの原音設定がない場合は通常の解決(CV)にフォールバックする", () => {
        const vb2 = makeVb([rec("い", 80, 40), rec("か", 60, 10)]);
        const [, ka] = setup(vb2, createTestNote("い"), createTestNote("a か"));
        expect(ka.oto?.alias).toBe("か");
      });

      it("存在しないVCVを歌詞に指定した場合は保護されず、VCが挿入される", () => {
        const vb2 = makeVb(baseRecords());
        const [a] = setup(vb2, createTestNote("あ"), createTestNote("a か"));
        const plan = phonemizer.planVC(a, vb2);
        expect(plan?.mode).toBe("insert");
        expect(plan?.record.alias).toBe("a k");
        expect(phonemizer.getNotesCount(vb2, a)).toBe(2);
      });

      it("存在するVCVを歌詞に指定した場合は保護され、VCが挿入されない", () => {
        const vb2 = makeVb([...baseRecords(), rec("a か", 90, 45, 100)]);
        const [a, ka] = setup(
          vb2,
          createTestNote("あ"),
          createTestNote("a か"),
        );
        expect(ka.oto?.alias).toBe("a か");
        expect(phonemizer.planVC(a, vb2)).toBeNull();
      });

      it("明示的なVCノートの後ろでは、CVはVCV化されずCVのまま解決される", () => {
        const vb2 = makeVb([
          rec("あ", 80, 40),
          rec("か", 60, 10),
          rec("a k", 70, 30, 60),
          rec("a か", 65, 20),
        ]);
        const [a, vc, ka] = setup(
          vb2,
          createTestNote("あ"),
          createTestNote("a k", 60, 120, 60),
          createTestNote("か"),
        );
        expect(ka.oto?.alias).toBe("か");
        // 明示したVCがある場合、先行ノートにVCを重ねて挿入しない
        expect(phonemizer.planVC(a, vb2)).toBeNull();
        expect(phonemizer.getNotesCount(vb2, a)).toBe(1);
        // VCノート自身はVCを挿入しない
        expect(phonemizer.planVC(vc, vb2)).toBeNull();
      });
    });

    describe("休符", () => {
      it("休符が十分長い場合は無音部とVCに分割し、後置ノートの値でVCを検索する", () => {
        const vb2 = makeVb([rec("か", 60, 10, 50), rec("- k", 70, 30, 60)]);
        const rest = createTestNote("R", 40);
        const [r] = setup(vb2, rest, createTestNote("か", 60));
        const plan = phonemizer.planVC(r, vb2);
        expect(plan?.mode).toBe("split");
        // gap = 500 - 60 = 440, 無音部 = 440 - (70 - 30)
        expect(plan?.silentLength).toBe(400);
        expect(phonemizer.getNotesCount(vb2, r)).toBe(2);
        expect(phonemizer.getLastLength(r)).toBe(60);

        const params = phonemizer.getRequestParam(vb2, r, "", defaultNote);
        expect(params.length).toBe(2);
        expect(params[0].resamp).toBeUndefined();
        expect(params[0].append.length).toBe(400);
        expect(params[1].resamp?.inputWav).toBe("-_k.wav");
        expect(params[1].resamp?.targetTone).toBe(noteNumToTone(60));
      });

      it("休符がVより短い場合は休符全体をVCに置き換え、Vを休符の長さに縮める", () => {
        const vb2 = makeVb([rec("か", 60, 10, 50), rec("- k", 70, 30, 60)]);
        const [r] = setup(
          vb2,
          createTestNote("R", 60, 120, 24), // 25ms
          createTestNote("か"),
        );
        const plan = phonemizer.planVC(r, vb2);
        expect(plan?.mode).toBe("replace");
        expect(plan?.length).toBe(25);
        expect(plan?.gap).toBe(0);
        // 前のノートが無い場合、前側に使える長さは0
        expect(plan?.preutter).toBe(0);
        expect(plan?.stp).toBe(70);
        expect(phonemizer.getNotesCount(vb2, r)).toBe(1);
        const params = phonemizer.getRequestParam(vb2, r, "", defaultNote);
        expect(params.length).toBe(1);
        expect(params[0].resamp).toBeDefined();
      });

      it("休符を置き換えるVCは前のノートの長さ(係数0.5)を勘案し、前のノートの長さもそれに合わせて変わる", () => {
        const vb2 = makeVb([
          rec("あ", 80, 40, 100),
          rec("か", 60, 10, 50),
          rec("a k", 70, 30, 60),
          rec("- k", 70, 30, 60),
        ]);
        const [a, r] = setup(
          vb2,
          createTestNote("あ"),
          createTestNote("R", 60, 120, 24), // 25ms
          createTestNote("か"),
        );
        const plan = phonemizer.planVC(r, vb2);
        expect(plan?.mode).toBe("replace");
        // 前側に使える長さ = 0 + 500 * 0.5 = 250 で、十分なので圧縮されない
        expect(plan?.preutter).toBe(70);
        expect(plan?.overlap).toBe(30);
        expect(plan?.stp).toBe(0);
        // 前のノートの出力長 = atPreutter + ノート長 - (VCの先行発声 - gap) + VCのオーバーラップ
        const params = phonemizer.getRequestParam(vb2, a, "", defaultNote);
        expect(params.length).toBe(1);
        expect(params[0].append.length).toBe(80 + 500 - 70 + 30);
        expect(params[0].append.envelope.point[2]).toBe(30);
      });
    });
  });
});
