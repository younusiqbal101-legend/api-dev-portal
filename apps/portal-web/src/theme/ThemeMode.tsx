import { ConfigProvider, Empty, theme } from 'antd';
import type { ThemeConfig } from 'antd';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EmptyState } from '../components/feedback';

/** Empty tables everywhere show the portal's empty state instead of Ant Design's grey "No data" box. */
const renderEmpty = (component?: string) =>
  component === 'Table' ? <EmptyState compact title="Nothing here yet" /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />;

/** Required fields show the mark after the label ("Revision *"), as in the Cloud console. */
const requiredMark = (label: ReactNode, { required }: { required: boolean }) => (
  <>
    {label}
    {required && <span className="req-mark" aria-hidden>*</span>}
  </>
);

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

/** Google Sans (the Google Cloud console's font, open source since 2025) is bundled with the app
 *  (@fontsource-variable/google-sans-flex), so the portal looks the same on every machine. */
export const FONT_FAMILY = '"Google Sans Flex Variable", "Google Sans", "Segoe UI", Roboto, Arial, sans-serif';

/* Google Cloud console–style palette, shared with the app shell (layout/AppLayout.css): periwinkle primary (#496cc3),
   navy links and outlined-button ink (#314f9b), rounded-rectangle buttons (radius 12 on 36 px), pill tags, outlined fields with the label on the border
   (global.css), and soft blue pop-ups (#f0f5fe) whose selected option carries a bar on the left. */
/** Room above and below the rows of a Dropdown menu (pass as `menu.style`): the Dropdown token pads all four sides alike. */
export const MENU_STYLE = { padding: '6px 0' } as const;
/** Select-type pop-ups: option rows run edge to edge with 6 px above and below. Set for every Select by the ConfigProvider;
 *  AutoComplete has no ConfigProvider entry, so pass it as its `styles`. */
/* Defaults for every instance of a component (ConfigProvider), instead of CSS on Ant Design's class names:
   buttons get the console's slight letter spacing (no token for it); a Space and its items never get wider than the page
   (a long filter strip wraps or shrinks instead of pushing the page sideways); a status strip (Segmented) with many options
   scrolls sideways within the page. */
const BUTTON = { style: { letterSpacing: '0.1px' } };
const SPACE = { style: { maxWidth: '100%' }, styles: { item: { maxWidth: '100%', minWidth: 0 } } };
const SEGMENTED = { style: { maxWidth: '100%', overflowX: 'auto', scrollbarWidth: 'thin' } } as const;

export const POPUP_STYLES = { popup: { root: { padding: '6px 0' } } };

const SHARED_COMPONENTS = (c: { ink: string; link: string; line: string; lineStrong: string; pop: string; popHover: string; popSel: string; popSelInk: string; head: string; headInk: string; hoverBg: string; tagBg: string; track: string; segSel: string; disBg: string; disLine: string; disInk: string}): ThemeConfig['components'] => ({
  Button: {
    borderRadius: 12, borderRadiusLG: 14, borderRadiusSM: 8, fontWeight: 500, controlHeight: 36,
    paddingInline: 16, paddingInlineSM: 10, defaultColor: c.link, defaultBorderColor: c.line, defaultHoverBg: c.hoverBg,
    defaultHoverColor: c.link, defaultHoverBorderColor: c.lineStrong, defaultActiveBg: c.popHover,
    primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none',
    // Disabled = white (dark: clear) with a faint border and grey text, not a grey block, so it reads as "not now"
    colorBgContainerDisabled: c.disBg, borderColorDisabled: c.disLine, colorTextDisabled: c.disInk,
  },
  Card: { borderRadiusLG: 14 },
  Table: { headerBg: c.head, headerColor: c.headInk, headerSplitColor: 'transparent', cellPaddingInline: 12 },
  Input: { controlHeight: 36, activeShadow: 'none', errorActiveShadow: 'none', warningActiveShadow: 'none', colorBorder: c.lineStrong },
  InputNumber: { controlHeight: 36, activeShadow: 'none', errorActiveShadow: 'none', warningActiveShadow: 'none', colorBorder: c.lineStrong },
  DatePicker: { controlHeight: 36, activeShadow: 'none', errorActiveShadow: 'none', warningActiveShadow: 'none', colorBorder: c.lineStrong, colorBgElevated: c.pop, borderRadiusLG: 12 },
  Select: {
    controlHeight: 36, colorBorder: c.lineStrong, activeOutlineColor: 'transparent', colorBgElevated: c.pop, borderRadiusLG: 12,
    optionHeight: 40, optionPadding: '9px 16px', optionActiveBg: c.popHover, optionSelectedBg: c.popSel,
    optionSelectedColor: c.popSelInk, optionSelectedFontWeight: 500, multipleItemBg: c.popSel,
  },
  Cascader: { colorBgElevated: c.pop, optionSelectedBg: c.popSel },
  TreeSelect: { colorBgElevated: c.pop },
  // Menus as in the console: rows run edge to edge (square rows, 16 px text inset); the menu's 6 px top/bottom room is MENU_STYLE
  Dropdown: { colorBgElevated: c.pop, controlItemBgHover: c.popHover, controlItemBgActive: c.popSel, borderRadiusLG: 12, paddingBlock: 9, borderRadiusSM: 0, controlPaddingHorizontal: 16 },
  Popover: { colorBgElevated: c.pop, borderRadiusLG: 16 },
  Modal: { borderRadiusLG: 20 },
  Pagination: { borderRadius: 999 },
  // Tags are pills; their text inset and the darker outline of plain tags: global.css
  Tag: { borderRadiusSM: 999, defaultBg: c.tagBg, defaultColor: c.ink },
  Segmented: { borderRadius: 999, borderRadiusSM: 999, borderRadiusLG: 999, borderRadiusXS: 999, trackBg: c.track, itemSelectedBg: c.segSel, itemSelectedColor: c.link, itemColor: c.ink },
  Radio: { borderRadius: 999 },
  Tabs: { horizontalItemGutter: 22, inkBarColor: c.link, itemSelectedColor: c.link, itemActiveColor: c.link, itemHoverColor: c.link },
});

const LIGHT: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: '#496cc3',
    colorInfo: '#496cc3',
    colorLink: '#314f9b',
    colorLinkHover: '#496cc3',
    colorTextHeading: '#1b2e5d',
    colorBgLayout: '#ffffff',
    colorBorder: '#c5cde3',
    borderRadius: 8,
    boxShadowSecondary: '0 4px 16px rgb(27 46 93 / 0.18), 0 1px 3px rgb(27 46 93 / 0.12)', // pop-ups: menus, selects, popovers
    fontFamily: FONT_FAMILY,
  },
  components: SHARED_COMPONENTS({
    ink: '#1b2e5d', link: '#314f9b', line: '#b7c3e0', lineStrong: '#8496c1', pop: '#f0f5fe', popHover: '#e3ebf8',
    popSel: '#dae5f7', popSelInk: '#174ea6', head: '#e9eef6', headInk: '#1b2e5d', hoverBg: '#eef2fb', tagBg: '#ffffff', track: '#e3e9f4', segSel: '#ffffff', disBg: '#ffffff', disLine: '#e1e5ee', disInk: '#a3a9b6',
  }),
};

const DARK: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#5a7ed4',
    colorInfo: '#5a7ed4',
    colorLink: '#a8c0f5',
    colorLinkHover: '#c6d6fa',
    colorTextHeading: '#e2e8f0',
    colorBgLayout: '#0f1729',
    colorBgContainer: '#16203a',
    colorBgElevated: '#1c2846',
    colorBorder: '#34456e',
    colorBorderSecondary: '#243047',
    borderRadius: 8,
    boxShadowSecondary: '0 4px 16px rgb(27 46 93 / 0.18), 0 1px 3px rgb(27 46 93 / 0.12)', // pop-ups: menus, selects, popovers
    fontFamily: FONT_FAMILY,
  },
  components: SHARED_COMPONENTS({
    ink: '#e2e8f0', link: '#a8c0f5', line: '#3a4c78', lineStrong: '#53669a', pop: '#1c2846', popHover: '#24345a',
    popSel: '#2a3d6b', popSelInk: '#c6d6fa', head: '#1a2540', headInk: '#e2e8f0', hoverBg: '#1e2a4a', tagBg: 'transparent', track: '#111a2e', segSel: '#2a3d6b', disBg: 'transparent', disLine: '#2a3654', disInk: '#5f6b85',
  }),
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
  // Drawers, modals and pop-ups render outside the shell: mark the theme on the root element for their styles too.
  useEffect(() => {
    document.documentElement.classList.toggle('theme-dark', dark);
  }, [dark]);

  const value = useMemo(() => ({ dark, mode, setMode, toggle }), [dark, mode, setMode, toggle]);
  return (
    <Ctx.Provider value={value}>
      <ConfigProvider theme={dark ? DARK : LIGHT} renderEmpty={renderEmpty} form={{ requiredMark }} select={{ showSearch: true, styles: POPUP_STYLES }} popover={{ styles: { body: { padding: '16px 18px' } } }}
        button={BUTTON} space={SPACE} segmented={SEGMENTED}>{children}</ConfigProvider>
    </Ctx.Provider>
  );
}

export const useThemeMode = () => useContext(Ctx);
