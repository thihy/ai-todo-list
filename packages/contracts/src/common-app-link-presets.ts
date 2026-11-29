import type { LinkApplication, LinkParameter, LinkTemplate } from './app-links';
const parameter = (key: string, label: string, required = true): LinkParameter => ({
  key,
  label,
  type: 'text',
  required,
  defaultValue: '',
});
const template = (
  id: string,
  name: string,
  content: string,
  parameters: LinkParameter[],
  description: string,
): LinkTemplate => ({
  id,
  name,
  icon: 'link',
  content,
  parameters,
  description,
  enabled: true,
  version: 1,
});

export const COMMON_APP_LINK_PRESETS: readonly LinkApplication[] = [
  {
    id: 'outlook',
    name: 'Outlook',
    icon: 'mail',
    scheme: 'ms-outlook',
    enabled: true,
    source:
      'https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/RegisteredProtocolHandlers',
    templates: [
      template(
        'outlook-compose',
        '撰写邮件（网页版）',
        'https://outlook.office.com/mail/deeplink/compose?to={to}',
        [parameter('to', '收件人')],
        '通过 Outlook 网页版填写收件人，不会发送邮件；需登录工作或学校账户。',
      ),
      template(
        'outlook-mail',
        '打开邮箱（网页版）',
        'https://outlook.office.com/mail/',
        [],
        '打开 Outlook 网页邮箱；不依赖 Windows 客户端版本。',
      ),
      template(
        'outlook-calendar',
        '打开日历（网页版）',
        'https://outlook.office.com/calendar/',
        [],
        '打开 Outlook 网页日历；需要账户登录。',
      ),
    ],
  },
  {
    id: 'workbuddy',
    name: 'WorkBuddy',
    icon: 'assistant',
    scheme: 'workbuddy',
    enabled: true,
    source: 'https://open.workbuddy.cn/docs/third-party-app',
    templates: [
      template(
        'workbuddy-share',
        '分享到 WorkBuddy（已签名参数）',
        'https://workbuddy.cn/app/open-deeplink?appId={appId}&kid={kid}&message={message}&nonce={nonce}&scene=newTask&timestamp={timestamp}&sig={sig}',
        [
          parameter('appId', '已审核应用 ID'),
          parameter('kid', '密钥标识'),
          parameter('message', '消息 JSON 的 Base64'),
          parameter('nonce', '随机数（32 位十六进制）'),
          parameter('timestamp', '签名时间（Unix 秒）'),
          parameter('sig', '服务端签名（Base64）'),
        ],
        '需要 WorkBuddy 5.8+ 和已审核分享应用，由你的服务端提供真实签名包；链接约 5 分钟有效，不能长期复用。不会自动签名或提交任务。',
      ),
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    icon: 'chat',
    scheme: 'slack',
    enabled: true,
    source: 'https://docs.slack.dev/interactivity/deep-linking/',
    templates: [
      template(
        'slack-channel',
        '打开频道',
        'slack://channel?team={team}&id={channel}',
        [parameter('team', '工作区 ID'), parameter('channel', '频道 ID')],
        '使用真实工作区和频道 ID；当前账号须有访问权限。',
      ),
      template(
        'slack-user',
        '打开用户',
        'slack://user?team={team}&id={user}',
        [parameter('team', '工作区 ID'), parameter('user', '用户 ID')],
        '在指定工作区打开用户资料。',
      ),
    ],
  },
  {
    id: 'telegram',
    name: 'Telegram',
    icon: 'chat',
    scheme: 'tg',
    enabled: true,
    source: 'https://core.telegram.org/api/links',
    templates: [
      template(
        'telegram-user',
        '打开用户或频道',
        'tg://resolve?domain={username}',
        [parameter('username', '公开用户名（不含 @）')],
        '使用真实公开用户名打开会话或频道。',
      ),
      template(
        'telegram-draft',
        '打开会话并填写草稿',
        'tg://resolve?domain={username}&text={text}',
        [parameter('username', '公开用户名（不含 @）'), parameter('text', '草稿内容')],
        '只预填草稿，不发送；需有该会话的写入权限。',
      ),
    ],
  },
];
