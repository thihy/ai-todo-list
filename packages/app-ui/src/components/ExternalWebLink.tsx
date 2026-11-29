import type { AnchorHTMLAttributes, MouseEvent } from 'react';

export function openExternalWebLink(url: string) {
  void window.todoList.link.openWeb(url).then(result => {
    if (!result.ok) window.alert(result.message ?? '打开网页链接失败');
  }).catch(() => window.alert('打开网页链接失败'));
}

export function ExternalWebLink({ href, children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string }) {
  function open(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (!event.nativeEvent.isTrusted) return;
    openExternalWebLink(href);
  }

  return <a {...props} href={href} target="_blank" rel="noopener noreferrer"
    onClick={open} onAuxClick={event => { if (event.button === 1) open(event); }}>{children}</a>;
}
