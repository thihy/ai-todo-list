import React, { useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useAnchoredMenu } from '../../hooks/useAnchoredMenu';

export function LinkMenuPopup({ anchor, onClose, children }: {
  anchor: RefObject<HTMLDivElement>;
  onClose: () => void;
  children: React.ReactNode;
}): React.ReactPortal {
  const menu = useRef<HTMLDivElement>(null);
  const position = useAnchoredMenu(true, anchor, menu);
  useLayoutEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, []);
  return createPortal(
    <>
      <div className="al-menu-dismiss link-menu-dismiss" aria-hidden="true" onClick={onClose} />
      <div ref={menu} className="al-dropdown link-menu-popup" role="menu" style={position}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
            anchor.current?.querySelector('button')?.focus();
          }
        }}>
        {children}
      </div>
    </>,
    document.body,
  );
}
