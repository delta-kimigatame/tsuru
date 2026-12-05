import { describe, expect, it, vi } from "vitest";
import { defaultNote } from "../../../src/config/note";
import { Note } from "../../../src/lib/Note";
import { JPPresampPhonemizer } from "../../../src/lib/Phonemizer/JPPresampPhonemizer";
import { BaseVoiceBank } from "../../../src/lib/VoiceBanks/BaseVoiceBank";
import {
  Presamp,
  PresampConsonantParams,
} from "../../../src/lib/VoiceBanks/Presamp";
import { noteNumToTone } from "../../../src/utils/Notenum";

describe("JPPresampPhonemizer", () => {
  const phonemizer = new JPPresampPhonemizer();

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

  /** presampを省略するとpresamp.iniを持たない音源となる */
  const makeVb = (
    records: Array<ReturnType<typeof rec>>,
    presamp?: Presamp,
  ): BaseVoiceBank => {
    const map = new Map(records.map((r) => [r.alias, r]));
    return {
      getOtoRecord: vi.fn(
        (alias: string) => map.get(alias.replace(/^\?/, "")) ?? null,
      ),
      getSuffix: vi.fn(() => ""),
      presamp,
    } as unknown as BaseVoiceBank;
  };

  const presampWith = (mutate: (presamp: Presamp) => void): Presamp => {
    const presamp = new Presamp();
    mutate(presamp);
    return presamp;
  };

  /** ノートを連結し、前から順にapplyOtoする */
  const setup = (vb: BaseVoiceBank, ...notes: Note[]) => {
    notes.forEach((n, i) => {
      n.index = i;
      n.prev = (i === 0 ? undefined : notes[i - 1]) as Note;
      n.next = (i === notes.length - 1 ? undefined : notes[i + 1]) as Note;
      n.phonemizer = phonemizer;
    });
    notes.forEach((n) => n.applyOto(vb));
    return notes;
  };

  const getOto = (
    vb: BaseVoiceBank,
    prevPhoneme: string,
    note: Note,
    lyric: string = note.lyric,
    voiceColor: string = "",
  ) => phonemizer["getOtoRecord"](vb, prevPhoneme, note, lyric, 60, voiceColor);

  describe("getLastPhoneme", () => {
    describe("presamp.iniがない場合(デフォルト値)", () => {
      const vb = makeVb([]);

      it("「あ」系の文字から母音「a」を抽出する", () => {
        for (const lyric of ["あ", "か", "さ", "た", "な", "は", "ま", "や"]) {
          expect(phonemizer.getLastPhoneme(createTestNote(lyric), vb)).toBe(
            "a",
          );
        }
      });

      it("「い」「う」「え」「お」系の文字から母音を抽出する", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("き"), vb)).toBe("i");
        expect(phonemizer.getLastPhoneme(createTestNote("く"), vb)).toBe("u");
        expect(phonemizer.getLastPhoneme(createTestNote("け"), vb)).toBe("e");
        expect(phonemizer.getLastPhoneme(createTestNote("こ"), vb)).toBe("o");
      });

      it("拗音は後ろの文字で判定する", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("きゃ"), vb)).toBe("a");
        expect(phonemizer.getLastPhoneme(createTestNote("きゅ"), vb)).toBe("u");
      });

      it("「ん」から「n」を抽出する", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("ん"), vb)).toBe("n");
      });

      it("suffix付きでも母音を抽出する", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("か_B"), vb)).toBe("a");
      });

      it("マッチしない場合は「-」を返す", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("R"), vb)).toBe("-");
        expect(phonemizer.getLastPhoneme(createTestNote(""), vb)).toBe("-");
        expect(phonemizer.getLastPhoneme(undefined, vb)).toBe("-");
      });
    });

    describe("presampがカスタム設定の場合", () => {
      const vb = makeVb(
        [],
        presampWith((p) => {
          p.vowels = [
            {
              symbol: "x",
              representative: "ぱ",
              CVs: ["ぱ", "ば"],
              volume: 100,
            },
            {
              symbol: "a",
              representative: "あ",
              CVs: ["あ", "か"],
              volume: 100,
            },
          ];
        }),
      );

      it("カスタム母音設定に従って抽出する", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("ぱ"), vb)).toBe("x");
        expect(phonemizer.getLastPhoneme(createTestNote("ば"), vb)).toBe("x");
        expect(phonemizer.getLastPhoneme(createTestNote("あ"), vb)).toBe("a");
        expect(phonemizer.getLastPhoneme(createTestNote("か"), vb)).toBe("a");
      });

      it("CVsに含まれない文字は「-」を返す", () => {
        expect(phonemizer.getLastPhoneme(createTestNote("さ"), vb)).toBe("-");
      });
    });
  });

  describe("getLastLength", () => {
    it("VCが挿入されない場合はnote.msLengthを返す", () => {
      const note = createTestNote("あ", 60, 120, 480);
      expect(phonemizer.getLastLength(note)).toBe(500);
    });
  });

  describe("getNextConsonant", () => {
    const vb = makeVb([]);

    it("presamp.iniがなくてもデフォルト値のpresampから子音を返す", () => {
      const result = phonemizer.getNextConsonant(createTestNote("か"), vb);
      expect(result).not.toBeNull();
      expect(result?.symbol).toBe("k");
      expect(result?.CVs).toContain("か");
      expect(result?.crossfade).toBe(true);
    });

    it("拗音のCV文字から対応する子音を返す", () => {
      expect(
        phonemizer.getNextConsonant(createTestNote("きゃ"), vb)?.symbol,
      ).toBe("ky");
      expect(
        phonemizer.getNextConsonant(createTestNote("さ"), vb)?.symbol,
      ).toBe("s");
    });

    it("presamp.iniがある場合はその子音設定を使う", () => {
      const custom = makeVb(
        [],
        presampWith((p) => {
          p.consonants = [
            { symbol: "q", CVs: ["か"], crossfade: false, useCVLength: true },
          ];
        }),
      );
      const result = phonemizer.getNextConsonant(createTestNote("か"), custom);
      expect(result?.symbol).toBe("q");
      expect(result?.useCVLength).toBe(true);
    });

    it("VCV入力の場合nullを返す", () => {
      expect(
        phonemizer.getNextConsonant(createTestNote("a か"), vb),
      ).toBeNull();
      expect(
        phonemizer.getNextConsonant(createTestNote("e か"), vb),
      ).toBeNull();
    });

    it("oto変換済みVCVの場合nullを返す", () => {
      const note = createTestNote("か");
      note.oto = { alias: "a か" } as any;
      expect(phonemizer.getNextConsonant(note, vb)).toBeNull();
    });

    it("resolvedOtoを指定した場合はnote.otoを参照しない", () => {
      const note = createTestNote("か");
      note.oto = { alias: "a か" } as any;
      expect(phonemizer.getNextConsonant(note, vb, null)?.symbol).toBe("k");
      expect(
        phonemizer.getNextConsonant(note, vb, { alias: "a か" } as any),
      ).toBeNull();
    });

    it("母音単独の場合nullを返す", () => {
      expect(phonemizer.getNextConsonant(createTestNote("あ"), vb)).toBeNull();
    });

    it("!付きのノートは子音を返さない", () => {
      expect(phonemizer.getNextConsonant(createTestNote("!か"), vb)).toBeNull();
    });

    it("noteがnullの場合nullを返す", () => {
      expect(phonemizer.getNextConsonant(null as any, vb)).toBeNull();
    });
  });

  describe("replacements(歌詞の置き換え)", () => {
    const vb = makeVb(
      [rec("か", 60, 10)],
      presampWith((p) => {
        p.replacements = { x: "か" };
      }),
    );

    it("歌詞全体が一致する場合、置き換え後の歌詞で解釈する", () => {
      const note = createTestNote("x");
      expect(phonemizer.getLastPhoneme(note, vb)).toBe("a");
      expect(phonemizer.getNextConsonant(note, vb)?.symbol).toBe("k");
      expect(getOto(vb, "-", note)?.alias).toBe("か");
    });

    it("一致しない歌詞は置き換えない", () => {
      expect(phonemizer.getLastPhoneme(createTestNote("xx"), vb)).toBe("-");
    });

    it("Objectのプロトタイプのプロパティ名は置き換えとして扱わない", () => {
      expect(phonemizer["normalizeLyric"]("constructor", new Presamp())).toBe(
        "constructor",
      );
    });
  });

  describe("getOtoRecord", () => {
    it("lyricが空文字列の場合nullを返す", () => {
      const vb = makeVb([]);
      expect(getOto(vb, "a", createTestNote(""), "")).toBeNull();
    });

    it("「!」マークがある場合変換せずに検索する", () => {
      const vb = makeVb([rec("あ", 80, 40)]);
      const result = getOto(vb, "a", createTestNote("!あ"));
      expect(vb.getOtoRecord).toHaveBeenCalledWith("あ", 60, "");
      expect(result?.alias).toBe("あ");
    });

    it("presamp.iniがない音源でも連続音を検索する", () => {
      const vb = makeVb([rec("か", 60, 10), rec("a か", 90, 45)]);
      expect(getOto(vb, "a", createTestNote("か"))?.alias).toBe("a か");
    });

    it("suffix付きの連続音を優先する", () => {
      const vb = makeVb([rec("a か_B", 91, 46), rec("a か", 90, 45)]);
      expect(getOto(vb, "a", createTestNote("か_B"))?.alias).toBe("a か_B");
    });

    it("連続音がない場合は母音結合エイリアスを返す", () => {
      const vb = makeVb([rec("か", 60, 10), rec("* か", 70, 20)]);
      expect(getOto(vb, "a", createTestNote("か"))?.alias).toBe("* か");
    });

    it("母音結合エイリアスもない場合は単独音を返す", () => {
      const vb = makeVb([rec("か", 60, 10)]);
      expect(getOto(vb, "a", createTestNote("か"))?.alias).toBe("か");
    });

    it("prevPhonemeが「-」の場合は母音結合を検索しない", () => {
      const vb = makeVb([rec("か", 60, 10)]);
      getOto(vb, "-", createTestNote("か"));
      const aliases = vi.mocked(vb.getOtoRecord).mock.calls.map((c) => c[0]);
      expect(aliases.filter((a) => a.startsWith("*"))).toEqual([]);
    });

    it("「?」(prefix.map無効)は検索するエイリアスに引き継ぐ", () => {
      const vb = makeVb([rec("a か", 90, 45)]);
      getOto(vb, "a", createTestNote("?か"));
      expect(vb.getOtoRecord).toHaveBeenCalledWith("?a か", 60, "");
    });

    it("いずれにも該当しない場合は入力値で検索する", () => {
      const vb = makeVb([rec("未定義", 60, 10)]);
      expect(getOto(vb, "a", createTestNote("未定義"))?.alias).toBe("未定義");
    });

    it("vcvPadの設定をエイリアスに反映する", () => {
      const vb = makeVb(
        [rec("a_か", 90, 45), rec("a か", 1, 1)],
        presampWith((p) => {
          p.alias.vcvPad = "_";
        }),
      );
      expect(getOto(vb, "a", createTestNote("か"))?.alias).toBe("a_か");
    });

    describe("R(語尾)", () => {
      const restNote = () => {
        const note = createTestNote("R");
        note.prev = createTestNote("あ");
        return note;
      };

      it("presamp.iniがない場合nullを返す(無音の休符)", () => {
        const vb = makeVb([rec("a R", 50, 10)]);
        expect(getOto(vb, "a", restNote())).toBeNull();
      });

      it("endingTypeがnoneかfinalの場合nullを返す", () => {
        for (const endingType of ["none", "final"] as const) {
          const vb = makeVb(
            [rec("a R", 50, 10)],
            presampWith((p) => {
              p.endingType = endingType;
            }),
          );
          expect(getOto(vb, "a", restNote())).toBeNull();
        }
      });

      it("prevPhonemeが「-」の場合nullを返す", () => {
        const vb = makeVb(
          [rec("a R", 50, 10)],
          presampWith((p) => {
            p.endingType = "rest";
          }),
        );
        expect(getOto(vb, "-", restNote())).toBeNull();
      });

      it("endingTypeがrestやautoの場合、endingRestのエイリアスを検索する", () => {
        for (const endingType of ["rest", "auto"] as const) {
          const vb = makeVb(
            [rec("a R", 50, 10)],
            presampWith((p) => {
              p.endingType = endingType;
            }),
          );
          expect(getOto(vb, "a", restNote())?.alias).toBe("a R");
        }
      });

      it("endingRestのテンプレート変数を置換する", () => {
        const vb = makeVb(
          [rec("あ-R:_", 50, 10)],
          presampWith((p) => {
            p.endingType = "rest";
            p.alias.endingRest = "%V%-R%VCPAD%%VCVPAD%";
            p.alias.vcPad = ":";
            p.alias.vcvPad = "_";
          }),
        );
        expect(getOto(vb, "a", restNote())?.alias).toBe("あ-R:_");
      });

      it("直前のノートのsuffix付きを優先する", () => {
        const vb = makeVb(
          [rec("a R_B", 51, 11), rec("a R", 50, 10)],
          presampWith((p) => {
            p.endingType = "rest";
          }),
        );
        const note = createTestNote("R");
        note.prev = createTestNote("あ_B");
        expect(getOto(vb, "a", note)?.alias).toBe("a R_B");
      });
    });

    describe("priority(VC優先)", () => {
      const records = () => [
        rec("あ", 80, 40),
        rec("か", 60, 10),
        rec("a か", 90, 45),
        rec("a k", 70, 30),
        rec("さ", 60, 10),
        rec("a さ", 90, 45),
        rec("a s", 70, 30),
      ];

      it("priorityに含まれる子音はVCが存在する場合VCVを生成しない", () => {
        const vb = makeVb(records());
        const [, ka] = setup(vb, createTestNote("あ"), createTestNote("か"));
        expect(ka.oto?.alias).toBe("か");
      });

      it("priorityに含まれる子音でも、VCが存在しない場合はVCVを使う", () => {
        const vb = makeVb(records().filter((r) => r.alias !== "a k"));
        const [, ka] = setup(vb, createTestNote("あ"), createTestNote("か"));
        expect(ka.oto?.alias).toBe("a か");
      });

      it("priorityに含まれない子音はVCが存在してもVCVを使う", () => {
        const vb = makeVb(records());
        const [, sa] = setup(vb, createTestNote("あ"), createTestNote("さ"));
        expect(sa.oto?.alias).toBe("a さ");
      });

      it("priorityは子音記号で指定される(CVそのものでは判定しない)", () => {
        const vb = makeVb(
          records(),
          presampWith((p) => {
            p.priority = ["か"];
          }),
        );
        const [, ka] = setup(vb, createTestNote("あ"), createTestNote("か"));
        expect(ka.oto?.alias).toBe("a か");
      });

      it("priorityが空の場合は常にVCVを使う", () => {
        const vb = makeVb(
          records(),
          presampWith((p) => {
            p.priority = [];
          }),
        );
        const [, ka] = setup(vb, createTestNote("あ"), createTestNote("か"));
        expect(ka.oto?.alias).toBe("a か");
      });
    });

    describe("CVVC優先判定", () => {
      const records = () => [
        rec("あ", 80, 40),
        rec("さ", 60, 10),
        rec("a さ", 90, 45),
        rec("a s", 70, 30),
      ];

      it("前ノートと属性が同じ場合はVCVを使う(voiceColorが共に未設定でも差異とみなさない)", () => {
        const vb = makeVb(records());
        const [, sa] = setup(vb, createTestNote("あ"), createTestNote("さ"));
        expect(sa.oto?.alias).toBe("a さ");
      });

      it("前ノートとvoiceColorが異なる場合、VCが存在すればCVを優先する", () => {
        const vb = makeVb(records());
        const next = createTestNote("さ");
        next.voiceColor = "color2";
        const [, sa] = setup(vb, createTestNote("あ"), next);
        expect(sa.oto?.alias).toBe("さ");
      });

      it("前ノートとsuffixが異なる場合、VCが存在すればCVを優先する", () => {
        const vb = makeVb(records());
        const [, sa] = setup(vb, createTestNote("あ_B"), createTestNote("さ"));
        expect(sa.oto?.alias).toBe("さ");
      });

      it("属性が異なってもVCが存在しない場合はVCVを使う", () => {
        const vb = makeVb(records().filter((r) => r.alias !== "a s"));
        const next = createTestNote("さ");
        next.voiceColor = "color2";
        const [, sa] = setup(vb, createTestNote("あ"), next);
        expect(sa.oto?.alias).toBe("a さ");
      });
    });
  });

  describe("findVCRecord", () => {
    it("suffix付きを優先し、suffix無しにフォールバックする", () => {
      const vb = makeVb([rec("a s_B", 71, 31), rec("a s", 70, 30)]);
      const src = createTestNote("あ_B");
      expect(phonemizer["findVCRecord"](vb, "a", "s", src)?.alias).toBe(
        "a s_B",
      );
      const vb2 = makeVb([rec("a s", 70, 30)]);
      expect(phonemizer["findVCRecord"](vb2, "a", "s", src)?.alias).toBe("a s");
    });

    it("単独音や母音結合にはフォールバックしない", () => {
      const vb = makeVb([
        rec("s", 70, 30),
        rec("* s", 70, 30),
        rec("さ", 1, 1),
      ]);
      expect(
        phonemizer["findVCRecord"](vb, "a", "s", createTestNote("あ")),
      ).toBeNull();
    });

    it("vcPadの設定をエイリアスに反映する", () => {
      const vb = makeVb(
        [rec("a_s", 70, 30)],
        presampWith((p) => {
          p.alias.vcPad = "_";
        }),
      );
      expect(
        phonemizer["findVCRecord"](vb, "a", "s", createTestNote("あ"))?.alias,
      ).toBe("a_s");
    });
  });

  describe("applyOto", () => {
    it("otoが見つかった場合、note情報を設定する", () => {
      const vb = makeVb([rec("あ", 50, 20)]);
      const note = createTestNote("あ");
      phonemizer.applyOto(note, vb);
      expect(note.oto?.alias).toBe("あ");
      expect(note.otoPreutter).toBe(50);
      expect(note.otoOverlap).toBe(20);
      expect(note.atAlias).toBe("あ");
      expect(note.atFilename).toBe("あ.wav");
    });

    it("otoが見つからない場合、デフォルト値を設定する", () => {
      const vb = makeVb([]);
      const note = createTestNote("あ");
      phonemizer.applyOto(note, vb);
      expect(note.oto).toBeUndefined();
      expect(note.otoPreutter).toBe(0);
      expect(note.otoOverlap).toBe(0);
      expect(note.atAlias).toBe("R");
      expect(note.atFilename).toBe("");
    });

    it("lyricがundefinedの場合エラーをthrowする", () => {
      const note = createTestNote("あ");
      (note as any)._lyric = undefined;
      expect(() => phonemizer.applyOto(note, makeVb([]))).toThrow(
        "lyric is not initial.",
      );
    });

    it("notenumがundefinedの場合エラーをthrowする", () => {
      const note = createTestNote("あ");
      (note as any)._notenum = undefined;
      expect(() => phonemizer.applyOto(note, makeVb([]))).toThrow(
        "notenum is not initial.",
      );
    });
  });

  describe("autoFitParam", () => {
    it("prevがundefinedの場合velocityRateのみで調整する", () => {
      const note = createTestNote("あ");
      note.otoPreutter = 100;
      note.otoOverlap = 50;
      note.velocity = 120;
      note.prev = undefined as unknown as Note;
      phonemizer.autoFitParam(note);
      expect(note.atPreutter).toBeCloseTo(87.05, 1);
      expect(note.atOverlap).toBeCloseTo(43.53, 1);
      expect(note.atStp).toBe(0);
    });

    it("prevMsLengthが十分な場合そのまま使用する", () => {
      const prev = createTestNote("あ");
      const note = createTestNote("か");
      note.prev = prev;
      note.otoPreutter = 200;
      note.otoOverlap = 100;
      note.velocity = 100;
      phonemizer.autoFitParam(note);
      expect(note.atPreutter).toBe(200);
      expect(note.atOverlap).toBe(100);
      expect(note.atStp).toBe(0);
    });

    it("prevMsLengthが不足する場合比例計算を行う", () => {
      const prev = createTestNote("か", 60, 120, 60);
      const note = createTestNote("き");
      note.prev = prev;
      note.otoPreutter = 200;
      note.otoOverlap = 100;
      note.velocity = 100;
      note.stp = 10;
      phonemizer.autoFitParam(note);
      // prevMsLength = 62.5 * 0.5 = 31.25
      expect(note.atPreutter).toBe(62.5);
      expect(note.atOverlap).toBe(31.25);
      expect(note.atStp).toBe(147.5);
    });

    it("prevがRの場合prevMsLengthを1倍で計算する", () => {
      const prev = createTestNote("R", 60, 120, 60);
      const note = createTestNote("か");
      note.prev = prev;
      note.otoPreutter = 200;
      note.otoOverlap = 100;
      note.velocity = 100;
      phonemizer.autoFitParam(note);
      // prevMsLength = 62.5、62.5 < 100 なので比例計算
      expect(note.atPreutter).toBe(125);
      expect(note.atOverlap).toBe(62.5);
    });

    it("atOverlapが20以上でも、autoFitParamはノートのエンベロープを書き換えない", () => {
      const prev = createTestNote("あ");
      const note = createTestNote("か");
      note.prev = prev;
      note.otoPreutter = 100;
      note.otoOverlap = 60;
      note.velocity = 100;
      phonemizer.autoFitParam(note);
      expect(note.atOverlap).toBe(60);
      expect(prev.envelope).toBeUndefined();
      expect(note.envelope).toBeUndefined();
    });
  });

  describe("getVCTargetLength", () => {
    const consonant = (useCVLength: boolean): PresampConsonantParams => ({
      symbol: "k",
      CVs: ["か"],
      crossfade: false,
      useCVLength,
    });
    const withNext = (nextOto: any, velocity?: number) => {
      const note = createTestNote("あ");
      note.next = createTestNote("か");
      note.next.oto = nextOto;
      if (velocity !== undefined) note.next.velocity = velocity;
      return note;
    };

    it("useCVLengthがfalseでblankが負の場合|blank| - preを返す", () => {
      const note = withNext({ pre: 50, overlap: 20 });
      const vc = { blank: -100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(false))).toBe(70);
    });

    it("useCVLengthがfalseでblankが正の場合、次のノートのpreを返す", () => {
      const note = withNext({ pre: 50, overlap: 20 });
      const vc = { blank: 100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(false))).toBe(50);
    });

    it("次のノートのoverlapが負の場合、preからoverlapを減ずる", () => {
      const note = withNext({ pre: 50, overlap: -20 });
      const vc = { blank: 100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(false))).toBe(70);
      expect(phonemizer.getVCTargetLength(note, vc, consonant(true))).toBe(70);
    });

    it("useCVLengthがtrueの場合、blankが負でも次のノートのpreを返す", () => {
      const note = withNext({ pre: 50, overlap: 20 });
      const vc = { blank: -100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(true))).toBe(50);
    });

    it("次のノートのotoが存在しない場合デフォルト値60を返す", () => {
      const note = withNext(undefined);
      const vc = { blank: 100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(false))).toBe(60);
      expect(phonemizer.getVCTargetLength(note, vc, consonant(true))).toBe(60);
    });

    it("nextOtoにnullを指定した場合はnote.next.otoを参照しない", () => {
      const note = withNext({ pre: 50, overlap: 20 });
      const vc = { blank: 100, pre: 30, overlap: 10 } as any;
      expect(
        phonemizer.getVCTargetLength(note, vc, consonant(false), null),
      ).toBe(60);
    });

    it("次のノートの子音速度による伸縮を反映する", () => {
      const note = withNext({ pre: 50, overlap: 20 }, 0); // velocityRate = 2
      const vc = { blank: 100, pre: 30, overlap: 10 } as any;
      expect(phonemizer.getVCTargetLength(note, vc, consonant(false))).toBe(
        100,
      );
    });
  });

  describe("vcAutoFitParam", () => {
    const vcOto = (pre: number, overlap: number) => ({ pre, overlap }) as any;

    it("prevMsLengthが十分な場合調整を行わず、overlapもそのまま返す", () => {
      const note = createTestNote("あ");
      const result = phonemizer.vcAutoFitParam(note, vcOto(50, 20), 100);
      // prevMsLength = (500 - 100) * 0.5 = 200
      expect(result.preutter).toBe(50);
      expect(result.overlap).toBe(20);
      expect(result.stp).toBe(0);
    });

    it("prevMsLengthが不足する場合比例計算を行う", () => {
      const note = createTestNote("あ");
      const result = phonemizer.vcAutoFitParam(note, vcOto(200, 100), 350);
      // prevMsLength = (500 - 350) * 0.5 = 75
      expect(result.preutter).toBe(150);
      expect(result.overlap).toBe(75);
      expect(result.stp).toBe(50);
    });

    it("休符の場合は係数1.0で比例計算する", () => {
      const note = createTestNote("R");
      const result = phonemizer.vcAutoFitParam(note, vcOto(200, 100), 450);
      expect(result.preutter).toBe(100);
      expect(result.overlap).toBe(50);
      expect(result.stp).toBe(100);
    });

    it("prevMsLengthを明示した場合はその値を使う", () => {
      const note = createTestNote("あ");
      const result = phonemizer.vcAutoFitParam(note, vcOto(200, 100), 450, 0);
      expect(result.preutter).toBe(0);
      expect(result.overlap).toBe(0);
      expect(result.stp).toBe(200);
    });

    it("preかoverlapがNaNの場合は0を返す", () => {
      const note = createTestNote("あ");
      const result = phonemizer.vcAutoFitParam(note, vcOto(NaN, 50), 200);
      expect(result.preutter).toBe(0);
      expect(result.overlap).toBe(0);
      expect(result.stp).toBe(0);
    });
  });

  describe("VCの挿入(planVC/getNotesCount/getRequestParam)", () => {
    /** あ → さ。"s"はデフォルトのpresampでpriorityに含まれず、crossfade=falseの子音(VCとクロスフェードする) */
    const baseRecords = () => [
      rec("あ", 80, 40, 100),
      rec("さ", 60, 10, 50),
      rec("a s", 70, 30, 60),
    ];

    it("presamp.iniがない音源でもVCを挿入し、Vは後方ノートの原音設定上の先行発声となる", () => {
      const vb = makeVb(baseRecords());
      const [a, sa] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      const plan = phonemizer.planVC(a, vb);
      expect(plan?.length).toBe(60);
      expect(plan?.preutter).toBe(70);
      expect(plan?.overlap).toBe(30);
      expect(plan?.stp).toBe(0);
      expect(phonemizer.getNotesCount(vb, a)).toBe(2);
      expect(phonemizer.getLastLength(a)).toBe(60);
      // VCとクロスフェードする子音では、後方ノートの先行発声とオーバーラップはVとなる
      expect(sa.atPreutter).toBe(60);
      expect(sa.atOverlap).toBe(60);
    });

    it("後方ノートの子音速度によってVが伸縮する", () => {
      const vb = makeVb(baseRecords());
      const next = createTestNote("さ");
      next.velocity = 0; // velocityRate = 2
      const [a] = setup(vb, createTestNote("あ"), next);
      expect(phonemizer.planVC(a, vb)?.length).toBe(120);
    });

    it("後方ノートの原音設定が見つからない場合はデフォルト値60を使う", () => {
      const vb = makeVb([rec("あ", 80, 40, 100), rec("a s", 70, 30, 60)]);
      const [a] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb)?.length).toBe(60);
    });

    it("VCのエイリアスがない場合は子音や単独音にフォールバックせず挿入しない", () => {
      const vb = makeVb([
        rec("あ", 80, 40, 100),
        rec("さ", 60, 10, 50),
        rec("s", 70, 30, 60),
        rec("* s", 70, 30, 60),
      ]);
      const [a] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb)).toBeNull();
      expect(phonemizer.getNotesCount(vb, a)).toBe(1);
    });

    it("suffix付きVCを優先し、ない場合はsuffix無しVCを使う", () => {
      const withSuffix = makeVb([
        ...baseRecords(),
        rec("あ_B", 80, 40, 100),
        rec("a s_B", 71, 31, 60),
      ]);
      const [a1] = setup(
        withSuffix,
        createTestNote("あ_B"),
        createTestNote("さ"),
      );
      expect(phonemizer.planVC(a1, withSuffix)?.record.alias).toBe("a s_B");

      const withoutSuffix = makeVb([
        ...baseRecords(),
        rec("あ_B", 80, 40, 100),
      ]);
      const [a2] = setup(
        withoutSuffix,
        createTestNote("あ_B"),
        createTestNote("さ"),
      );
      expect(phonemizer.planVC(a2, withoutSuffix)?.record.alias).toBe("a s");
    });

    it("vcPadの設定でVCを検索する", () => {
      const vb = makeVb(
        [rec("あ", 80, 40, 100), rec("さ", 60, 10, 50), rec("a_s", 70, 30, 60)],
        presampWith((p) => {
          p.alias.vcPad = "_";
        }),
      );
      const [a] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb)?.record.alias).toBe("a_s");
    });

    it("後方ノートが!付きの場合はVCを挿入しない", () => {
      const vb = makeVb(baseRecords());
      const [a] = setup(vb, createTestNote("あ"), createTestNote("!さ"));
      expect(phonemizer.planVC(a, vb)).toBeNull();
    });

    it("後方ノートが連続音として解決される場合はVCを挿入しない", () => {
      const vb = makeVb([...baseRecords(), rec("a さ", 90, 45, 100)]);
      const [a] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb)).toBeNull();
    });

    it("休符にも`- C`のVCがなければ挿入しない", () => {
      const vb = makeVb(baseRecords());
      const [r] = setup(vb, createTestNote("R"), createTestNote("さ"));
      expect(phonemizer.planVC(r, vb)).toBeNull();
      expect(phonemizer.getNotesCount(vb, r)).toBe(1);
    });

    it("保護範囲にかからないようにVCの先行発声とオーバーラップをautofitする", () => {
      // ノート長L = 125ms、V = 60。固定範囲の終端(ノート時間) = F - atPreutter = F - 80
      const makeVb2 = (fixed: number) =>
        makeVb([
          rec("あ", 80, 40, fixed),
          rec("さ", 60, 10, 50),
          rec("a s", 70, 30, 60),
        ]);
      const shortNote = () => createTestNote("あ", 60, 120, 120);

      // 保護範囲=20、余白=45 >= 40 で比例縮小はしないが、VCの頭が-5となるため5ずつ縮めてstpで補う
      const roomy = makeVb2(100);
      const [a] = setup(roomy, shortNote(), createTestNote("さ"));
      const roomyPlan = phonemizer.planVC(a, roomy);
      expect(roomyPlan?.preutter).toBeCloseTo(65);
      expect(roomyPlan?.overlap).toBeCloseTo(25);
      expect(roomyPlan?.stp).toBeCloseTo(5);

      // 保護範囲は31.25で頭打ちとなり、余白=33.75 < 40 なので比例縮小しstpで補う
      const ratio = 33.75 / 40;
      for (const fixed of [451, 500, 1000]) {
        const tight = makeVb2(fixed);
        const [b] = setup(tight, shortNote(), createTestNote("さ"));
        const tightPlan = phonemizer.planVC(b, tight);
        expect(tightPlan?.preutter).toBeCloseTo(70 * ratio);
        expect(tightPlan?.overlap).toBeCloseTo(30 * ratio);
        expect(tightPlan?.stp).toBeCloseTo(70 - 70 * ratio);
        expect(phonemizer.getNotesCount(tight, b)).toBe(2);
      }
    });

    it("VCの頭がノート時間0より前に出る場合は、オーバーラップの終端を保って先行発声とオーバーラップを同量縮める", () => {
      const vb = makeVb([
        rec("あ", 80, 40, 500),
        rec("さ", 60, 10, 50),
        rec("a s", 100, 60, 60),
      ]);
      const [a] = setup(
        vb,
        createTestNote("あ", 60, 120, 120),
        createTestNote("さ"),
      );
      const plan = phonemizer.planVC(a, vb);
      expect(plan?.preutter).toBeCloseTo(65);
      expect(plan?.overlap).toBeCloseTo(31.25);
      expect(plan?.stp).toBeCloseTo(35);
      expect(125 - 60 - plan!.preutter).toBeGreaterThanOrEqual(-1e-9);
    });

    it("余白が最低クロスフェード長(20ms)未満の場合は挿入しない", () => {
      const makeVb2 = (vcPre: number) =>
        makeVb([
          rec("あ", 80, 40, 500),
          rec("さ", vcPre, 10, 50),
          rec("a s", 70, 30, 60),
        ]);
      const longNote = () => createTestNote("あ", 60, 120, 240);

      const limit = makeVb2(167.5);
      const [a] = setup(limit, longNote(), createTestNote("さ"));
      expect(phonemizer.planVC(a, limit)).not.toBeNull();
      const over = makeVb2(167.51);
      const [b] = setup(over, longNote(), createTestNote("さ"));
      expect(phonemizer.planVC(b, over)).toBeNull();
      expect(phonemizer.getNotesCount(over, b)).toBe(1);
    });

    it("ノート長がVに最低クロスフェード長さ3つ分(60ms)を加えた長さ未満の場合はVCを挿入しない", () => {
      const vb = makeVb(baseRecords());
      const [a] = setup(
        vb,
        createTestNote("あ", 60, 120, 115),
        createTestNote("さ"),
      );
      expect(phonemizer.planVC(a, vb)).toBeNull();
      const [b] = setup(
        vb,
        createTestNote("あ", 60, 120, 116),
        createTestNote("さ"),
      );
      expect(phonemizer.planVC(b, vb)).not.toBeNull();
    });

    describe("priority", () => {
      /** "k"はデフォルトのpriorityに含まれる。Vが100msでノート長125msには収まらない */
      const priorityRecords = () => [
        rec("あ", 80, 40, 100),
        rec("か", 100, 10, 50),
        rec("a k", 70, 30, 60),
      ];

      it("priorityに含まれる子音は、ノート長が不足していてもVを縮めて挿入する", () => {
        const vb = makeVb(priorityRecords());
        const [a] = setup(
          vb,
          createTestNote("あ", 60, 120, 120),
          createTestNote("か"),
        );
        const plan = phonemizer.planVC(a, vb);
        // V = min(100, 125 - 60) = 65
        expect(plan?.length).toBe(65);
        // VCの頭がノート時間0より前に出ない
        expect(125 - plan!.length - plan!.preutter).toBeGreaterThanOrEqual(
          -1e-9,
        );
        expect(phonemizer.getNotesCount(vb, a)).toBe(2);
      });

      it("priorityに含まれない場合は同じ条件で挿入しない", () => {
        const vb = makeVb(
          priorityRecords(),
          presampWith((p) => {
            p.priority = [];
          }),
        );
        const [a] = setup(
          vb,
          createTestNote("あ", 60, 120, 120),
          createTestNote("か"),
        );
        expect(phonemizer.planVC(a, vb)).toBeNull();
      });

      it("priorityでも、Vを縮める余地がないほど短いノートには挿入しない", () => {
        const vb = makeVb(priorityRecords());
        const [a] = setup(
          vb,
          createTestNote("あ", 60, 120, 30),
          createTestNote("か"),
        );
        expect(phonemizer.planVC(a, vb)).toBeNull();
      });
    });

    it("getRequestParamの件数がgetNotesCountと一致し、エンベロープを永続化しない", () => {
      const vb = makeVb(baseRecords());
      const [a, sa] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      const defaultEnvelopeBefore = JSON.stringify(defaultNote.envelope);

      const params = phonemizer.getRequestParam(vb, a, "", defaultNote);

      expect(params.length).toBe(phonemizer.getNotesCount(vb, a));
      expect(params.length).toBe(2);
      // CVの出力長 = atPreutter + ノート長 - V - VCの先行発声 + VCのオーバーラップ = 80 + 500 - 60 - 70 + 30
      expect(params[0].append.length).toBe(480);
      expect(params[0].resamp?.targetMs).toBe(550);
      // CV→VCのクロスフェードはVCのオーバーラップ
      expect(params[0].append.envelope.point[2]).toBe(30);
      expect(params[0].append.envelope.point[3]).toBe(0);
      // VCの出力長 = V + VCの先行発声 - 後方ノートの先行発声 + 後方ノートのオーバーラップ = 60 + 70 - 60 + 60
      expect(params[1].append.length).toBe(130);
      expect(params[1].append.overlap).toBe(30);
      expect(params[1].resamp?.velocity).toBe(100);
      expect(params[1].resamp?.inputWav).toBe("a_s.wav");
      expect(params[1].resamp?.targetMs).toBe(200);
      // クロスフェードする子音のVC末尾のフェードアウトはV
      expect(params[1].append.envelope.point).toEqual([0, 30, 60, 0]);
      // ノートとデフォルト値のエンベロープは変更されない
      expect(a.envelope).toBeUndefined();
      expect(sa.envelope).toBeUndefined();
      expect(JSON.stringify(defaultNote.envelope)).toBe(defaultEnvelopeBefore);
    });

    it("クロスフェードする子音では後方ノートの先行発声とオーバーラップがVとなる", () => {
      // "s"はcrossfade=false(VCとクロスフェードする)
      const vb = makeVb([
        rec("あ", 80, 40, 100),
        rec("さ", 90, 20, 50),
        rec("a s", 70, 30, 60),
      ]);
      const [a, sa] = setup(vb, createTestNote("あ"), createTestNote("さ"));
      expect(phonemizer.planVC(a, vb)?.length).toBe(90);
      expect(sa.atPreutter).toBe(90);
      expect(sa.atOverlap).toBe(90);
      expect(sa.atStp).toBe(0);

      const params = phonemizer.getRequestParam(vb, a, "", defaultNote);
      // VCの出力長 = V + VCの先行発声 = 90 + 70
      expect(params[1].append.length).toBe(160);
      expect(params[1].append.envelope.point).toEqual([0, 30, 90, 0]);
      // 後方ノートのフェードインもV
      const nextParams = phonemizer.getRequestParam(vb, sa, "", defaultNote);
      expect(nextParams[0].append.envelope.point[0]).toBe(0);
      expect(nextParams[0].append.envelope.point[1]).toBe(90);
      expect(sa.envelope).toBeUndefined();
    });

    it("クロスフェードしない子音ではVCの末尾のフェードアウトを10msとし、後方ノートはVとならない", () => {
      // "k"はcrossfade=true(VCとクロスフェードしない)。priorityを空にしてVCVを使わない通常経路で確認する
      const vb = makeVb(
        [rec("あ", 80, 40, 100), rec("か", 90, 20, 50), rec("a k", 70, 30, 60)],
        presampWith((p) => {
          p.priority = [];
        }),
      );
      const [a, ka] = setup(vb, createTestNote("あ"), createTestNote("か"));
      expect(phonemizer.planVC(a, vb)?.length).toBe(90);
      expect(ka.atOverlap).not.toBe(90);

      const params = phonemizer.getRequestParam(vb, a, "", defaultNote);
      expect(params[1].append.envelope.point).toEqual([0, 30, 10, 0]);
    });

    it("VCを伴わないCV→CVはオーバーラップが20ms以上ならレンダリング時にクロスフェードする", () => {
      const vb = makeVb([rec("あ", 80, 40, 100), rec("い", 60, 25, 50)]);
      const [a, i] = setup(vb, createTestNote("あ"), createTestNote("い"));
      const first = phonemizer.getRequestParam(vb, a, "", defaultNote);
      const second = phonemizer.getRequestParam(vb, i, "", defaultNote);
      expect(first.length).toBe(1);
      expect(first[0].append.envelope.point[2]).toBe(25);
      expect(second[0].append.envelope.point[1]).toBe(25);
      expect(a.envelope).toBeUndefined();
      expect(i.envelope).toBeUndefined();
    });

    describe("休符(- C)", () => {
      const restRecords = () => [rec("か", 60, 10, 50), rec("- k", 70, 30, 60)];

      it("休符が十分長い場合は無音部とVCに分割し、後置ノートの値でVCを検索する", () => {
        const vb = makeVb(restRecords());
        const [r] = setup(
          vb,
          createTestNote("R", 40),
          createTestNote("か", 64),
        );
        const plan = phonemizer.planVC(r, vb);
        expect(plan?.mode).toBe("split");
        // gap = 500 - 60 = 440, 無音部 = 440 - (70 - 30)
        expect(plan?.silentLength).toBe(400);
        expect(phonemizer.getNotesCount(vb, r)).toBe(2);
        expect(phonemizer.getLastLength(r)).toBe(60);

        const params = phonemizer.getRequestParam(vb, r, "", defaultNote);
        expect(params.length).toBe(2);
        expect(params[0].resamp).toBeUndefined();
        expect(params[0].append.length).toBe(400);
        expect(params[1].resamp?.inputWav).toBe("-_k.wav");
        expect(params[1].resamp?.targetTone).toBe(noteNumToTone(64));
      });

      it("休符がVより短い場合は休符全体をVCに置き換え、Vを休符の長さに縮める", () => {
        const vb = makeVb(restRecords());
        const [r] = setup(
          vb,
          createTestNote("R", 60, 120, 24), // 25ms
          createTestNote("か"),
        );
        const plan = phonemizer.planVC(r, vb);
        expect(plan?.mode).toBe("replace");
        expect(plan?.length).toBe(25);
        expect(plan?.gap).toBe(0);
        // 前のノートが無い場合、前側に使える長さは0
        expect(plan?.preutter).toBe(0);
        expect(plan?.stp).toBe(70);
        expect(phonemizer.getNotesCount(vb, r)).toBe(1);
        const params = phonemizer.getRequestParam(vb, r, "", defaultNote);
        expect(params.length).toBe(1);
        expect(params[0].resamp).toBeDefined();
      });

      it("休符を置き換えるVCは前のノートの長さ(係数0.5)を勘案し、前のノートの長さもそれに合わせて変わる", () => {
        const vb = makeVb([
          rec("あ", 80, 40, 100),
          ...restRecords(),
          rec("a k", 70, 30, 60),
        ]);
        const [a, r] = setup(
          vb,
          createTestNote("あ"),
          createTestNote("R", 60, 120, 24), // 25ms
          createTestNote("か"),
        );
        const plan = phonemizer.planVC(r, vb);
        expect(plan?.mode).toBe("replace");
        // 前側に使える長さ = 0 + 500 * 0.5 = 250 で、十分なので圧縮されない
        expect(plan?.preutter).toBe(70);
        expect(plan?.overlap).toBe(30);
        expect(plan?.stp).toBe(0);
        // 前のノートの出力長 = atPreutter + ノート長 - (VCの先行発声 - gap) + VCのオーバーラップ
        const params = phonemizer.getRequestParam(vb, a, "", defaultNote);
        expect(params.length).toBe(1);
        expect(params[0].append.length).toBe(80 + 500 - 70 + 30);
        expect(params[0].append.envelope.point[2]).toBe(30);
      });

      it("`- C`のVCにはconsonantFlagsを付加し、後置ノートのフラグを使う", () => {
        const vb = makeVb(restRecords());
        const next = createTestNote("か");
        const [r] = setup(vb, createTestNote("R"), next);
        // presamp.iniがない音源でもデフォルトのP0が付く
        expect(
          phonemizer.getRequestParam(vb, r, "g5", defaultNote)[1].resamp?.flags,
        ).toBe("g5P0");
        next.flags = "B5";
        expect(
          phonemizer.getRequestParam(vb, r, "g5", defaultNote)[1].resamp?.flags,
        ).toBe("B5P0");
      });

      it("consonantFlagsはpresamp.iniの値を使い、空文字列なら何も付加しない", () => {
        const custom = makeVb(
          restRecords(),
          presampWith((p) => {
            p.consonantFlags = "Z1";
          }),
        );
        const [r1] = setup(custom, createTestNote("R"), createTestNote("か"));
        expect(
          phonemizer.getRequestParam(custom, r1, "g5", defaultNote)[1].resamp
            ?.flags,
        ).toBe("g5Z1");

        const empty = makeVb(
          restRecords(),
          presampWith((p) => {
            p.consonantFlags = "";
          }),
        );
        const [r2] = setup(empty, createTestNote("R"), createTestNote("か"));
        expect(
          phonemizer.getRequestParam(empty, r2, "g5", defaultNote)[1].resamp
            ?.flags,
        ).toBe("g5");
      });

      it("通常ノートのVCにはconsonantFlagsを付加しない", () => {
        const vb = makeVb([
          rec("あ", 80, 40, 100),
          rec("か", 60, 10, 50),
          rec("a k", 70, 30, 60),
        ]);
        const [a] = setup(vb, createTestNote("あ"), createTestNote("か"));
        const params = phonemizer.getRequestParam(vb, a, "g5", defaultNote);
        expect(params.length).toBe(2);
        expect(params[1].resamp?.flags).toBe("g5");
      });

      describe("語尾に変換された休符", () => {
        const endingVb = () =>
          makeVb(
            [rec("あ", 80, 40, 100), rec("a R", 50, 10, 100), ...restRecords()],
            presampWith((p) => {
              p.endingType = "rest";
            }),
          );

        it("語尾を残したまま通常のCVと同じ保護範囲でVCを挿入する", () => {
          const vb = endingVb();
          const [, r] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("か"),
          );
          expect(r.oto?.alias).toBe("a R");
          const plan = phonemizer.planVC(r, vb);
          expect(plan?.mode).toBe("insert");
          expect(plan?.record.alias).toBe("- k");
          expect(plan?.length).toBe(60);
          expect(plan?.preutter).toBe(70);
          expect(plan?.overlap).toBe(30);
          expect(phonemizer.getNotesCount(vb, r)).toBe(2);

          const params = phonemizer.getRequestParam(vb, r, "g5", defaultNote);
          expect(params.length).toBe(2);
          expect(params[0].resamp?.inputWav).toBe("a_R.wav");
          expect(params[0].resamp?.flags).toBe("g5");
          expect(params[1].resamp?.inputWav).toBe("-_k.wav");
          expect(params[1].resamp?.flags).toBe("g5P0");
        });

        it("保護範囲を確保できない場合は挿入せず、休符のsplit/replaceにもしない", () => {
          const vb = endingVb();
          const [, r] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R", 60, 120, 100), // 約104ms < 60 + 60
            createTestNote("か"),
          );
          expect(phonemizer.planVC(r, vb)).toBeNull();
          expect(phonemizer.getNotesCount(vb, r)).toBe(1);
          const params = phonemizer.getRequestParam(vb, r, "", defaultNote);
          expect(params.length).toBe(1);
          expect(params[0].resamp?.inputWav).toBe("a_R.wav");
        });

        it("語尾とVCはクロスフェードせず、語尾のフェードアウトは変更しない", () => {
          const vb = endingVb();
          const [, r] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("か"),
          );
          const params = phonemizer.getRequestParam(vb, r, "", defaultNote);
          // デフォルトのエンベロープのまま(VCのオーバーラップ30msに合わせない)
          expect(params[0].append.envelope.point[2]).toBe(
            defaultNote.envelope.point[2],
          );
          expect(params[0].append.envelope.point[2]).not.toBe(30);
          // VC自身のフェードインはVCのオーバーラップ
          expect(params[1].append.envelope.point.slice(0, 2)).toEqual([0, 30]);
          expect(r.envelope).toBeUndefined();
        });

        it("後続のCVはクロスフェードする子音ならVCとクロスフェードする", () => {
          // "s"はcrossfade=false(VCとクロスフェードする)
          const vb = makeVb(
            [
              rec("あ", 80, 40, 100),
              rec("a R", 50, 10, 100),
              rec("さ", 60, 10, 50),
              rec("- s", 70, 30, 60),
            ],
            presampWith((p) => {
              p.endingType = "rest";
            }),
          );
          const [, , sa] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("さ"),
          );
          const params = phonemizer.getRequestParam(vb, sa, "", defaultNote);
          expect(sa.atPreutter).toBe(60);
          expect(params[0].append.envelope.point[1]).toBe(60);
        });

        it("VCの検索や保護範囲の判定は語尾のotoを使い、VCがなければ挿入しない", () => {
          const vb = makeVb(
            [
              rec("あ", 80, 40, 100),
              rec("a R", 50, 10, 100),
              rec("か", 60, 10, 50),
            ],
            presampWith((p) => {
              p.endingType = "rest";
            }),
          );
          const [, r] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("か"),
          );
          expect(phonemizer.planVC(r, vb)).toBeNull();
        });

        it("語尾の先行発声による出力の延びは前のノートを縮めて吸収し、全ノートの合計長を変えない", () => {
          const vb = endingVb();
          const [a, r] = setup(vb, createTestNote("あ"), createTestNote("R"));
          const first = phonemizer.getRequestParam(vb, a, "", defaultNote);
          const second = phonemizer.getRequestParam(vb, r, "", defaultNote);
          // 前のノートの出力長 = atPreutter + ノート長 - 語尾の先行発声 + 語尾のオーバーラップ
          expect(first[0].append.length).toBe(80 + 500 - 50 + 10);
          expect(first[0].resamp?.targetMs).toBe(600);
          // 語尾の出力長 = 語尾の先行発声 + ノート長
          expect(second[0].append.length).toBe(50 + 500);
          // オーバーラップ分は重なるため、全体の長さ = 全ノート長 + 先頭の先行発声
          const total =
            first[0].append.length +
            second[0].append.length -
            second[0].append.overlap;
          expect(total).toBe(500 + 500 + 80);
        });

        it("語尾の後ろにCVが続く場合も全ノートの合計長を変えない", () => {
          const vb = endingVb();
          const [a, r, ka] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("か"),
          );
          // 語尾の後ろは`- k`のVCが挿入される(語尾 + VC + CV)
          const parts = [a, r, ka].flatMap((n) =>
            phonemizer.getRequestParam(vb, n, "", defaultNote),
          );
          const total = parts.reduce(
            (sum, p, i) =>
              sum + p.append.length - (i === 0 ? 0 : p.append.overlap),
            0,
          );
          // 全体の長さ = 全ノート長 + 先頭の先行発声
          expect(total).toBeCloseTo(500 * 3 + 80, 5);
        });

        it("語尾は前のノートとだけクロスフェードし、次のノートとはクロスフェードしない", () => {
          const vb = makeVb(
            [
              rec("あ", 80, 40, 100),
              rec("a R", 50, 30, 100),
              rec("い", 60, 25, 50),
            ],
            presampWith((p) => {
              p.endingType = "rest";
            }),
          );
          const [a, r, i] = setup(
            vb,
            createTestNote("あ"),
            createTestNote("R"),
            createTestNote("い"),
          );
          expect(r.atOverlap).toBe(30);
          expect(i.atOverlap).toBe(25);
          const prevParams = phonemizer.getRequestParam(vb, a, "", defaultNote);
          const endingParams = phonemizer.getRequestParam(
            vb,
            r,
            "",
            defaultNote,
          );
          // 前のノートのフェードアウトは語尾のオーバーラップ
          expect(prevParams[0].append.envelope.point[2]).toBe(30);
          // 語尾のフェードインは語尾のオーバーラップ
          expect(endingParams[0].append.envelope.point[1]).toBe(30);
          // 語尾のフェードアウトは次のノートのオーバーラップを使わず、デフォルト値のまま
          expect(endingParams[0].append.envelope.point[2]).toBe(
            defaultNote.envelope.point[2],
          );
          expect(endingParams[0].append.envelope.point[2]).not.toBe(25);
        });

        it("語尾に変換された休符は前方ノートのnotenumを引き継ぐ", () => {
          const vb = endingVb();
          const [, r] = setup(
            vb,
            createTestNote("あ", 72),
            createTestNote("R", 60),
          );
          expect(r.oto?.alias).toBe("a R");
          expect(vb.getOtoRecord).toHaveBeenCalledWith("a R", 72, "");
          const params = phonemizer.getRequestParam(vb, r, "", defaultNote);
          expect(params[0].resamp?.targetTone).toBe(noteNumToTone(72));
          // 計算の間だけ差し替えたnotenumは元に戻る
          expect(r.notenum).toBe(60);

          // 前方ノートと同じnotenumの休符とピッチ列が一致する(音高の段差がない)
          const vb2 = endingVb();
          const [, same] = setup(
            vb2,
            createTestNote("あ", 72),
            createTestNote("R", 72),
          );
          const sameParams = phonemizer.getRequestParam(
            vb2,
            same,
            "",
            defaultNote,
          );
          expect(params[0].resamp?.pitches).toBe(sameParams[0].resamp?.pitches);
        });
      });
    });
  });
});
