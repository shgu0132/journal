import type { SVGProps } from "react";

/* Line icons on a 24px grid, 1.75 stroke, drawn for this app. Decorative: callers label the button. */

type P = SVGProps<SVGSVGElement>;
const base = (p: P) => ({
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  className: "size-5 shrink-0",
  ...p,
});

export const IconJournal = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 3.5h10.5A1.5 1.5 0 0 1 18 5v15.5H7.5A1.5 1.5 0 0 1 6 19V3.5Z" />
    <path d="M6 19a1.5 1.5 0 0 1 1.5-1.5H18M9.5 7.5h5" />
  </svg>
);
export const IconCalendar = (p: P) => (
  <svg {...base(p)}>
    <rect x="3.5" y="5" width="17" height="15" rx="2" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);
export const IconSettings = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 7.5h9M18 7.5h2M4 16.5h2M11 16.5h9" />
    <circle cx="15.5" cy="7.5" r="2.25" />
    <circle cx="8.5" cy="16.5" r="2.25" />
  </svg>
);
export const IconPlay = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
  </svg>
);
export const IconPhoto = (p: P) => (
  <svg {...base(p)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="8.75" cy="9.5" r="1.5" />
    <path d="m4 17 4.5-4 3 2.5 4-4.5 4.5 5" />
  </svg>
);
export const IconSearch = (p: P) => (
  <svg {...base(p)}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
  </svg>
);
export const IconInsights = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </svg>
);
export const IconPlus = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconLock = (p: P) => (
  <svg {...base(p)}>
    <rect x="5" y="10.5" width="14" height="10" rx="2" />
    <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
  </svg>
);
export const IconShield = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3 5 6v5.5c0 4.2 3 7.8 7 9.5 4-1.7 7-5.3 7-9.5V6l-7-3Z" />
  </svg>
);
export const IconBookmark = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p)} fill={filled ? "currentColor" : "none"}>
    <path d="M7 3.5h10a1 1 0 0 1 1 1v16l-6-4-6 4v-16a1 1 0 0 1 1-1Z" />
  </svg>
);
export const IconBack = (p: P) => (
  <svg {...base(p)}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
export const IconForward = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);
export const IconExpand = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </svg>
);
export const IconCollapse = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
  </svg>
);
export const IconTrash = (p: P) => (
  <svg {...base(p)}>
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  </svg>
);
export const IconPlace = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Z" />
    <circle cx="12" cy="10" r="2.25" />
  </svg>
);

/* Editor toolbar */
export const IconBold = (p: P) => (
  <svg {...base(p)} strokeWidth={2.25}>
    <path d="M7 4.5h6a3.75 3.75 0 0 1 0 7.5H7zM7 12h7a4 4 0 0 1 0 8H7z" />
  </svg>
);
export const IconItalic = (p: P) => (
  <svg {...base(p)}>
    <path d="M10 4.5h8M6 19.5h8M14.5 4.5l-5 15" />
  </svg>
);
export const IconUnderline = (p: P) => (
  <svg {...base(p)}>
    <path d="M7 4v7a5 5 0 0 0 10 0V4M5 20.5h14" />
  </svg>
);
export const IconStrike = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 12h16M16.5 6.5c-.8-1.3-2.5-2-4.5-2-2.8 0-4.5 1.4-4.5 3.3 0 1.2.6 2.2 2.3 2.9M8 17.5c.9 1.3 2.6 2 4.6 2 2.8 0 4.6-1.4 4.6-3.4 0-.7-.2-1.3-.6-1.8" />
  </svg>
);
export const IconHeading = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 4.5v15M17 4.5v15M6 12h11" />
  </svg>
);
export const IconBullets = (p: P) => (
  <svg {...base(p)}>
    <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
    <circle cx="5" cy="6.5" r=".9" fill="currentColor" />
    <circle cx="5" cy="12" r=".9" fill="currentColor" />
    <circle cx="5" cy="17.5" r=".9" fill="currentColor" />
  </svg>
);
export const IconNumbers = (p: P) => (
  <svg {...base(p)}>
    <path d="M10 6.5h10M10 12h10M10 17.5h10M4.5 5l1.25-.75V9M4.25 14.25c.3-.6.9-.9 1.5-.9.8 0 1.4.5 1.4 1.2 0 1.2-2.9 2-2.9 3.2h3" />
  </svg>
);
export const IconChecklist = (p: P) => (
  <svg {...base(p)}>
    <rect x="3.5" y="4.5" width="5" height="5" rx="1" />
    <path d="m4.75 16.75 1.25 1.25 2.5-2.75M11.5 7h9M11.5 17h9" />
  </svg>
);
export const IconQuote = (p: P) => (
  <svg {...base(p)}>
    <path d="M5 5.5v13M9.5 8.5h10M9.5 12h10M9.5 15.5h6" />
  </svg>
);
export const IconLink = (p: P) => (
  <svg {...base(p)}>
    <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
  </svg>
);
export const IconUndo = (p: P) => (
  <svg {...base(p)}>
    <path d="M9 8.5H4.5V4M4.75 8.25A8 8 0 1 1 6 17" />
  </svg>
);
export const IconRedo = (p: P) => (
  <svg {...base(p)}>
    <path d="M15 8.5h4.5V4M19.25 8.25A8 8 0 1 0 18 17" />
  </svg>
);
