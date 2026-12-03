import { useEffect, useRef } from 'react';
import { saveProject } from '../storage/db';
import { useEditor } from '../store/editorStore';

/** Debounced IndexedDB autosave; `saveNow` flushes immediately. */
export function useAutosave(delay = 800) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsub = useEditor.subscribe((s, prev) => {
      if (!s.dirty || s.project === prev.project || !s.project) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), delay);
    });
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      if (timer.current) clearTimeout(timer.current);
      void flush();
    };
  }, [delay]);
}

export async function flush(): Promise<boolean> {
  const s = useEditor.getState();
  if (!s.project) return false;
  try {
    const snapshot = s.project;
    await saveProject(snapshot);
    if (useEditor.getState().project === snapshot) useEditor.getState().markSaved();
    return true;
  } catch (e) {
    useEditor.getState().toast(`Could not save: ${(e as Error).message}`, 'error');
    return false;
  }
}
