import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from './Icons';

/** A panel that slides up from the bottom (centred on a laptop). Escape or a tap outside closes it. Drawn at the page's top
    level, so a card with a blur or a transform around it does not shrink its dark background to the card. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  // Only a tap that starts on the dark background closes it: the finger lifting after the long press that opened it does not
  const downHere = useRef(false);
  return createPortal(
    <div className="sheet-back" onPointerDown={(e) => { downHere.current = e.target === e.currentTarget; }}
      onClick={(e) => { e.stopPropagation(); if (downHere.current && e.target === e.currentTarget) onClose(); downHere.current = false; }}>
      <div className="sheet scroll" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="between" style={{ marginBottom: 12 }}>
          <h2 className="serif" style={{ fontSize: 22 }}>{title}</h2>
          <button className="back" aria-label="Close" onClick={onClose}><IconClose /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Opens a link in a new tab right away (so the browser allows it), then sends that tab where `get` says once it is known. */
export async function openLater(get: () => Promise<string>, fail: (msg: string) => void) {
  const tab = window.open('about:blank', '_blank');
  try {
    const url = await get();
    if (tab) tab.location.href = url; else window.location.href = url;
  } catch (err) {
    tab?.close();
    fail(err instanceof Error ? err.message : 'That link could not be made just now.');
  }
}
