# 配置工具参考

`appLink_save` 接受 `applicationJson` 字符串，示例：

```json
{
  "name": "应用名称",
  "icon": "application",
  "scheme": "vendor-app",
  "enabled": true,
  "source": "厂商官方文档 URL 或用户提供的真实示例来源",
  "templates": [{
    "id": "open-document",
    "name": "打开文档",
    "icon": "doc",
    "description": "说明功能及使用条件",
    "content": "vendor-app://document/{documentId}",
    "parameters": [{ "key": "documentId", "label": "文档编号", "type": "text", "required": true, "defaultValue": "" }],
    "enabled": true,
    "version": 1
  }]
}
```

这是形状示例，不是实际可安装的厂商协议。新建时省略应用 id；更新时必须从 `appLink_list` 取得真实 id，并保留其余模板。版本由存储层决定。预置安装用 `appLink_installPreset`，不需要重新构造 JSON。

参数类型：text、number、path。键与占位符必须一一对应；路径保留目录分隔符，其余内容按参数编码。模板可用应用自身 `scheme://` 或固定 `https://` 主机，主机不能有占位符、用户名密码或自定义端口。HTTPS 不会证明本机已安装应用。图标用 doc、pencil、folder、search、link、code、drawing、book，或校验通过的静态 SVG。界面可从本机应用/程序文件提取图标，保存为受限尺寸的 data:image/png;base64 数据；编辑现有配置时保留这类原图标，不替换成通用图标或外链。

`appLink_preview` / `appLink_linkAdd` 的 `parametersJson` 例：`{"documentId":"真实编号"}`。不要自己拼接编码后的 URL；主进程按已保存模板重新渲染并保留快照。

预置来源：

- Outlook：https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/RegisteredProtocolHandlers
- WorkBuddy：https://open.workbuddy.cn/docs/third-party-app
- Slack：https://docs.slack.dev/interactivity/deep-linking/
- Telegram：https://core.telegram.org/api/links
- Obsidian：https://obsidian.md/help/uri
- Visual Studio Code：https://code.visualstudio.com/docs/configure/command-line

WorkBuddy 需服务端提供 appId、kid、message、nonce、timestamp、sig；场景固定 newTask。message 和 sig 是原始标准 Base64，交给模板统一 URL 编码。私钥不属于模板参数，不保存到应用配置。原始签名包的有效期、审核状态和客户版本由 WorkBuddy 决定。官方文档不同段落出现不一致的签名细节时，使用供应方实际签名服务并验证，不靠猜测实现签名算法。
