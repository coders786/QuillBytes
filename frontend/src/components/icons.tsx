/**
 * icons.tsx — THE SONAR INK SET (custom-made SVG icons, zero lucide).
 *
 * Every icon in the app is drawn by hand on the same 24-grid so the set
 * speaks one language:
 *   - viewBox 0 0 24 24, stroke = currentColor, width 1.8, round caps/joins
 *   - dots are filled circles (fill currentColor, stroke none)
 *   - the recurring signature: the sonar arc — the pulse that names us
 *     (Sparkles, Send, Mic, Zap carry it; the utility icons stay quiet)
 *
 * The public API mirrors what the app used before (a `size` prop plus
 * every SVG prop via className), so the swap is a one-line import change
 * per file and no call-site ever moved.
 */

import type { ReactElement, ReactNode, SVGProps } from "react";

export interface SonarIconProps extends Omit<SVGProps<SVGSVGElement>, "ref"> {
  size?: number | string;
  strokeWidth?: number;
}

export type SonarIcon = (props: SonarIconProps) => ReactElement;

function IconBase({
  size = 24,
  strokeWidth = 1.8,
  children,
  ...rest
}: SonarIconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

/* Shared file-outline geometry (used by every File* icon) */
function FileBase() {
  return (
    <>
      <path d="M7.6 3.5h5.7l6.1 6.1v8.9a2 2 0 0 1-2 2H7.6a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z" />
      <path d="M13.3 3.5v6.1h6.1" />
    </>
  );
}

/* Shared shield geometry */
function ShieldBase() {
  return <path d="M12 3.1 5.1 5.9v5.3c0 4.5 2.9 7.7 6.9 9.6 4-1.9 6.9-5.1 6.9-9.6V5.9Z" />;
}

/* Scan-bracket geometry (ScanLine, ScanSearch) */
function ScanCorners() {
  return (
    <>
      <path d="M4 8V5.9A1.9 1.9 0 0 1 5.9 4H8" />
      <path d="M16 4h2.1A1.9 1.9 0 0 1 20 5.9V8" />
      <path d="M20 16v2.1a1.9 1.9 0 0 1-1.9 1.9H16" />
      <path d="M8 20H5.9A1.9 1.9 0 0 1 4 18.1V16" />
    </>
  );
}

export const AlertTriangle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M10.5 4.4 2.9 17.8a1.9 1.9 0 0 0 1.7 2.9h14.8a1.9 1.9 0 0 0 1.7-2.9L13.5 4.4a1.7 1.7 0 0 0-3 0Z" />
    <path d="M12 9.6v4.1" />
    <circle cx="12" cy="16.6" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const ArrowLeft = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M20 12H4" />
    <path d="M10 6 4 12l6 6" />
  </IconBase>
);

export const ArrowRight = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4 12h16" />
    <path d="M14 6l6 6-6 6" />
  </IconBase>
);

export const BadgeCheck = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 2.4A3.7 3.7 0 0 1 18.8 5.2A3.7 3.7 0 0 1 21.6 12A3.7 3.7 0 0 1 18.8 18.8A3.7 3.7 0 0 1 12 21.6A3.7 3.7 0 0 1 5.2 18.8A3.7 3.7 0 0 1 2.4 12A3.7 3.7 0 0 1 5.2 5.2A3.7 3.7 0 0 1 12 2.4Z" />
    <path d="M8.9 12.2l2.1 2.1 4-4.5" />
  </IconBase>
);

export const Ban = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M5.8 5.8l12.4 12.4" />
  </IconBase>
);

export const Bell = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M6.4 9.7a5.6 5.6 0 0 1 11.2 0c0 3.9 1.3 5.4 2 6.2a.9.9 0 0 1-.7 1.5H5.1a.9.9 0 0 1-.7-1.5c.7-.8 2-2.3 2-6.2Z" />
    <path d="M10.1 20.2a2.1 2.1 0 0 0 3.8 0" />
  </IconBase>
);

export const BookOpen = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 6.7C10.6 5.3 8.8 4.6 6.9 4.6c-1.4 0-2.6.3-3.6.8v13.4c1-.5 2.2-.8 3.6-.8 1.9 0 3.7.7 5.1 2.1 1.4-1.4 3.2-2.1 5.1-2.1 1.4 0 2.6.3 3.6.8V5.4c-1-.5-2.2-.8-3.6-.8-1.9 0-3.7.7-5.1 2.1Z" />
    <path d="M12 6.7v13.4" />
  </IconBase>
);

export const BookOpenCheck = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 6.7C10.6 5.3 8.8 4.6 6.9 4.6c-1.4 0-2.6.3-3.6.8v13.4c1-.5 2.2-.8 3.6-.8 1.9 0 3.7.7 5.1 2.1 1.4-1.4 3.2-2.1 5.1-2.1 1.4 0 2.6.3 3.6.8V5.4c-1-.5-2.2-.8-3.6-.8-1.9 0-3.7.7-5.1 2.1Z" />
    <path d="M12 6.7v13.4" />
    <path d="M14.9 11.7l1.7 1.7 2.7-3" />
  </IconBase>
);

export const Brain = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M9.8 3.6c-1.6 0-2.9 1.2-3 2.7-1.6.5-2.7 1.9-2.7 3.6 0 .8.2 1.5.6 2.1-.7.7-1.1 1.6-1.1 2.6a3.9 3.9 0 0 0 3.4 3.9c.4 1.2 1.5 2 2.8 2h.3V3.6Z" />
    <path d="M14.2 3.6c1.6 0 2.9 1.2 3 2.7 1.6.5 2.7 1.9 2.7 3.6 0 .8-.2 1.5-.6 2.1.7.7 1.1 1.6 1.1 2.6a3.9 3.9 0 0 1-3.4 3.9c-.4 1.2-1.5 2-2.8 2h-.3V3.6Z" />
  </IconBase>
);

export const BrainCircuit = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M9.8 3.6c-1.6 0-2.9 1.2-3 2.7-1.6.5-2.7 1.9-2.7 3.6 0 .8.2 1.5.6 2.1-.7.7-1.1 1.6-1.1 2.6a3.9 3.9 0 0 0 3.4 3.9c.4 1.2 1.5 2 2.8 2h.3V3.6Z" />
    <path d="M14.2 3.6c1.6 0 2.9 1.2 3 2.7 1.6.5 2.7 1.9 2.7 3.6 0 .8-.2 1.5-.6 2.1.7.7 1.1 1.6 1.1 2.6a3.9 3.9 0 0 1-3.4 3.9c-.4 1.2-1.5 2-2.8 2h-.3V3.6Z" />
    <path d="M13.9 8.3h2.7a2.3 2.3 0 0 1 2.3 2.3v1.3" />
    <circle cx="18.9" cy="13.4" r="1.1" fill="currentColor" stroke="none" />
    <path d="M13.9 14.6h1.5a2.3 2.3 0 0 1 2.3 2.3v.7" />
    <circle cx="17.7" cy="19.1" r="1.1" fill="currentColor" stroke="none" />
  </IconBase>
);

export const Briefcase = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="7.4" width="17.2" height="12.1" rx="2" />
    <path d="M8.8 7.4V5.6a1.9 1.9 0 0 1 1.9-1.9h2.6a1.9 1.9 0 0 1 1.9 1.9v1.8" />
    <path d="M3.4 12.6h17.2" />
  </IconBase>
);

export const CalendarDays = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="4" y="5.5" width="16" height="14.6" rx="2" />
    <path d="M8 3.5v3.8" />
    <path d="M16 3.5v3.8" />
    <path d="M4 10.2h16" />
    <circle cx="8.7" cy="13.7" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="15.3" cy="13.7" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="8.7" cy="16.9" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="15.3" cy="16.9" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const Camera = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.4 7.9h2.7l1.5-2.1a1.6 1.6 0 0 1 1.3-.7h4.2c.5 0 1 .3 1.3.7l1.5 2.1h2.7A1.6 1.6 0 0 1 21.2 9.5v8.9a1.6 1.6 0 0 1-1.6 1.6H4.4a1.6 1.6 0 0 1-1.6-1.6V9.5a1.6 1.6 0 0 1 1.6-1.6Z" />
    <circle cx="12" cy="13.6" r="3.5" />
    <circle cx="18.4" cy="10.4" r="0.9" fill="currentColor" stroke="none" />
  </IconBase>
);

export const CameraOff = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.4 7.9h1.5l1.5-2.1a1.6 1.6 0 0 1 1.3-.7h3l4.5 2.8h5.2A1.6 1.6 0 0 1 21.2 9.5v8.9a1.6 1.6 0 0 1-1.2 1.5" />
    <path d="M8.1 20H4.4a1.6 1.6 0 0 1-1.6-1.6V9.5a1.6 1.6 0 0 1 1.6-1.6" />
    <path d="M15.1 15.3a3.5 3.5 0 0 1-4.7-4.3" />
    <path d="M3.9 3.9l16.2 16.2" />
  </IconBase>
);

export const Check = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M5 12.8l4.4 4.4L19 7" />
  </IconBase>
);

export const CheckCircle2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M8.2 12.4l2.6 2.6 5-5.6" />
  </IconBase>
);

export const ChevronDown = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M6 9.5l6 6 6-6" />
  </IconBase>
);

export const ArrowUp = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 19V5" />
    <path d="M5.5 11.5L12 5l6.5 6.5" />
  </IconBase>
);

export const ArrowDown = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 5v14" />
    <path d="M5.5 12.5L12 19l6.5-6.5" />
  </IconBase>
);

export const ChevronLeft = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M14.5 6l-6 6 6 6" />
  </IconBase>
);

export const ChevronRight = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M9.5 6l6 6-6 6" />
  </IconBase>
);

export const ClipboardList = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="5" y="4.8" width="14" height="16.4" rx="2.2" />
    <rect x="9" y="2.8" width="6" height="4" rx="1.4" />
    <path d="M9 11.2h6" />
    <path d="M9 14.4h6" />
    <path d="M9 17.6h3.6" />
  </IconBase>
);

export const Code2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M8.7 7.2 4.2 12l4.5 4.8" />
    <path d="M15.3 7.2l4.5 4.8-4.5 4.8" />
    <path d="M13.4 4.8l-2.8 14.4" />
  </IconBase>
);

export const Copy = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2.2" />
    <path d="M5.5 15.5h-.4A2.1 2.1 0 0 1 3 13.4V5.1A2.1 2.1 0 0 1 5.1 3h8.3a2.1 2.1 0 0 1 2.1 2.1v.4" />
  </IconBase>
);

export const CornerDownLeft = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M19.9 4.9v6.3a3.6 3.6 0 0 1-3.6 3.6H4.4" />
    <path d="M9.3 9.9 4.4 14.8l4.9 4.9" />
  </IconBase>
);

export const Database = (p: SonarIconProps) => (
  <IconBase {...p}>
    <ellipse cx="12" cy="5.7" rx="7.9" ry="2.9" />
    <path d="M4.1 5.7v12.6c0 1.6 3.5 2.9 7.9 2.9s7.9-1.3 7.9-2.9V5.7" />
    <path d="M4.1 12c0 1.6 3.5 2.9 7.9 2.9s7.9-1.3 7.9-2.9" />
  </IconBase>
);

export const Download = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.5 14.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5" />
    <path d="M12 3.5V15" />
    <path d="M7 10l5 5 5-5" />
  </IconBase>
);

export const Edit2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M16.2 4.3a2 2 0 0 1 2.8 2.8L8.6 17.5l-3.9 1.1 1.1-3.9Z" />
  </IconBase>
);

export const ExternalLink = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" />
    <path d="M14.5 4.5h5v5" />
    <path d="M19.5 4.5l-7 7" />
  </IconBase>
);

export const Eye = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M2.9 12S6.3 5.9 12 5.9 21.1 12 21.1 12 17.7 18.1 12 18.1 2.9 12 2.9 12Z" />
    <circle cx="12" cy="12" r="2.7" />
  </IconBase>
);

export const EyeOff = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.2 8.2C3.3 9.4 2.9 12 2.9 12s3.4 6.1 9.1 6.1c1.6 0 3-.4 4.2-1" />
    <path d="M20.6 14.5c.3-.7.5-1.5.5-2.5s-3.4-6.1-9.1-6.1" />
    <path d="M9.9 6.3A9.6 9.6 0 0 1 12 5.9" />
    <path d="M9.4 9.8a2.7 2.7 0 0 0 3.6 3.8" />
    <path d="M3.9 3.9l16.2 16.2" />
  </IconBase>
);

export const FileCheck = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M9.1 15.3l1.9 1.9 3.9-4.3" />
  </IconBase>
);

export const FileDown = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M12.5 11.9v4.6" />
    <path d="M10.4 14.4l2.1 2.1 2.1-2.1" />
  </IconBase>
);

export const FileEdit = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M10 18.5l.6-2.1 4.6-4.6 1.5 1.5-4.6 4.6-2.1.6Z" />
  </IconBase>
);

export const FileJson = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M11 12.1q-1.7 0-1.7 1.5 0 1.3-1.5 1.4 1.5.1 1.5 1.4 0 1.5 1.7 1.5" />
    <path d="M13 12.1q1.7 0 1.7 1.5 0 1.3 1.5 1.4-1.5.1-1.5 1.4 0 1.5-1.7 1.5" />
  </IconBase>
);

export const FilePenLine = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M11.1 17.4l.5-1.8 3.9-3.9 1.3 1.3-3.9 3.9-1.8.5Z" />
    <path d="M9.4 12.6h2.6" />
  </IconBase>
);

export const FileSignature = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M8.4 15.4c.8-2 1.5-2 2.1-.4s1.4 1.6 2.2-.4 1.5-2 2.3-.3" />
    <path d="M8.6 18.4h6.8" />
  </IconBase>
);

export const FileText = (p: SonarIconProps) => (
  <IconBase {...p}>
    <FileBase />
    <path d="M8.8 12.8h6.4" />
    <path d="M8.8 15.6h6.4" />
    <path d="M8.8 18.4h3.8" />
  </IconBase>
);

export const Files = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M8.6 9.4V5.4a1.7 1.7 0 0 1 1.7-1.7h5.4l4.3 4.3v8.3a1.7 1.7 0 0 1-1.7 1.7h-3.6" />
    <rect x="2.6" y="9.4" width="11.8" height="11.2" rx="1.8" />
  </IconBase>
);

export const Filter = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.3 5.1h15.4l-5.7 6.9v6.6l-4-2.1v-4.5Z" />
  </IconBase>
);

export const FolderOpen = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.4 18.6V7a1.8 1.8 0 0 1 1.8-1.8h3.9l2 2.2h6.2a1.8 1.8 0 0 1 1.8 1.8v1.6" />
    <path d="M3.4 18.6h14.8a1.8 1.8 0 0 0 1.7-1.2l1.9-5.3a1.3 1.3 0 0 0-1.3-1.7H8.7a1.8 1.8 0 0 0-1.7 1.2Z" />
  </IconBase>
);

export const FolderUp = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.5 18.4V6.6a1.9 1.9 0 0 1 1.9-1.9h3.9l2.1 2.3h6.3a1.9 1.9 0 0 1 1.9 1.9v2.3" />
    <path d="M3.5 18.4a1.9 1.9 0 0 0 1.9 1.9h11" />
    <path d="M12 15.9v-5.7" />
    <path d="M9.6 12.2 12 9.8l2.4 2.4" />
    <path d="M17.9 20.3h2.3a1.9 1.9 0 0 0 1.9-1.9v-3.2" />
  </IconBase>
);

export const GraduationCap = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M2.9 9.7 12 5.3l9.1 4.4L12 14.1Z" />
    <path d="M6.3 11.9v4.3c0 1.6 2.5 3 5.7 3s5.7-1.4 5.7-3v-4.3" />
    <path d="M21.1 9.7v4.4" />
    <circle cx="21.1" cy="15.5" r="0.9" fill="currentColor" stroke="none" />
  </IconBase>
);

export const HardDriveUpload = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.3" y="14.2" width="17.4" height="6.2" rx="2" />
    <circle cx="7" cy="17.3" r="0.95" fill="currentColor" stroke="none" />
    <path d="M16.8 17.3h1.7" />
    <path d="M12 10.7V3.6" />
    <path d="M8.9 6.7 12 3.6l3.1 3.1" />
  </IconBase>
);

/** THE ONE EXPORT GLYPH (#96, user mandate: "keep one icon that means
 *  export in that icon all kinds of exports are possible") — the tray with
 *  the upward arrow: PDF, share, print and gallery all live behind it. */
export const Export = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.4 13.5v5a1.9 1.9 0 0 0 1.9 1.9h11.4a1.9 1.9 0 0 0 1.9-1.9v-5" />
    <path d="M12 14.2V3.9" />
    <path d="M8.2 7.4 12 3.6l3.8 3.8" />
  </IconBase>
);

export const HelpCircle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M9.3 9.3a2.7 2.7 0 0 1 5.2.9c0 1.8-2.5 2.1-2.5 3.5" />
    <circle cx="12" cy="16.7" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const Highlighter = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M13.9 6.3l3.8 3.8-7.6 7.6H6.3v-3.8Z" />
    <path d="M4.9 20.4h8.6" />
  </IconBase>
);

export const History = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.8 8.6A8.7 8.7 0 1 0 12 3.3" />
    <path d="M3.8 4v4.6h4.6" />
    <path d="M12 7.7v4.5l3.2 1.9" />
  </IconBase>
);

export const Home = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.5 10.2 12 4l7.5 6.2V19a1.6 1.6 0 0 1-1.6 1.6H6.1A1.6 1.6 0 0 1 4.5 19Z" />
    <path d="M10 20.6v-5.4h4v5.4" />
  </IconBase>
);

export const Image = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2" />
    <circle cx="8.7" cy="9.4" r="1.3" fill="currentColor" stroke="none" />
    <path d="M3.9 16.7l4.9-5.1 4.3 4.5 2.8-2.7 4.2 4.2" />
  </IconBase>
);

export const ImageDown = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2" />
    <circle cx="8.7" cy="9" r="1.3" fill="currentColor" stroke="none" />
    <path d="M12 9.6v6" />
    <path d="M9.4 13.3l2.6 2.6 2.6-2.6" />
  </IconBase>
);

export const ImagePlus = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2" />
    <circle cx="8.7" cy="9" r="1.3" fill="currentColor" stroke="none" />
    <path d="M12 8.7v6.6" />
    <path d="M8.7 12h6.6" />
  </IconBase>
);

export const Info = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <circle cx="12" cy="8.1" r="0.95" fill="currentColor" stroke="none" />
    <path d="M12 11.4v5" />
  </IconBase>
);

export const KeyRound = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="8.3" cy="8.3" r="4.8" />
    <path d="M11.7 11.7l8.6 8.6" />
    <path d="M16.4 16.4l2.2-2.2" />
    <path d="M18.9 18.9l1.8-1.8" />
  </IconBase>
);

export const Keyboard = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3" y="6.2" width="18" height="11.6" rx="2" />
    <circle cx="6.4" cy="9.7" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="9.2" cy="9.7" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="12" cy="9.7" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="14.8" cy="9.7" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="17.6" cy="9.7" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="7.8" cy="12.4" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="10.6" cy="12.4" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="13.4" cy="12.4" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="16.2" cy="12.4" r="0.85" fill="currentColor" stroke="none" />
    <path d="M8.6 15.1h6.8" />
  </IconBase>
);

export const Layers = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 3.1 21.2 8 12 12.9 2.8 8Z" />
    <path d="M2.8 12.3 12 17.2l9.2-4.9" />
    <path d="M2.8 16.4 12 21.3l9.2-4.9" />
  </IconBase>
);

export const LayoutGrid = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="3.4" width="7.2" height="7.2" rx="1.7" />
    <rect x="13.4" y="3.4" width="7.2" height="7.2" rx="1.7" />
    <rect x="3.4" y="13.4" width="7.2" height="7.2" rx="1.7" />
    <rect x="13.4" y="13.4" width="7.2" height="7.2" rx="1.7" />
  </IconBase>
);

export const LayoutTemplate = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="3.4" width="17.2" height="17.2" rx="2" />
    <path d="M3.4 9.7h17.2" />
    <path d="M11.6 9.7v10.9" />
  </IconBase>
);

export const LifeBuoy = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.6" />
    <circle cx="12" cy="12" r="3.6" />
    <path d="M5.9 5.9l3.5 3.5" />
    <path d="M18.1 5.9l-3.5 3.5" />
    <path d="M18.1 18.1l-3.5-3.5" />
    <path d="M5.9 18.1l3.5-3.5" />
  </IconBase>
);

export const ListChecks = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.4 6.1l1.5 1.5 2.4-2.7" />
    <path d="M3.4 12.1l1.5 1.5 2.4-2.7" />
    <path d="M3.4 18.1l1.5 1.5 2.4-2.7" />
    <path d="M11.3 6.4h9.3" />
    <path d="M11.3 12.4h9.3" />
    <path d="M11.3 18.4h9.3" />
  </IconBase>
);

export const ListPlus = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4 6.6h16" />
    <path d="M4 12h16" />
    <path d="M4 17.4h8.6" />
    <path d="M17.6 14.9v5" />
    <path d="M15.1 17.4h5" />
  </IconBase>
);

export const Loader2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M20.5 12a8.5 8.5 0 1 1-5.8-8.1" />
  </IconBase>
);

export const Mail = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.3" y="5.4" width="17.4" height="13.2" rx="2" />
    <path d="M4.1 7.1 12 13l7.9-5.9" />
  </IconBase>
);

export const Maximize2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M14.6 3.5h5.9v5.9" />
    <path d="M20.5 3.5l-7 7" />
    <path d="M9.4 20.5H3.5v-5.9" />
    <path d="M3.5 20.5l7-7" />
  </IconBase>
);

export const Menu = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4 7.1h16" />
    <path d="M4 12h16" />
    <path d="M4 16.9h16" />
  </IconBase>
);

export const MessageCircle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 3.6a8.3 8.3 0 0 1 0 16.6c-1.5 0-3-.4-4.3-1.1L3.6 20.4l1.3-4.1A8.3 8.3 0 0 1 12 3.6Z" />
  </IconBase>
);

export const Mic = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 3.2a3 3 0 0 1 3 3v5.2a3 3 0 0 1-6 0V6.2a3 3 0 0 1 3-3Z" />
    <path d="M5.9 11a6.1 6.1 0 0 0 12.2 0" />
    <path d="M12 17.1v3.7" />
    <path d="M8.9 20.8h6.2" />
  </IconBase>
);

export const MicOff = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M9 6.2a3 3 0 0 1 6-.1v5.3a3 3 0 0 1-.6 1.8" />
    <path d="M15 14.7a3 3 0 0 1-5.9-.7V9.7" />
    <path d="M5.9 11a6.1 6.1 0 0 0 9.5 5" />
    <path d="M12 17.1v3.7" />
    <path d="M8.9 20.8h6.2" />
    <path d="M3.9 3.9l16.2 16.2" />
  </IconBase>
);

export const MinusCircle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M8.5 12h7" />
  </IconBase>
);

export const MousePointerClick = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M5.9 4.9l5.5 13.6 2.2-5.2 5.2-2.2Z" />
    <path d="M10.8 4.4V2.6" />
    <path d="M4.6 10.6H2.8" />
    <path d="M6.5 6.5 5.1 5.1" />
    <path d="M13.7 5.2l1.3-1.7" />
  </IconBase>
);

export const NotebookPen = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="5.3" y="3.4" width="13.4" height="17.2" rx="2" />
    <path d="M2.9 7.7h2.4" />
    <path d="M2.9 12h2.4" />
    <path d="M2.9 16.3h2.4" />
    <path d="M10.1 16.8l.5-1.8 4.4-4.4 1.3 1.3-4.4 4.4-1.8.5Z" />
  </IconBase>
);

export const Palette = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 2.2-.9 2.2-2 0-.6-.2-1-.6-1.4-.4-.4-.6-.9-.6-1.4 0-1.1.9-2 2-2h2.4a3.1 3.1 0 0 0 3.1-3.1C20.5 6.9 16.7 3.5 12 3.5Z" />
    <circle cx="7.3" cy="9.5" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="7" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="7.3" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="16.9" cy="10.3" r="1.05" fill="currentColor" stroke="none" />
  </IconBase>
);

export const PanelLeftClose = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="4.1" width="17.2" height="15.8" rx="2" />
    <path d="M9.6 4.1v15.8" />
    <path d="M8.4 10.2 6.5 12l1.9 1.8" />
  </IconBase>
);

export const PanelLeftOpen = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.4" y="4.1" width="17.2" height="15.8" rx="2" />
    <path d="M9.6 4.1v15.8" />
    <path d="M6.6 10.2 8.5 12l-1.9 1.8" />
  </IconBase>
);

export const Pause = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path strokeWidth={2.5} d="M9.3 6.9v10.2" />
    <path strokeWidth={2.5} d="M14.7 6.9v10.2" />
  </IconBase>
);

export const PenLine = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M16.4 4.6a2 2 0 0 1 2.8 2.8L8.6 18 4.6 19.4 6 15.4Z" />
    <path d="M13.8 19.4h5.6" />
  </IconBase>
);

export const PencilLine = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M15.9 4.9a1.95 1.95 0 0 1 2.75 2.75L8.3 18 4.6 19.2 5.8 15.5Z" />
    <path d="M4.6 21h14.8" />
  </IconBase>
);

export const PlayCircle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M10.3 8.9l4.9 3.1-4.9 3.1Z" />
  </IconBase>
);

export const PlugZap = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M8.8 3.6V8" />
    <path d="M15.2 3.6V8" />
    <path d="M6.6 8h10.8v3.1a5.4 5.4 0 0 1-10.8 0Z" />
    <path d="M12.7 9.2l-1.9 2.7h2.5l-1.9 2.7" />
    <path d="M12 16.5v1.6a2.4 2.4 0 0 0 2.4 2.4h1.7" />
  </IconBase>
);

export const Plus = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </IconBase>
);

export const PlusCircle = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="8.7" />
    <path d="M12 8.5v7" />
    <path d="M8.5 12h7" />
  </IconBase>
);

export const Printer = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M6.8 7.9V3.6h10.4v4.3" />
    <path d="M6.8 16.1H5.3a2 2 0 0 1-2-2v-4.2a2 2 0 0 1 2-2h13.4a2 2 0 0 1 2 2v4.2a2 2 0 0 1-2 2h-1.5" />
    <path d="M6.8 13.9h10.4v6.5H6.8Z" />
    <circle cx="18.1" cy="11.2" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const RefreshCw = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.6 12a8.4 8.4 0 0 1 8.4-8.4c2.6 0 5 1.2 6.6 3.1l2 2.3" />
    <path d="M20.6 3.6V9h-5.4" />
    <path d="M20.4 12a8.4 8.4 0 0 1-8.4 8.4c-2.6 0-5-1.2-6.6-3.1l-2-2.3" />
    <path d="M3.4 20.4V15h5.4" />
  </IconBase>
);

export const Replace = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="3.6" y="3.6" width="6.6" height="6.6" rx="1.4" />
    <rect x="13.8" y="13.8" width="6.6" height="6.6" rx="1.4" />
    <path d="M11.4 6.9h4.2a3.4 3.4 0 0 1 3.4 3.4v1.7" />
    <path d="M17.5 10.6 19 12.2l1.6-1.6" />
    <path d="M12.6 17.1H8.4a3.4 3.4 0 0 1-3.4-3.4v-1.7" />
    <path d="M6.5 13.4 5 11.8l-1.6 1.6" />
  </IconBase>
);

export const RotateCcw = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.9 12a8.1 8.1 0 1 0 8.1-8.1c-2.6 0-4.9 1.1-6.6 2.9L3.9 8.4" />
    <path d="M3.9 3.3v5.1h5.1" />
  </IconBase>
);

export const Save = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M7 3.5h9.7l3.8 3.8v11a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2v-11A2.2 2.2 0 0 1 5.7 3.5Z" />
    <path d="M8.2 3.5v4.6h7.2V3.5" />
    <path d="M7.6 20.5v-5.6h8.8v5.6" />
  </IconBase>
);

export const Scale = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 3.6v16.8" />
    <path d="M8.7 20.4h6.6" />
    <path d="M4.4 6.9h15.2" />
    <circle cx="12" cy="6.9" r="0.95" fill="currentColor" stroke="none" />
    <path d="M4.4 6.9 2.3 12.9" />
    <path d="M4.4 6.9l2.1 6" />
    <path d="M2.3 12.9a3.6 3.6 0 0 0 7.2 0" />
    <path d="M19.6 6.9l-2.1 6" />
    <path d="M19.6 6.9l2.1 6" />
    <path d="M14.5 12.9a3.6 3.6 0 0 0 7.2 0" />
  </IconBase>
);

export const ScanLine = (p: SonarIconProps) => (
  <IconBase {...p}>
    <ScanCorners />
    <path d="M4 12h16" />
  </IconBase>
);

export const ScanSearch = (p: SonarIconProps) => (
  <IconBase {...p}>
    <ScanCorners />
    <circle cx="11" cy="11.2" r="3.3" />
    <path d="M13.5 13.7l2.7 2.7" />
  </IconBase>
);

export const School = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.9 20.4V9.6L12 4.4l8.1 5.2v10.8" />
    <path d="M2.5 20.4h19" />
    <path d="M9.9 20.4v-4.2a2.1 2.1 0 0 1 4.2 0v4.2" />
    <circle cx="12" cy="10.9" r="1.4" />
  </IconBase>
);

export const Search = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="11" cy="11" r="6.7" />
    <path d="M15.9 15.9l4.3 4.3" />
  </IconBase>
);

export const Send = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M21.1 3.3 3.5 10.4l7 2.9 2.9 7Z" />
    <path d="M10.5 13.3l10.6-10" />
  </IconBase>
);

export const SendHorizontal = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M20.7 12 3.7 5.7l3.4 6.3-3.4 6.3Z" />
    <path d="M7.1 12h13.6" />
  </IconBase>
);

export const Settings = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="12" r="7.6" />
    <circle cx="12" cy="12" r="3.1" />
    <path d="M20.3 12h1.6" />
    <path d="M12 20.3v1.6" />
    <path d="M3.7 12H2.1" />
    <path d="M12 3.7V2.1" />
    <path d="M17.9 17.9l1 1" />
    <path d="M6.1 17.9l-1 1" />
    <path d="M6.1 6.1l-1-1" />
    <path d="M17.9 6.1l1-1" />
  </IconBase>
);

export const ShieldAlert = (p: SonarIconProps) => (
  <IconBase {...p}>
    <ShieldBase />
    <path d="M12 8.4v3.7" />
    <circle cx="12" cy="14.9" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const ShieldCheck = (p: SonarIconProps) => (
  <IconBase {...p}>
    <ShieldBase />
    <path d="M9.1 11.7l2 2 3.9-4.3" />
  </IconBase>
);

export const Sigma = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M17.7 5.5H7.2L13.2 12l-6 6.5h10.5" />
  </IconBase>
);

export const SkipForward = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M6.4 5.3v13.4L16 12Z" />
    <path d="M17.8 5.3v13.4" />
  </IconBase>
);

export const Sparkles = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M12 4.3c.7 3.8 2.5 5.6 6.3 6.3-3.8.7-5.6 2.5-6.3 6.3-.7-3.8-2.5-5.6-6.3-6.3 3.8-.7 5.6-2.5 6.3-6.3Z" />
    <path d="M19 3.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z" />
    <circle cx="5.2" cy="18.6" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const Square = (p: SonarIconProps) => (
  <IconBase {...p}>
    <rect x="5" y="5" width="14" height="14" rx="2" />
  </IconBase>
);

export const Tag = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.7 11V5.5a1.8 1.8 0 0 1 1.8-1.8h5.5l9.3 9.3a1.8 1.8 0 0 1 0 2.5l-5.5 5.5a1.8 1.8 0 0 1-2.5 0Z" />
    <circle cx="8.1" cy="8.1" r="1.15" fill="currentColor" stroke="none" />
  </IconBase>
);

export const Terminal = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.9 7.4l4.6 4.6-4.6 4.6" />
    <path d="M12.6 17.6h6.5" />
  </IconBase>
);

export const Trash2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.4 6.6h15.2" />
    <path d="M6.6 6.6l.7 12.6a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.7-12.6" />
    <path d="M9.4 6.6V5a1.4 1.4 0 0 1 1.4-1.4h2.4A1.4 1.4 0 0 1 14.6 5v1.6" />
    <path d="M10.1 10.6v6.6" />
    <path d="M13.9 10.6v6.6" />
  </IconBase>
);

export const Type = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.6 7.2V4.6h14.8v2.6" />
    <path d="M12 4.6v14.8" />
    <path d="M9.2 19.4h5.6" />
  </IconBase>
);

export const Undo2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4.2 9.2h10.9a4.6 4.6 0 0 1 0 9.2H8.6" />
    <path d="M8.6 4.6 4.2 9.2l4.4 4.6" />
  </IconBase>
);

export const Upload = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M4 15.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5" />
    <path d="M12 15V3.8" />
    <path d="M7.2 9 12 4.2 16.8 9" />
  </IconBase>
);

export const UserCog = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="9.3" cy="8" r="3.5" />
    <path d="M3.6 20.3c0-3.3 2.5-5.6 5.7-5.6 1.5 0 2.8.5 3.8 1.4" />
    <circle cx="17.6" cy="17.6" r="1.9" />
    <path d="M20 17.6h1.2" />
    <path d="M17.6 20v1.2" />
    <path d="M15.2 17.6H14" />
    <path d="M17.6 15.2V14" />
  </IconBase>
);

export const UserRound = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="8.1" r="3.9" />
    <path d="M5.2 20.3a6.8 6.8 0 0 1 13.6 0" />
  </IconBase>
);

export const Volume2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M10.9 5.4 6.9 8.9H4v6.2h2.9l4 3.5Z" />
    <path d="M14.9 9a4.3 4.3 0 0 1 0 6" />
    <path d="M17.7 6.6a8 8 0 0 1 0 10.8" />
  </IconBase>
);

export const Wand2 = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M3.7 20.3 14.9 9.1" />
    <path d="M16.4 5.4 18.6 7.6 16.4 9.8 14.2 7.6Z" />
    <path d="M20.6 2.5v2.8" />
    <path d="M19.2 3.9H22" />
    <circle cx="11.4" cy="4.4" r="0.95" fill="currentColor" stroke="none" />
  </IconBase>
);

export const WifiOff = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="12" cy="18.7" r="0.95" fill="currentColor" stroke="none" />
    <path d="M9 15.5a4.5 4.5 0 0 1 6 0" />
    <path d="M4.6 10.4a11 11 0 0 1 3.5-2.3" />
    <path d="M15.9 8.1a11 11 0 0 1 3.5 2.3" />
    <path d="M3.8 3.8l16.4 16.4" />
  </IconBase>
);

export const X = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M6 6l12 12" />
    <path d="M18 6 6 18" />
  </IconBase>
);

export const Zap = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M13.3 3.1 5.5 13.7h5L10.9 20.9l7.6-10.6h-5.2Z" />
  </IconBase>
);

export const ZoomIn = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="11" cy="11" r="6.7" />
    <path d="M15.9 15.9l4.3 4.3" />
    <path d="M11 8.6v4.8" />
    <path d="M8.6 11h4.8" />
  </IconBase>
);

export const ZoomOut = (p: SonarIconProps) => (
  <IconBase {...p}>
    <circle cx="11" cy="11" r="6.7" />
    <path d="M15.9 15.9l4.3 4.3" />
    <path d="M8.6 11h4.8" />
  </IconBase>
);

export const Phone = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92Z" />
  </IconBase>
);

export const PhoneOff = (p: SonarIconProps) => (
  <IconBase {...p}>
    <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7a2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67" />
    <path d="M8.53 10.47a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 7.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11l-1.27 1.27" />
    <path d="M23 1 1 23" />
  </IconBase>
);
