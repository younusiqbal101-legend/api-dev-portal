import { ConfigProvider, theme } from 'antd';
import type { ThemeConfig } from 'antd';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** Colour theme of the signed-in portal, as in the Cloud console: Light, Dark or Same as device (follows the operating
 *  system and changes with it). Chosen under Settings and utilities → Appearance; remembered per browser. */
export type ThemeChoice = 'light' | 'dark' | 'system';
interface ThemeModeCtx {
  dark: boolean;
  mode: ThemeChoice;
  setMode: (m: ThemeChoice) => void;
  toggle: () => void;
}

const STORAGE_KEY = 'portal.theme';
const Ctx = createContext<ThemeModeCtx>({ dark: false, mode: 'system', setMode: () => undefined, toggle: () => undefined });
const darkQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** Inter is bundled with the app (@fontsource-variable/inter), so the portal looks the same on every machine. */
export const FONT_FAMILY = '"Inter Variable", Inter, "Segoe UI", Roboto, Arial, sans-serif';

/* Google Cloud console–style palette, shared with the app shell (layout/AppLayout.css). */
const LIGHT: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: '#0b57d0',
    colorLink: '#0b57d0',
    colorBgLayout: '#ffffff',
    borderRadius: 8,
    fontFamily: FONT_FAMILY,
  },
  components: {
    Button: { borderRadius: 999, borderRadiusLG: 999, borderRadiusSM: 999, fontWeight: 500 },
    Card: { borderRadiusLG: 14 },
    Table: { headerBg: '#e5ecf6', headerColor: '#001f5b' },
  },
};

const DARK: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#4c8df6',
    colorLink: '#8ab4f8',
    colorBgLayout: '#0f1729',
    colorBgContainer: '#16203a',
    colorBgElevated: '#1c2846',
    colorBorder: '#2e3d63',
    colorBorderSecondary: '#243047',
    borderRadius: 8,
    fontFamily: FONT_FAMILY,
  },
  components: {
    Button: { borderRadius: 999, borderRadiusLG: 999, borderRadiusSM: 999, fontWeight: 500 },
    Card: { borderRadiusLG: 14 },
    Table: { headerBg: '#1a2540', headerColor: '#e2e8f0' },
  },
};

function initialMode(): ThemeChoice {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'dark' || v === 'light' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeChoice>(initialMode);
  const [systemDark, setSystemDark] = useState(() => !!darkQuery()?.matches);

  // Same as device: follow the operating system, also when it changes while the portal is open.
  useEffect(() => {
    const q = darkQuery();
    if (!q) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
  }, []);

  const setMode = useCallback((m: ThemeChoice) => {
    setModeState(m);
    try {
      localStorage.setItem(STORAGE_KEY, m);
    } catch {
      /* storage unavailable: the choice just isn't remembered */
    }
  }, []);
  const dark = mode === 'dark' || (mode === 'system' && systemDark);
  const toggle = useCallback(() => setMode(dark ? 'light' : 'dark'), [dark, setMode]);

  const value = useMemo(() => ({ dark, mode, setMode, toggle }), [dark, mode, setMode, toggle]);
  return (
    <Ctx.Provider value={value}>
      <ConfigProvider theme={dark ? DARK : LIGHT}>{children}</ConfigProvider>
    </Ctx.Provider>
  );
}

export const useThemeMode = () => useContext(Ctx);
