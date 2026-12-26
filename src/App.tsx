import './index.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { requestPersistentStorage } from './db/backup';
import { isRunStateStale } from './core/engine';
import { getLogicalDay } from './core/date';
import { Icon } from './components/Art';
import { readLibrary, type Library } from './components/library';
import HomePage from './pages/HomePage';
import StudySession from './pages/StudySession';
import WordBankPage from './pages/WordBankPage';
import ImportPage from './pages/ImportPage';
import SettingsPage from './pages/SettingsPage';
import type { RunState } from './types';
import './styles/app.css';
import './styles/game.css';

const tabs = ['Home', 'Word Bank', 'Import', 'Settings'] as const;
type Page = (typeof tabs)[number] | 'Backup' | 'Skipped';
const storage = requestPersistentStorage().catch(() => ({ supported: false, persisted: false }));

function useViewport() {
  useLayoutEffect(() => {
    const viewport = document.querySelector('meta[name=viewport]');
    viewport?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
    const meta = Object.entries({
      'theme-color': '#131126',
      'mobile-web-app-capable': 'yes',
      'apple-mobile-web-app-capable': 'yes',
      'apple-mobile-web-app-title': 'Word Dungeon',
      'apple-mobile-web-app-status-bar-style': 'black-translucent',
    }).map(([name, content]) => Object.assign(document.createElement('meta'), { name, content }));
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.href =
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#211e39"/><path fill="#ffcf68" d="M5 26V9h4v4h5V5h4v8h5V9h4v17h-9v-6h-4v6Z"/></svg>',
      );
    document.head.append(...meta, icon);
    const vv = window.visualViewport;
    function resize() {
      if (!vv || vv.scale !== 1) return;
      const root = document.documentElement.style;
      root.setProperty('--visible', vv.height + 'px');
      root.setProperty('--offset', vv.offsetTop + 'px');
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement
      )
        document.activeElement.scrollIntoView({ block: 'nearest' });
    }
    resize();
    vv?.addEventListener('resize', resize);
    vv?.addEventListener('scroll', resize);
    return () => {
      meta.forEach((node) => node.remove());
      icon.remove();
      vv?.removeEventListener('resize', resize);
      vv?.removeEventListener('scroll', resize);
    };
  }, []);
}

export default function App() {
  useViewport();
  const [library, setLibrary] = useState<Library>();
  const [page, setPage] = useState<Page>('Home');
  const [run, setRun] = useState<RunState>();
  const [tag, setTag] = useState('');
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(false);
  const [day, setDay] = useState(() => getLogicalDay());
  const scroll = useRef<HTMLElement>(null);
  async function refresh() {
    const data = await readLibrary();
    setLibrary(data);
    setTag((prev) => (data.tags.includes(prev) ? prev : ''));
  }
  useEffect(() => {
    storage.then(refresh).catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    const resume = () => {
      if (document.hidden) return;
      if (run && isRunStateStale(run)) {
        setRun(undefined);
        refresh().catch(() => setFailed(true));
      }
      setDay(getLogicalDay());
    };
    document.addEventListener('visibilitychange', resume);
    const timer = window.setInterval(resume, 60000);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      clearInterval(timer);
    };
  }, [run]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [page, run]);
  if (failed || !library)
    return (
      <div className="grid h-dvh place-content-center text-center">
        {failed ? (
          <button className="secondary" onClick={() => location.reload()}>
            Local storage unavailable · Retry
          </button>
        ) : (
          <h1>WORD DUNGEON</h1>
        )}
      </div>
    );
  const current = page === 'Backup' ? 'Settings' : page === 'Skipped' ? 'Word Bank' : page;
  return (
    <div className="shell" data-speed={run ? undefined : library.profile.settings.animationSpeed}>
      <main ref={scroll} className="scroll">
        {run ? (
          <StudySession
            library={library}
            initial={run}
            muted={muted}
            exit={async () => {
              await refresh();
              setRun(undefined);
            }}
          />
        ) : page === 'Home' ? (
          <HomePage
            {...{ library, tag, setTag, refresh, day }}
            start={setRun}
            backup={() => setPage('Backup')}
            bank={() => setPage('Word Bank')}
          />
        ) : current === 'Word Bank' ? (
          <WordBankPage key={page} {...{ library, refresh }} skipped={page === 'Skipped'} />
        ) : page === 'Import' ? (
          <ImportPage refresh={refresh} bank={() => setPage('Word Bank')} />
        ) : (
          <SettingsPage
            key={page}
            {...{ library, refresh, muted, setMuted }}
            backupFirst={page === 'Backup'}
            skipped={() => setPage('Skipped')}
          />
        )}
      </main>
      {!run && (
        <nav aria-label="Main">
          {tabs.map((t) => (
            <button
              key={t}
              aria-current={t === current ? 'page' : undefined}
              onClick={() => setPage(t)}
            >
              <Icon name={t} />
              {t}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
