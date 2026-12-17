import { useThemeMode } from '../theme/ThemeMode';
import './AppLayout.css';

/** While the sign-in is checked: the shell's outline in grey with a spinner, as the Cloud console shows while it loads. */
export default function ShellSkeleton() {
  const { dark } = useThemeMode();
  return (
    <div className={`shell shell-skeleton ${dark ? 'dark-mode' : ''}`} aria-busy="true" role="status" aria-label="Loading the portal">
      <header className="shell-header">
        <div className="header-left">
          <span className="sk sk-circle" />
          <span className="sk sk-pill" style={{ width: 172 }} />
        </div>
        <span className="sk sk-search" />
        <div className="top-right">
          <span className="sk sk-circle" />
          <span className="sk sk-circle" />
          <span className="sk sk-circle" />
        </div>
      </header>
      <aside className="sidebar" aria-hidden>
        {[120, 150, 110, 0, 90, 140, 130, 0, 160, 100].map((w, i) => (w ? <span key={i} className="sk sk-line" style={{ width: w }} /> : <span key={i} className="sk-gap" />))}
      </aside>
      <main className="shell-main">
        <span className="sk-spinner" />
      </main>
    </div>
  );
}
