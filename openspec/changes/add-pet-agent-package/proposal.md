# Proposal

## Why

桌宠需要持续对话、承接长期工作并跟进交付。独立的 `pet-agent` package 将这套能力与角色素材、Electron 界面、待办数据和模型 SDK 分离，借鉴 dsh-superagent-prototype 的领域思想，而不搬入其 GitHub/飞书部署和 DSH 宿主。

## What Changes

- 新增可独立构建、测试和打包的 TypeScript package `pet-agent`，初始位于 `packages/pet-agent`。
- 提供对话输入、授权工作记录、执行派工、后续消息路由、结构化报告、取消与恢复机制。
- 通过宿主注入会话、执行器、存储、消息投递及业务工具；主会话保持可对话，长工作异步执行。
- 提供可选 Pi 适配入口；桌宠外观由宿主选择，同一主 Agent 不因切换猫狗而丢失状态。
- 交付 package 和无界面示例，并依用户追加的完整目标接入猫狗桌宠对话。用户 Todo 与 Agent 工作记录保持独立。

## Capabilities

### New Capabilities

- `pet-agent`: 独立主 Agent 包及可恢复的长期工作协调契约。
- `pet-dialogue`: 基于已有猫狗素材的透明桌宠、持续对话和执行工作交互。

### Modified Capabilities

无。增加桌宠入口，保留现有应用的 AI 入口。

## Impact

新增独立 package、测试、适配器和示例，后续通过公开 API 接入桌宠。核心不依赖 Electron、React、DSH、待办数据库或宠物媒体；Pi 仅在可选适配层使用。原型为 MIT 授权，若复用源码须保留相应声明。
