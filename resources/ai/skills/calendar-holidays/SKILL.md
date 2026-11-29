---
name: calendar-holidays
description: 查询某个国家或地区的节假日、调休和补班安排，并按用户要求导入任务日历。
---

# 节假日日历

1. 确定国家或地区和年份。用户说「今年」时使用对话中的本地年份。关键信息不明确时询问。
2. 用 calendar_lookupHolidays 在线查询全国公共假日。地区假日或补班日期使用 web_fetch 查阅适用的官方公告。仅采用来源明确列出的日期。
3. 用户明确要求导入时，调用 calendar_importHolidays。按来源分别传 source 和 entriesJson。每项包含 date（YYYY-MM-DD）、working（是否为工作日）和可选的 label（一条 2 到 4 字的简短备注）。放假传 false，补班传 true。
4. 按工具实际结果说明写入数量、跳过的手动设置和数据来源。只查询时直接回答。
