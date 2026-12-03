import { Suspense, lazy, useEffect, useState } from 'react';
import { useEditor } from './store/editorStore';
import { requestPersistence } from './storage/db';
import { HomeScreen } from './ui/home/HomeScreen';
import { ConfirmDialog, Toasts } from './ui/common/Feedback';
import type { Project } from './network/types';

// The editor (with MapLibre) loads on demand so the start screen is fast on slow connections.
const EditorScreen = lazy(() => import('./ui/editor/EditorScreen').then((m) => ({ default: m.EditorScreen })));

export default function App() {
  const [screen, setScreen] = useState<'home' | 'editor'>('home');
  const openProject = useEditor((s) => s.openProject);
  const closeProject = useEditor((s) => s.closeProject);

  useEffect(() => {
    void requestPersistence();
  }, []);

  const open = (p: Project) => {
    openProject(p);
    setScreen('editor');
  };

  return (
    <>
      {screen === 'home' ? (
        <HomeScreen onOpen={open} />
      ) : (
        <Suspense fallback={<div className="grid h-full place-items-center text-[15px] font-semibold text-[#5b616b]">Loading map…</div>}>
          <EditorScreen onExit={() => {
            // Unmount the editor first; its components read the open project until then.
            setScreen('home');
            setTimeout(closeProject, 0);
          }} />
        </Suspense>
      )}
      <Toasts />
      <ConfirmDialog />
    </>
  );
}
