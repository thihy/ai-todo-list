# Changelog

All notable changes to todo-list are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.2] - 2026-11-13

### Added

- **删除任务的撤销提示显示可见倒计时。** 30 秒窗口改成 5 秒，并在提示上显示
  剩余秒数 —— 用户一眼知道还剩多久能撤销，不必抢时间。
- **自动归档支持按分钟配置。** 新增 `archiveAfterMinutes`，默认 60 分钟，
  设为 0 即关闭。扫描周期跟随阈值（最短 1 分钟），分钟级阈值现在真的在
  分钟级生效。

### Changed

- 删除任务的撤销提示只显示任务标题，去掉「任务已移至回收站：「xxx」」这类
  冗余前缀；消息只占一行，超出部分省略（悬停可见全文）。
- 已完成 / 已取消任务行尾的时间标签只显示相对时间（"1 天前"），不再带绝对日期；
  绝对日期移到悬停提示里。

### Fixed

- 自动归档的设置项之前只写在一个从未被引用的旧组件里，UI 上其实无法修改。
  现在设置项位于「设置 → 数据」，旧组件删除。
- 旧配置里按天设置的归档阈值自动换算成分钟（1 天 = 1440 分钟），原意保留。

## [2.0.1] - 2026-11-13

### Changed
