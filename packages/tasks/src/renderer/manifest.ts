import type { RendererContributionManifest } from '@ai-todo/contracts';

export const taskPaneIds = {
  taskList: 'renderer-task-list',
  taskDetail: 'renderer-task-detail',
  stats: 'renderer-stats',
} as const;

export const taskRendererManifests = [
  {
    pluginId: 'core-task-workspace',
    pushEvents: [
      { name: 'app:todo-created' },
      { name: 'app:tags-changed' },
      { name: 'app:data-changed' },
    ],
    panes: [
      {
        id: taskPaneIds.taskList,
        route: '/list',
        title: '任务列表',
        slot: 'primary',
        order: 10,
        lazyLoadKey: 'current/task-list',
      },
      {
        id: taskPaneIds.taskDetail,
        route: '/todo',
        title: '任务详情',
        slot: 'detail',
        order: 20,
        lazyLoadKey: 'current/task-detail',
      },
    ],
  },
  {
    pluginId: 'core-stats',
    panes: [
      {
        id: taskPaneIds.stats,
        route: '/stats',
        title: '统计',
        slot: 'primary',
        order: 10,
        lazyLoadKey: 'current/stats',
      },
    ],
  },
] as const satisfies readonly RendererContributionManifest[];
