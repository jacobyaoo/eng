import { useEffect, type RefObject } from 'react';
import type { GeneratedQuestion } from '../core/questions';

interface Options {
  busy: boolean;
  question: GeneratedQuestion;
  input: RefObject<HTMLInputElement>;
  next?: () => void;
  submit: (value: string) => void;
  listen?: () => void;
  hint?: () => void;
  leave: () => void;
}

/** Ignore native controls, IMEs and game dialogs. A held key cannot grade a second card. */
export function useStudyKeys({
  busy,
  question: q,
  input,
  next,
  submit,
  listen,
  hint,
  leave,
}: Options) {
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (
        busy ||
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.isComposing ||
        e.keyCode === 229 ||
        document.querySelector('dialog[open]')
      )
        return;
      const target = e.target;
      if (e.repeat) {
        if (e.key === 'Enter') e.preventDefault();
        return;
      }
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input,textarea,select'))
      ) {
        if (e.key === 'Escape') {
          e.preventDefault();
          target.blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        leave();
        return;
      }
      if (
        target instanceof HTMLElement &&
        target.closest('a,summary,button,[role="button"]') &&
        (e.key === 'Enter' || e.key === ' ')
      )
        return;
      if (e.key === 'Enter') {
        if (next) {
          e.preventDefault();
          next();
        } else if (q.mode === 'preview') {
          e.preventDefault();
          submit('');
        } else if (input.current) {
          e.preventDefault();
          input.current.focus();
        }
      } else if (e.key === ' ' && listen) {
        e.preventDefault();
        listen();
      } else if (e.key.toLowerCase() === 'h' && hint) {
        e.preventDefault();
        hint();
      } else if (!next && q.mode === 'mcq' && /^[1-4a-d]$/i.test(e.key)) {
        const i = 'abcd'.includes(e.key.toLowerCase())
          ? 'abcd'.indexOf(e.key.toLowerCase())
          : Number(e.key) - 1;
        if (q.options[i]) {
          e.preventDefault();
          submit(q.options[i].wordId);
        }
      }
    }
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [busy, q, input, next, submit, listen, hint, leave]);
}
