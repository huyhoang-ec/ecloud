import type { ReactNode } from 'react'

const line = (path: ReactNode) => () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    {path}
  </svg>
)

export const SearchIcon = line(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>)
export const BackIcon = line(<path d="m14.5 5-7 7 7 7" />)
export const NextIcon = line(<path d="m9.5 5 7 7-7 7" />)
export const UploadIcon = line(<path d="M12 15.5V4m0 0L7.5 8.5M12 4l4.5 4.5M4.5 14.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5" />)
export const DownloadIcon = line(<path d="M12 4v11.5m0 0L7.5 11m4.5 4.5 4.5-4.5M4.5 14.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5" />)
export const PauseIcon = line(<path d="M9 5.5v13M15 5.5v13" />)
export const PlayIcon = line(<path d="M8 5.500v13l10.500-6.500z" />)
export const FoldIcon = line(<path d="m5 9.500 7 7 7-7" />)
export const NewFolderIcon = line(<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 11v5M9.500 13.500h5" />)
export const TrashIcon = line(<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12a1.500 1.500 0 0 0 1.500 1.500h6.400a1.500 1.500 0 0 0 1.500-1.500l.8-12M10 11v5.500M14 11v5.500" />)
export const RenameIcon = line(<path d="M4.500 19.500l1-4L16 5l3 3L8.500 18.500zM14 7l3 3" />)
export const MoveIcon = line(<path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM9 13.500h6m0 0-2.200-2.200M15 13.500l-2.200 2.200" />)
export const GridIcon = line(<path d="M4.500 4.500h6v6h-6zM13.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6z" />)
export const ListIcon = line(<path d="M8.500 6.500h11M8.500 12h11M8.500 17.500h11M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01" />)
export const DriveIcon = line(<path d="M4.500 13.500 7 5.500h10l2.500 8M4.500 13.500v4a1.500 1.500 0 0 0 1.500 1.500h12a1.500 1.500 0 0 0 1.500-1.500v-4zM16 16.250h.01" />)
export const SelectAllIcon = line(<path d="M6.500 4.500h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM8.500 12l2.500 2.500 4.500-5" />)
export const FilterIcon = line(<path d="M4.500 6.500h15M7.500 12h9M10.500 17.500h3" />)
export const FolderUpIcon = line(<path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 16.500v-5.500m0 0-2.300 2.300M12 11l2.300 2.300" />)
export const InfoIcon = line(<><circle cx="12" cy="12" r="8" /><path d="M12 11.500v4.500M12 8.250h.01" /></>)
export const MoreIcon = line(<path strokeWidth="2.600" d="M6 12h.01M12 12h.01M18 12h.01" />)
export const ClockIcon = line(<><circle cx="12" cy="12" r="8" /><path d="M12 7.500V12l3 2" /></>)
export const StorageIcon = line(<path d="M12 4a8 8 0 1 0 8 8h-8zM15.500 4.800A8 8 0 0 1 19.200 8.500h-3.700z" />)
export const CloseIcon = line(<path d="m6 6 12 12M18 6 6 18" />)
export const RestoreIcon = line(<path d="M4.500 9.500h9a5 5 0 0 1 0 10H9M4.500 9.500 8 6M4.500 9.500 8 13" />)

export const FolderArt = () => (
  <svg className="art" viewBox="0 0 64 52" aria-hidden="true">
    <path className="folder-back" d="M2 8a5 5 0 0 1 5-5h15a5 5 0 0 1 3.600 1.500L29 8h28a5 5 0 0 1 5 5v31a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5z" />
    <path className="folder-front" d="M2 17a4 4 0 0 1 4-4h52a4 4 0 0 1 4 4v27a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5z" />
  </svg>
)

export const FileArt = ({ label }: { label: string }) => (
  <svg className="art" viewBox="0 0 48 60" aria-hidden="true">
    <path className="paper" d="M4 6a4 4 0 0 1 4-4h23l13 13v39a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" />
    <path className="paper-fold" d="M31 2v9a4 4 0 0 0 4 4h9z" />
    <text className="paper-label" x="24" y="44" textAnchor="middle">
      {label.slice(0, 5).toUpperCase()}
    </text>
  </svg>
)
