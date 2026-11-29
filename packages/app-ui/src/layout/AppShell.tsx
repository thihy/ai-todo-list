import React from 'react';

export interface AppShellProps {
  topbar: React.ReactNode;
  sidebar: React.ReactNode;
  main: React.ReactNode;
  auxiliary?: React.ReactNode;
  statusbar?: React.ReactNode;
  overlays?: React.ReactNode;
  mainClassName?: string;
}

export const AppShell: React.FC<AppShellProps> = ({
  topbar,
  sidebar,
  main,
  auxiliary,
  statusbar,
  overlays,
  mainClassName = '',
}) => (
  <div className="app-shell">
    {topbar}
    <div className="app-body">
      {sidebar}
      <main className={`app-main${mainClassName ? ` ${mainClassName}` : ''}`}>{main}</main>
      {auxiliary}
    </div>
    {statusbar}
    {overlays}
  </div>
);
