export const renderingConfig = {
  frameRate: 44100,
  frqFrameRate: 44100,
  depth: 16,
  worldPeriod: 5 / 1000,
  /** wフラグ(グロウル)の基準となるピッチ点の間隔(ms)。bpm120での5tick(約5.208ms)に相当する */
  growlReferenceIntervalMs: (60 / 120 / 480) * 5 * 1000,
  /**
   * wフラグ(グロウル)のsin波の、基準間隔(bpm120の5tick)1点あたりの位相増分(rad)。
   * 元の式のbpm120での値((3/2) * 約5.208ms ≒ 7.8125)を、sin波として等価な[0, 2π)へ折り返したもの。
   * 基準間隔の格子上でこの位相のsinを標本化することで、bpmに依存しないグロウル波形を得る。
   */
  growlPhasePerPoint:
    ((((3 / 2) * ((60 / 120 / 480) * 5 * 1000)) % (2 * Math.PI)) +
      2 * Math.PI) %
    (2 * Math.PI),
};
