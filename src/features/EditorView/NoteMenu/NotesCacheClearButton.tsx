import CleaningServicesIcon from "@mui/icons-material/CleaningServices";
import { IconButton } from "@mui/material";
import React from "react";
import { LOG } from "../../../lib/Logging";
import { resampCache } from "../../../lib/ResampCache";
import { useMusicProjectStore } from "../../../store/musicProjectStore";
import { NoteEditButtonProps } from "./NoteMenu";

export const NotesCacheClearButton: React.FC<NoteEditButtonProps> = (props) => {
  const { vb, notes } = useMusicProjectStore();
  const handleClick = () => {
    LOG.info("選択ノートのキャッシュをクリア", "NotesCacheClearButton");
    /** キャッシュはノート番号ではなくキャッシュ番号で管理されているため、選択ノートのキャッシュ番号に変換する */
    const cacheIndices = props.selectedNotesIndex.flatMap(
      (i) => notes[i]?.getCacheIndex(vb) ?? [],
    );
    resampCache.clearByIndices(cacheIndices);
    props.handleMenuClose();
  };

  return (
    <IconButton onClick={handleClick} data-testid="NotesCacheClearButton">
      <CleaningServicesIcon />
    </IconButton>
  );
};
