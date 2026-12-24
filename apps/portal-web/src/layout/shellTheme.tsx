import { ConfigProvider, type ThemeConfig } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useThemeMode } from '../theme/ThemeMode';

/** Sizes of the console-style shell: top bar, side menu, icon rail and the gap around the page panel. */
export const SHELL = { headerH: 52, sideW: 267, railW: 64, gap: 8 } as const;

/** Phones and tablets get the side menu as a drawer; phones also fold the search into an icon. */
export const SMALL_SCREEN = '(max-width: 900px)';
export const PHONE = '(max-width: 640px)';

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

/** The window's size, kept current on resize (Ant Design offers breakpoints only, not the size itself). */
export function useViewport() {
  const read = () => ({ vw: window.innerWidth, vh: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize(read());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

/* Google Cloud console look: the blue-grey frame (#f0f5fe) holds the top bar and the side menu, the page sits in a rounded panel.
   The side menu as in the Apigee console: slate text and icons, the open page in a soft blue fill with a slate bar on the
   menu's left edge, grey on hover; rows run from the left edge and are rounded on the right (AppLayout.css). */
const PALETTE = {
  light: { frame: '#f0f5fe', ink: '#444746', head: '#1b2e5d', product: '#1f3760', toggle: '#545f72', hover: 'rgba(68,71,70,0.08)', press: 'rgba(68,71,70,0.12)', sel: '#dae5f7', selInk: '#314f9b', line: '#dfe5f1',
    navInk: '#475569', navIcon: '#545f72', navHover: '#e9eef7', navSel: '#dbedfc', navBar: '#545f72' },
  dark: { frame: '#111a2e', ink: '#c4c7c5', head: '#e2e8f0', product: '#d3e3fd', toggle: '#9aa3b5', hover: 'rgba(226,232,240,0.08)', press: 'rgba(226,232,240,0.14)', sel: '#2a3d6b', selInk: '#a8c0f5', line: '#243047',
    navInk: '#c4c7c5', navIcon: '#aab3c3', navHover: 'rgba(226,232,240,0.08)', navSel: '#22375c', navBar: '#9aa3b5' },
};

export function useShellPalette() {
  const { dark } = useThemeMode();
  return dark ? PALETTE.dark : PALETTE.light;
}

/** Layout and Menu tokens of the shell only (pages keep the app-wide theme). */
export function ShellTheme({ children }: { children: ReactNode }) {
  const c = useShellPalette();
  const shellTheme: ThemeConfig = {
    components: {
      Layout: {
        bodyBg: c.frame, headerBg: c.frame, siderBg: c.frame, lightSiderBg: c.frame,
        headerHeight: SHELL.headerH, headerPadding: '0 12px 0 4px', headerColor: c.ink,
      },
      Menu: {
        itemBg: 'transparent', subMenuItemBg: 'transparent', popupBg: c.frame,
        itemColor: c.navInk, itemHoverColor: c.navInk, itemHoverBg: c.navHover, itemActiveBg: c.press,
        itemSelectedBg: c.navSel, itemSelectedColor: c.navInk, subMenuItemSelectedColor: c.navInk,
        itemHeight: 36, itemMarginBlock: 0, itemMarginInline: 0, itemBorderRadius: 12, itemPaddingInline: 4, iconSize: 20, collapsedIconSize: 20,
        collapsedWidth: SHELL.railW, activeBarBorderWidth: 0, activeBarWidth: 0,
      },
    },
  };
  return <ConfigProvider theme={shellTheme}>{children}</ConfigProvider>;
}
