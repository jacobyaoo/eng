import { tr } from '../i18n';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Art';
import '../styles/sheet.css';

export function Sheet({
  title,
  dismiss,
  children,
}: {
  title: string;
  dismiss: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog ref={ref} aria-labelledby={id} className="sheet" onCancel={dismiss}>
      <header className="row">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon" aria-label={tr('Close')} onClick={dismiss}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </dialog>,
    document.body,
  );
}
