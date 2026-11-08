import React from 'react';
const Base = ({ size = 20, children }: { size?: number; children: React.ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
export const ApplicationIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <path d="M8 8h2v2H8zm6 0h2v2h-2zm-6 6h2v2H8zm6 0h2v2h-2z" />
  </Base>
);
export const AssistantIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="4" y="7" width="16" height="13" rx="4" />
    <path d="M12 3v4M2 12v4m20-4v4M9 16h6" />
    <circle cx="8.5" cy="12" r=".6" />
    <circle cx="15.5" cy="12" r=".6" />
  </Base>
);
export const NotesIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="5" y="3" width="15" height="18" rx="3" />
    <path d="M9 3v18M3 7h4m-4 5h4m-4 5h4m5-10h5m-5 4h5" />
  </Base>
);
export const MailIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="m4 7 8 6 8-6" />
  </Base>
);
export const CalendarAppIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M7 3v4m10-4v4M3 10h18m-13 4h1m6 0h1m-8 3h1m6 0h1" />
  </Base>
);
export const ChatIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <path d="M19 14.5a3 3 0 0 0 2-2.8V6a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h2l4 3v-3h3" />
    <path d="M4 9a3 3 0 0 0-2 3v5a3 3 0 0 0 3 3h3l4 2v-4m-4-10h9m-9 3h6" />
  </Base>
);
export const BrowserIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <circle cx="12" cy="12" r="9" />
    <ellipse cx="12" cy="12" rx="4" ry="9" />
    <path d="M3 12h18m-16-5h14M5 17h14" />
  </Base>
);
export const TerminalAppIcon = ({ size }: { size?: number }) => (
  <Base size={size}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M3 8h18m-14 3 3 3-3 3m6 0h4" />
  </Base>
);
