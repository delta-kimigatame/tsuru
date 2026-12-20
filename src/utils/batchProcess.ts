import { LOG } from "../lib/Logging";
import { Note } from "../lib/Note";
import { BaseVoiceBank } from "../lib/VoiceBanks/BaseVoiceBank";

/**
 * 対象のノートを処理結果で置き換えたノート列を返す。
 * 処理結果の数が対象と同じ場合は先頭から1対1で置き換える。
 * 異なる場合(分割や削除)は、結果のノートのindexが指す対象のノートの置き換えとして扱う。
 * indexが対象外のものは、直前の結果と同じ対象の置き換えに含める。
 *
 * @param notes 現在のノート配列
 * @param selectedIndex 対象のノートのindex(範囲内のもののみ)。空配列の場合は全ノートが対象
 * @param resultNotes 処理結果
 */
export function replaceTargetNotes(
  notes: Note[],
  selectedIndex: number[],
  resultNotes: Note[],
): Note[] {
  if (selectedIndex.length === 0) return resultNotes;
  if (resultNotes.length === selectedIndex.length) {
    const updatedNotes = [...notes];
    selectedIndex.forEach((idx, i) => {
      updatedNotes[idx] = resultNotes[i];
    });
    return updatedNotes;
  }
  const groups = new Map<number, Note[]>();
  selectedIndex.forEach((idx) => groups.set(idx, []));
  let current = selectedIndex[0];
  resultNotes.forEach((n) => {
    if (groups.has(n.index)) current = n.index;
    groups.get(current).push(n);
  });
  return notes.flatMap((n, i) => (groups.has(i) ? groups.get(i) : [n]));
}

/**
 * バッチプロセスを実行し、結果のノートを更新する共通処理。
 * 結果はsetNoteを通して反映される
 *
 * @param filteredSelectNotesIndex 選択されているノートのインデックス。空配列の場合は全ノート対象。
 * @param notes 現在のノート配列
 * @param setNotes ノートを更新するための関数。(note) を受け取る。
 * @param vb vb(音源)情報。存在しない場合は適用せず警告ログを出す。
 * @param processFn バッチプロセス実行関数。targetNotes と任意の options を受け取り結果のノート配列を返す。
 * @param options オプション（バッチプロセスによって必要な場合のみ使用）
 */
export function executeBatchProcess<TOptions>(
  selectNotesIndex: number[],
  notes: Note[],
  setNotes: (note: Array<Note>) => void,
  vb: BaseVoiceBank | null,
  processFn: (targetNotes: Note[], options?: TOptions) => Note[],
  options: TOptions,
) {
  // 対象ノートの抽出：選択があればそのノート、なければ全ノート
  const filteredSelectNotesIndex = selectNotesIndex.filter(
    (idx) => idx >= 0 && idx < notes.length,
  );
  const targetNotes =
    filteredSelectNotesIndex.length > 0
      ? filteredSelectNotesIndex.map((idx) => notes[idx])
      : notes;
  LOG.info(
    `selectedIndex:${filteredSelectNotesIndex}、selectedNotes:${filteredSelectNotesIndex.length}、target:${targetNotes.length}`,
    "executeBatchProcess",
  );
  LOG.info("バッチ処理の実行", "executeBatchProcess");
  const resultNotes = processFn(targetNotes, options);
  LOG.info("バッチ処理の実行完了", "executeBatchProcess");
  if (vb !== null) {
    LOG.info("バッチ処理実行結果にoto.iniの適用", "executeBatchProcess");
    resultNotes.forEach((n) => n.applyOto(vb));
  } else {
    LOG.warn(
      `vbがロードされていません。テスト以外では必ず事前にロードされるはずなので何かがおかしい`,
      "executeBatchProcess",
    );
  }
  if (filteredSelectNotesIndex.length > 0) {
    LOG.info("選択されたノートの更新", "executeBatchProcess");
    setNotes(replaceTargetNotes(notes, filteredSelectNotesIndex, resultNotes));
  } else {
    LOG.info("全てのノートの更新", "executeBatchProcess");
    setNotes(resultNotes);
  }
}
