import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export function ImageLightbox({ src, alt = '', onClose }: { src: string; alt?: string; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="图片预览"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <img className="image-lightbox__img" src={src} alt={alt} />
      <button ref={closeButton} type="button" className="image-lightbox__close"
        title="关闭（Esc）" aria-label="关闭" onClick={onClose}>×</button>
    </div>,
    document.body,
  );
}
