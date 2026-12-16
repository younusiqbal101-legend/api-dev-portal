import { ConfigProvider, theme } from 'antd';
import type { ThemeConfig } from 'antd';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** Light / dark theme for the signed-in portal (the header's moon/sun button). Remembered per browser. */
interface ThemeModeCtx {
  dark: boolean;
  toggle: () => void;
}

const STORAGE_KEY = 'portal.theme';
const Ctx = createContext<ThemeModeCtx>({ dark: false, toggle: () => undefined });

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

function initialDark(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark';
  } catch {
    return false;
  }
}

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(initialDark);
  const toggle = useCallback(() => setDark((d) => !d), []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, dark ? 'dark' : 'light');
    } catch {
      /* storage unavailable: the choice just isn't remembered */
    }
  }, [dark]);

  const value = useMemo(() => ({ dark, toggle }), [dark, toggle]);
  return (
    <Ctx.Provider value={value}>
      <ConfigProvider theme={dark ? DARK : LIGHT}>{children}</ConfigProvider>
    </Ctx.Provider>
  );
}

export const useThemeMode = () => useContext(Ctx);
