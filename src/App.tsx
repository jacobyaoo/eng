import { tr, language, selectLanguage, type Language } from './i18n';
import './index.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { requestPersistentStorage } from './db/backup';
import { isRunStateStale } from './core/engine';
import { getLogicalDay } from './core/date';
import { StudyStats } from './components/StudyStats';
import { Icon, Sprite } from './components/Art';
import { readLibrary, type Library } from './components/library';
import HomePage from './pages/HomePage';
import StudySession from './pages/StudySession';
import WordBankPage from './pages/WordBankPage';
import ImportPage from './pages/ImportPage';
import SettingsPage from './pages/SettingsPage';
import type { RunState } from './types';
import './styles/app.css';
import './styles/game.css';
import './styles/dungeon.css';

const tabs = ['Home', 'Word Bank', 'Import', 'Settings'] as const;
type Page = (typeof tabs)[number] | 'Backup' | 'Skipped' | 'Missed';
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
  const [locale, setLocale] = useState(language);
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.title = tr('Word Dungeon');
  }, [locale]);
  const [library, setLibrary] = useState<Library>();
  const [page, setPage] = useState<Page>('Home');
  const [stats, setStats] = useState(false);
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
  const bankOffset = useRef(0);
  useLayoutEffect(() => {
    const inBank = page === 'Word Bank' || page === 'Skipped' || page === 'Missed';
    if (!inBank) bankOffset.current = 0;
    scroll.current?.scrollTo(0, inBank && !run ? bankOffset.current : 0);
  }, [page, run]);
  if (failed || !library)
    return (
      <div className="grid h-dvh place-content-center text-center">
        {failed ? (
          <button className="secondary" onClick={() => location.reload()}>
            {tr('Local storage unavailable · Retry')}
          </button>
        ) : (
          <h1>{tr('WORD DUNGEON')}</h1>
        )}
      </div>
    );
  const p = library.profile;
  const current =
    page === 'Backup' ? 'Settings' : page === 'Skipped' || page === 'Missed' ? 'Word Bank' : page;
  return (
    <div className="shell" data-speed={run ? undefined : library.profile.settings.animationSpeed}>
      {!run && (
        <header className={'topbar' + (current === 'Home' ? ' on-home' : '')}>
          <div className="player">
            <h1 className="logo mr-auto">
              <Sprite name="sword" />
              {tr('Word')}
              <span>{tr('Dungeon')}</span>
            </h1>
            <button
              className="badge gold streak"
              aria-haspopup="dialog"
              onClick={() => setStats(true)}
              aria-label={p.streak + ' ' + tr('day streak · Study stats')}
            >
              <Sprite name="flame" />
              {p.streak}
            </button>
            <button
              className="badge flex-col"
              aria-haspopup="dialog"
              aria-label={tr('Level') + ' ' + p.level + ' · ' + p.xp + ' ' + tr('XP · Study stats')}
              onClick={() => setStats(true)}
            >
              <span className="flex w-full justify-between gap-3">
                {tr('Lv')} {p.level}
                <span className="gold">{p.xp % 100} / 100 XP</span>
              </span>
              <progress value={p.xp % 100} max="100" aria-label={tr('Level progress')} />
            </button>
          </div>
          <nav aria-label={tr('Main')}>
            {tabs.map((t) => (
              <button
                key={t}
                aria-current={t === current ? 'page' : undefined}
                onClick={() => setPage(t)}
              >
                <Icon name={t} />
                {tr(t)}
              </button>
            ))}
          </nav>
        </header>
      )}
      <main ref={scroll} className="scroll">
        {current === 'Word Bank' && (
          <div hidden={!!run}>
            <WordBankPage
              key={page}
              {...{ library, refresh, day }}
              start={(next) => {
                bankOffset.current = scroll.current?.scrollTop ?? 0;
                setRun(next);
              }}
              skipped={page === 'Skipped'}
              recentMisses={page === 'Missed'}
            />
          </div>
        )}
        {run ? (
          <StudySession
            library={library}
            initial={run}
            returnLabel={current === 'Word Bank' ? tr('BACK TO WORD BANK') : tr('BACK HOME')}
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
            openStats={() => setStats(true)}
            openImport={() => setPage('Import')}
            backup={() => setPage('Backup')}
            bank={() => setPage('Word Bank')}
          />
        ) : current === 'Word Bank' ? null : page === 'Import' ? (
          <ImportPage words={library.words} refresh={refresh} bank={() => setPage('Word Bank')} />
        ) : (
          <SettingsPage
            language={locale}
            onLanguageChange={(value: Language) => {
              selectLanguage(value);
              setLocale(value);
            }}
            key={page}
            {...{ library, refresh, muted, setMuted }}
            backupFirst={page === 'Backup'}
            skipped={() => setPage('Skipped')}
          />
        )}
      </main>
      {stats && (
        <StudyStats
          library={library}
          day={day}
          dismiss={() => setStats(false)}
          openMissed={() => {
            setStats(false);
            setPage('Missed');
          }}
        />
      )}
    </div>
  );
}
