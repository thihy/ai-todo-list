import React from 'react';

export const TaskListPanel: React.FC<{
  width: number;
  children: React.ReactNode;
}> = ({ width, children }) => (
  <aside className="task-list-panel" aria-label="任务列表" style={{ width }}>
    <div className="task-list-panel__body">{children}</div>
  </aside>
);
