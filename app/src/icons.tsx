import type { ReactNode } from 'react'

const line = (path: ReactNode) => () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    {path}
  </svg>
)

export const SearchIcon = line(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>)
export const BackIcon = line(<path d="m14.5 5-7 7 7 7" />)
export const NextIcon = line(<path d="m9.5 5 7 7-7 7" />)
export const DownloadIcon = line(<path d="M12 4v11.5m0 0L7.5 11m4.5 4.5 4.5-4.5M4.5 14.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5" />)
export const PauseIcon = line(<path d="M9 5.5v13M15 5.5v13" />)
export const PlayIcon = line(<path d="M8 5.500v13l10.500-6.500z" />)
export const FoldIcon = line(<path d="m5 9.500 7 7 7-7" />)
export const GridIcon = line(<path d="M4.500 4.500h6v6h-6zM13.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6z" />)
export const ListIcon = line(<path d="M8.500 6.500h11M8.500 12h11M8.500 17.500h11M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01" />)
export const MoreIcon = line(<path strokeWidth="2.600" d="M6 12h.01M12 12h.01M18 12h.01" />)
export const ClockIcon = line(<><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>)
export const TuneIcon = line(<path d="M4 7.500h9m5.500 0H20M4 16.500h1.500m5.500 0h9M15.750 5.250a2.250 2.250 0 1 1 0 4.500 2.250 2.250 0 0 1 0-4.500zM8.250 14.250a2.250 2.250 0 1 1 0 4.500 2.250 2.250 0 0 1 0-4.500z" />)
export const SafeIcon = line(<><path d="M7.500 18.500a4.500 4.500 0 0 1-.6-8.960 5.500 5.500 0 0 1 10.600 1.000 4 4 0 0 1-.5 7.960z" /><path d="m9.500 13.500 1.900 1.900 3.300-3.600" /></>)
export const RiskIcon = line(<><path d="M7.500 18.500a4.500 4.500 0 0 1-.6-8.960 5.500 5.500 0 0 1 10.600 1.000 4 4 0 0 1-.5 7.960z" /><path d="M12 10.500v3M12 15.800h.01" /></>)
export const RepeatIcon = line(<path d="M19 12a7 7 0 1 1-2.200-5.100M19.500 4v4h-4" />)
export const CloseIcon = line(<path d="m6 6 12 12M18 6 6 18" />)

export const FolderArt = () => (
  <svg className="art folder" viewBox="0 0 38 30" aria-hidden="true">
    <path d="M0 5Q0 0 5 0H12Q15 0 17 2.5L18 4Q19.5 6 22 6H33Q38 6 38 11V25Q38 30 33 30H5Q0 30 0 25Z" />
  </svg>
)

// File không có ảnh thu nhỏ: hiện đuôi file bằng chữ lớn.
export const FileArt = ({ label }: { label: string }) => <span className="art ext" aria-hidden="true">{label.slice(0, 5) || 'file'}</span>
