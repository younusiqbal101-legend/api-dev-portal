import {
  AutoComplete, Avatar, Breadcrumb, Button, ConfigProvider, Divider, Drawer, Dropdown, Flex, Input, Layout, List, Menu, Modal, Popover, Tag, Tooltip,
  Typography, theme, type ButtonProps, type GetRef, type MenuProps, type TooltipProps,
} from 'antd';
import {
  AlertCircle, Bell, BookOpen, Check, CheckCheck, CheckCircle2, History, Info, Keyboard, Menu as MenuIcon, MoreVertical, Palette, PanelLeft,
  PanelLeftClose, PanelLeftOpen, Search, Server, Star,
} from 'lucide-react';
import { forwardRef, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api';
import { fmtDate } from '../components/common';
import { ListSkeleton } from '../components/feedback';
import { MENU_STYLE, POPUP_STYLES, useThemeMode } from '../theme/ThemeMode';
import { track } from '../analytics/track';
import { useNotificationStream } from './useNotificationStream';
import { BRAND } from '../brand/brand';
import { BrandMark } from '../brand/BrandMark';
import { ProductMark } from '../brand/ProductMark';
import * as NI from './navIcons';
import { ago } from '../components/journey/journeyFormat';
import AppearanceDialog from './AppearanceDialog';
import ShortcutsDialog from './ShortcutsDialog';
import Snackbar from './Snackbar';
import { hint, readDisabledShortcuts, useKeyboardShortcuts, writeDisabledShortcuts, type ShortcutId } from './shortcuts';
import { SHELL, ShellTheme, useScreen, useShellPalette, useViewport } from './shellTheme';
import type { Role } from '../types';
import './AppLayout.css';

interface NavItem { key: string; label: string; icon: NI.NavIcon; roles?: Role[] }
interface NavGroup { label: string; items: NavItem[] }

const NAV: NavGroup[] = [
  { label: 'Discover', items: [
    { key: '/', label: 'Dashboard', icon: NI.Dashboard },
    { key: '/lifecycle', label: 'API Lifecycle', icon: NI.AccountTree, roles: ['DESIGNER', 'APPROVER', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
    { key: '/inventory', label: 'API Inventory & Versions', icon: NI.Inventory2, roles: ['PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'OPS', 'DATA', 'SECURITY', 'TESTER', 'PUBLISHER'] },
    { key: '/catalog', label: 'API Catalog', icon: NI.LibraryBooks },
    { key: '/guidelines', label: 'Guidelines & Rules', icon: NI.Gavel },
  ] },
  { label: 'Design governance', items: [
    { key: '/yaml-generator', label: 'YAML Generator', icon: NI.WandStars, roles: ['DESIGNER'] },
    { key: '/designs', label: 'API Designs', icon: NI.Description, roles: ['DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DATA'] },
    { key: '/publishing', label: 'API Publishing', icon: NI.Publish, roles: ['DESIGNER', 'PUBLISHER'] },
    { key: '/design-governance', label: 'Design Standards & Waivers', icon: NI.Straighten, roles: ['DESIGNER', 'APPROVER', 'ARCHITECT', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'OPS'] },
  ] },
  { label: 'Development governance', items: [
    { key: '/dev-requests', label: 'Development Requests', icon: NI.Code, roles: ['DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER'] },
    { key: '/testing', label: 'Testing & Quality', icon: NI.Science, roles: ['TESTER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DESIGNER', 'APPROVER', 'OPS', 'PRODUCT_OWNER', 'ARCHITECT', 'DATA'] },
    { key: '/patterns', label: 'Mediation Patterns', icon: NI.Extension, roles: ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'SECURITY', 'DATA', 'OPS', 'DESIGNER', 'APPROVER', 'PRODUCT_OWNER'] },
  ] },
  { label: 'Error framework', items: [
    { key: '/errors', label: 'Error Catalogue', icon: NI.Warning, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'OPS', 'ARCHITECT'] },
    { key: '/error-deployments', label: 'Error Deployments', icon: NI.RocketLaunch, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
    { key: '/errors/tasks', label: 'Task Tracking', icon: NI.Checklist, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
    { key: '/error-systems', label: 'Error Systems', icon: NI.Hub, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
  ] },
  { label: 'Traffic & consumption', items: [
    { key: '/traffic/consumers', label: 'Consumer Limits', icon: NI.Speed, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/proxies', label: 'Proxy Limits', icon: NI.Tune, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/deployments', label: 'Traffic Deployments', icon: NI.CloudUpload, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/tiers', label: 'Tiers', icon: NI.Layers },
  ] },
  { label: 'Security', items: [
    { key: '/security', label: 'Security Profiles', icon: NI.Shield, roles: ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'] },
    { key: '/security/exceptions', label: 'Security Exceptions', icon: NI.GppMaybe, roles: ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'] },
    { key: '/security/sql-injection', label: 'SQL Injection', icon: NI.GppBad, roles: ['DEVELOPER', 'REVIEWER', 'SECURITY', 'ARCHITECT', 'OPS', 'TESTER', 'APPROVER', 'PRODUCT_OWNER'] },
  ] },
  { label: 'Data governance', items: [
    { key: '/data', label: 'Data Governance', icon: NI.Database, roles: ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
    { key: '/data/catalogue', label: 'Field Catalogue', icon: NI.Bookmarks, roles: ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
  ] },
  { label: 'Observability', items: [
    { key: '/observability', label: 'Observability', icon: NI.Monitoring, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'PUBLISHER'] },
  ] },
  { label: 'Configuration & environments', items: [
    { key: '/config/environments', label: 'Environments', icon: NI.DeployedCode, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/apis', label: 'API Configuration', icon: NI.Settings, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/drift', label: 'Drift Check', icon: NI.CompareArrows, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/secrets', label: 'Secrets', icon: NI.Key, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/kvm-config', label: 'KVM Configuration', icon: NI.Tune, roles: ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'] },
    { key: '/kvm-config/deployments', label: 'KVM Deployments', icon: NI.CloudUpload, roles: ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'] },
  ] },
  { label: 'Releases', items: [
    { key: '/releases', label: 'Releases', icon: NI.Package2, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
    { key: '/releases/requests', label: 'Release Requests', icon: NI.Merge, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
    { key: '/releases/policy', label: 'Release Policy', icon: NI.Policy, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
  ] },
  { label: 'Consumers', items: [
    { key: '/onboarding', label: 'Onboarding', icon: NI.PersonAdd },
    { key: '/my-apps', label: 'My Apps & Sandbox', icon: NI.Apps },
    { key: '/consumer-requests', label: 'Quota & Certificate Requests', icon: NI.SwapHoriz },
    { key: '/traffic/my-limits', label: 'My Limits', icon: NI.Speed, roles: ['CONSUMER'] },
    { key: '/usage', label: 'App Usage', icon: NI.BarChart, roles: ['CONSUMER', 'PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
  ] },
  { label: 'Administration', items: [
    { key: '/admin/rulesets', label: 'Governance Rulesets', icon: NI.VerifiedUser, roles: ['ARCHITECT', 'APPROVER', 'SECURITY'] },
    { key: '/admin/templates', label: 'Doc Templates', icon: NI.FileCopy, roles: ['APPROVER'] },
    { key: '/admin/users', label: 'Users & Roles', icon: NI.Group, roles: ['ADMIN'] },
    { key: '/admin/integrations', label: 'Integration Health', icon: NI.Dns, roles: ['ADMIN'] },
    { key: '/admin/analytics', label: 'Portal Analytics', icon: NI.BarChart, roles: ['ADMIN'] },
    { key: '/admin/audit', label: 'Audit Log', icon: NI.History, roles: ['ADMIN', 'SECURITY'] },
  ] },
];

const COLLAPSED_KEY = 'portal.sidebarCollapsed';
const PINS_KEY = 'portal.pinnedPages'; // favorites (kept under the old key so earlier pins carry over)
const TOOLTIP_COLOR = '#1f3a7a';
const RECENT_KEY = 'portal.recentPages';
const FOLDED_KEY = 'portal.foldedNavGroups';

/** Icon colour of a notification from its title: done (green), problem (red) or information (blue). "Error" alone is not a
 *  problem: the error framework sends titles such as "Errors deployed to eval"; its failures say "failed". */
const notificationTone = (title: string): 'ok' | 'bad' | 'info' =>
  /reject|fail|revok|expir|denied|changes requested/i.test(title) ? 'bad'
    : /approv|live|deploy|publish|active|success|complete|issued|cleared|merged/i.test(title) ? 'ok' : 'info';

/** Name tooltip for icon buttons, as in the Cloud console: navy, no arrow, after a short delay. `off` hides it (e.g. while its
 *  menu is open). Extra props and the ref are passed on, so it also works as the trigger child of a Dropdown or Popover. */
type TipProps = { title: ReactNode; children: ReactElement; placement?: TooltipProps['placement']; off?: boolean } & Omit<TooltipProps, 'title' | 'children' | 'placement'>;
const Tip = forwardRef<unknown, TipProps>(function Tip({ title, children, placement = 'bottom', off, open, ...rest }, ref) {
  return (
    <Tooltip {...rest} ref={ref as never} title={title} color={TOOLTIP_COLOR} placement={placement} arrow={false} mouseEnterDelay={0.3}
      styles={{ body: { minHeight: 0, padding: '5px 9px', borderRadius: 4, fontSize: 13, lineHeight: '18px' } }} open={off ? false : open}>
      {children}
    </Tooltip>
  );
});

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
const writeList = (key: string, list: string[]) => {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage unavailable */ }
};

function initials(name?: string) {
  return (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
}

/** "/designs/<id>/edit" → API Designs › Details › Edit (detail pages only). */
const SEGMENT_LABEL: Record<string, string> = { new: 'New', edit: 'Edit' };

/** Keeps a click or key press inside a menu row's own control (the "⋮" button and its pop-up menu) from also opening the row. */
const stop = (e: SyntheticEvent) => e.stopPropagation();
/** A click the portal handles itself; with Ctrl / ⌘ / Shift / Alt or another button the browser opens the link (new tab / window). */
const plainClick = (e: { button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }) =>
  (e.button ?? 0) === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
/** Menu rows are real links (right-click "Open link in new tab", the address in the corner on hover); a plain click is left to the Menu. */
const leaveToMenu = (e: ReactMouseEvent) => { if (plainClick(e)) e.preventDefault(); };

interface SearchHit { key: string; label: string; hint?: string; to: string; icon: NI.NavIcon }
type MenuName = 'notifications' | 'utilities' | 'profile';

/** Unread notifications in the top bar: the count in a green ring, as in the Cloud console. 32 px like the avatar, Google green,
 *  2 px ring, white inside (dark: clear). The theme sits inside this component and the props go on to the Button, so the Tooltip
 *  and Popover around it still get its ref and events. */
const UnreadButton = forwardRef<HTMLButtonElement, ButtonProps & { dark: boolean; count: number }>(function UnreadButton({ dark, count, style, ...rest }, ref) {
  const unreadTheme = useMemo(() => ({ token: { green: dark ? '#81c995' : '#1e8e3e' }, components: { Button: { lineWidth: 2, controlHeight: 32, colorBgContainer: dark ? 'transparent' : '#ffffff' } } }), [dark]);
  return (
    <ConfigProvider theme={unreadTheme}>
      <Button ref={ref} {...rest} color="green" variant="outlined" shape="circle"
        style={{ ...style, fontWeight: 600, fontSize: count > 99 ? 11 : 13, paddingInline: 0, boxShadow: 'none' }}>
        {count > 99 ? '99+' : count}
      </Button>
    </ConfigProvider>
  );
});

/** The product row above the side menu ("Apigee" in the console): mark + name, a link to the dashboard that lights up as one
 *  block, and a small grey toggle whose icon turns to "close" while pointed at. In the icon rail only the mark shows; pointing
 *  at it (or tabbing to the toggle) puts the toggle in its place. Both are text Buttons (the link one with an href, so it
 *  still opens in a new tab); the hover and pressed fills are the menu's. */
function ProductRow({ rail, onToggle, onHome }: { rail: boolean; onToggle: () => void; onHome: () => void }) {
  const c = useShellPalette();
  const [rowHot, setRowHot] = useState(false);
  const [toggleHot, setToggleHot] = useState(false);
  const [toggleFocus, setToggleFocus] = useState(false);
  const showToggle = !rail || rowHot || toggleFocus;
  const rowTheme = useMemo(() => ({ components: { Button: { textHoverBg: c.hover, colorBgTextActive: c.press } } }), [c]);
  const home = (e: ReactMouseEvent) => {
    if (!plainClick(e)) return; // new tab / window: let the browser do it
    e.preventDefault();
    onHome();
  };
  const toggleIcon = rail ? <PanelLeftOpen size={16} strokeWidth={1.6} aria-hidden />
    : toggleHot || toggleFocus ? <PanelLeftClose size={16} strokeWidth={1.6} aria-hidden /> : <PanelLeft size={16} strokeWidth={1.6} aria-hidden />;
  return (
    <ConfigProvider theme={rowTheme}>
      <Flex align="center" justify={rail ? 'center' : undefined} onMouseEnter={() => setRowHot(true)} onMouseLeave={() => setRowHot(false)}
        style={{ flex: 'none', position: 'relative', minHeight: rail ? 0 : 44, margin: rail ? '0 8px 0 0' : '0 17px 0 7px', padding: rail ? '8px 0 4px' : '0 0 0 2px' }}>
        <Button type="text" href="/" onClick={home} aria-label={`${BRAND.product}: dashboard`} icon={<ProductMark size={26} />} styles={{ icon: { display: 'flex' } }}
          style={{
            flex: rail ? 'none' : 1, minWidth: 0, height: rail ? 40 : 38, width: rail ? 40 : undefined, gap: 16,
            justifyContent: rail ? 'center' : 'flex-start', padding: rail ? 0 : '0 1px 0 5px', borderRadius: 8, color: c.product, // padding + the Button's 1 px border = 6 px
            opacity: rail && showToggle ? 0 : 1,
          }}>
          {!rail && (
            <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', fontSize: 15, fontWeight: 500, letterSpacing: '-0.005em', lineHeight: '22px' }}>
              {BRAND.product}
            </span>
          )}
        </Button>
        <Tip title={`Toggle ${BRAND.product} navigation menu`} placement={rail ? 'right' : 'bottom'}>
          <Button type="text" shape="circle" onClick={onToggle} aria-label={`Toggle ${BRAND.product} navigation menu`} aria-expanded={!rail}
            onMouseEnter={() => setToggleHot(true)} onMouseLeave={() => setToggleHot(false)}
            onFocus={(e) => setToggleFocus(e.currentTarget.matches(':focus-visible'))} onBlur={() => setToggleFocus(false)}
            icon={toggleIcon}
            style={rail
              ? { position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', width: 40, height: 40, color: c.toggle,
                  background: toggleHot ? c.press : c.hover, opacity: showToggle ? 1 : 0, transition: 'opacity 0.12s ease, background-color 0.15s ease' }
              : { flex: 'none', width: 28, minWidth: 28, height: 28, marginRight: -4, color: c.toggle }} />
        </Tip>
      </Flex>
    </ConfigProvider>
  );
}

export default function AppLayout() {
  return (
    <ShellTheme>
      <Shell />
    </ShellTheme>
  );
}

function Shell() {
  const { user, logout, hasRole } = useAuth();
  const { dark } = useThemeMode();
  const { token } = theme.useToken();
  const shell = useShellPalette();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const { small, phone, known: screenKnown } = useScreen();
  // Narrow phones: when the company name would be cut, only the logo shows (Typography reports the cut); checked again on resize
  // and when the web font has loaded; measured only once the breakpoints are known (the very first render uses desktop sizes).
  const { vw } = useViewport();
  const [nameCut, setNameCut] = useState(false);
  useEffect(() => { // measured again once the web font has loaded (the fallback font is wider)
    const again = () => setNameCut(false);
    document.fonts?.ready.then(again);
    document.fonts?.addEventListener('loadingdone', again);
    return () => document.fonts?.removeEventListener('loadingdone', again);
  }, []);

  // Live notifications (stream) with slow polling as a fallback.
  useNotificationStream(user?.id ?? null);
  const { data: notif } = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list, refetchInterval: 120000 });

  // Sidebar: on large screens a full menu or a slim icon rail (remembered); on phones/tablets a drawer, closed by default.
  const [railPref, setRailPref] = useState<boolean>(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const collapsed = small ? !drawerOpen : railPref;
  const toggleSidebar = () => {
    if (small) setDrawerOpen((o) => !o);
    else setRailPref((c) => { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1'); return !c; });
  };
  const closeDrawerOnSmallScreen = () => setDrawerOpen(false);
  // The Sider passes `collapsed` on to its menu one render later; switching the menu at the same moment keeps the full
  // menu from mounting as a collapsed one (which leaves a pop-up per group behind).
  const [rail, setRail] = useState(collapsed);
  const [hoverGroup, setHoverGroup] = useState<string | null>(null);
  useEffect(() => setRail(collapsed), [collapsed]);

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false); // phones: the search field unfolds from its icon
  const [searchFocused, setSearchFocused] = useState(false);
  const [menu, setMenu] = useState<MenuName | null>(null);
  // While a top-bar menu is open the page behind it stays still (as in the Cloud console): the wheel / touch scroll only
  // works inside the menu's own scroll area; everywhere else it is swallowed. The scrollbar stays, so nothing shifts.
  useEffect(() => {
    if (!menu) return;
    const hold = (e: Event) => {
      const t = e.target as Element | null;
      if (t?.closest?.('[data-scroll-area], .ant-dropdown-menu')) return;
      e.preventDefault();
    };
    document.addEventListener('wheel', hold, { passive: false });
    document.addEventListener('touchmove', hold, { passive: false });
    return () => {
      document.removeEventListener('wheel', hold);
      document.removeEventListener('touchmove', hold);
    };
  }, [menu]);
  const toggleMenu = (m: MenuName) => setMenu((cur) => (cur === m ? null : m));
  const menuOpenChange = (m: MenuName) => (open: boolean) => setMenu((cur) => (open ? m : cur === m ? null : cur));
  const [dialog, setDialog] = useState<'appearance' | 'shortcuts' | 'about' | null>(null);
  const openDialog = (d: 'appearance' | 'shortcuts' | 'about') => { setMenu(null); setDialog(d); };
  const [snack, setSnack] = useState<string | null>(null);
  const closeSnack = useCallback(() => setSnack(null), []);
  const [shortcutsOff, setShortcutsOff] = useState<ShortcutId[]>(readDisabledShortcuts);
  const k = (id: ShortcutId) => hint(id, shortcutsOff);
  const [foldedGroups, setFoldedGroups] = useState<string[]>(() => readList(FOLDED_KEY));
  const [pins, setPins] = useState<string[]>(() => readList(PINS_KEY));
  const [recent, setRecent] = useState<string[]>(() => readList(RECENT_KEY));
  const searchInput = useRef<GetRef<typeof AutoComplete>>(null);
  const focusSearch = () => { setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0); };

  const groups = NAV
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || hasRole(...i.roles)) }))
    .filter((g) => g.items.length);
  const allItems = groups.flatMap((g) => g.items);
  const byKey = new Map(allItems.map((i) => [i.key, i]));
  const pinnedItems = pins.map((k) => byKey.get(k)).filter((i): i is NavItem => !!i);
  const groupOf = new Map(groups.flatMap((g) => g.items.map((i) => [i.key, g.label] as const)));
  const [moreOpen, setMoreOpen] = useState<string | null>(null);
  const [editFavs, setEditFavs] = useState(false);
  useEffect(() => { if (!pinnedItems.length) setEditFavs(false); }, [pinnedItems.length]);
  const recentItems = recent.map((k) => byKey.get(k)).filter((i): i is NavItem => !!i);

  const segments = loc.pathname.split('/').filter(Boolean);
  // most specific menu entry matching the current path (e.g. /errors/tasks/X -> Task Tracking, /errors/123 -> Error Catalogue)
  const navKeys = NAV.flatMap((g) => g.items.map((i) => i.key));
  const matchedKey = navKeys
    .filter((k) => k !== '/' && (loc.pathname === k || loc.pathname.startsWith(k + '/')))
    .sort((a, b) => b.length - a.length)[0];
  const baseDepth = matchedKey ? matchedKey.split('/').filter(Boolean).length : loc.pathname.startsWith('/admin') ? 2 : 1;
  const selected = matchedKey ?? '/' + segments.slice(0, baseDepth).join('/');

  // Page views (analytics) and the "recent pages" list.
  useEffect(() => {
    track.pageView(loc.pathname);
    if (!byKey.has(selected)) return;
    setRecent((r) => {
      const next = [selected, ...r.filter((k) => k !== selected)].slice(0, 5);
      writeList(RECENT_KEY, next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);

  const togglePin = (key: string) => setPins((p) => {
    const next = p.includes(key) ? p.filter((k) => k !== key) : [...p, key];
    writeList(PINS_KEY, next);
    return next;
  });
  const moveFav = (key: string, by: -1 | 1) => setPins((p) => {
    const visible = p.filter((k) => byKey.has(k));
    const i = visible.indexOf(key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= visible.length) return p;
    [visible[i], visible[j]] = [visible[j], visible[i]];
    const next = [...visible, ...p.filter((k) => !byKey.has(k))];
    writeList(PINS_KEY, next);
    return next;
  });

  const go = (path: string) => {
    nav(path);
    closeDrawerOnSmallScreen();
  };

  // Header search: pages, plus APIs, designs, development requests and onboarding requests the user can see.
  const term = query.trim().toLowerCase();
  const searching = term.length >= 2;
  const canDesigns = hasRole('DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER');
  const canDev = hasRole('DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER');
  const catalogQ = useQuery({ queryKey: ['catalog', 'search'], queryFn: () => api.catalog.list(), enabled: searching, staleTime: 60000 });
  const designsQ = useQuery({ queryKey: ['designs', 'search'], queryFn: () => api.designs.list({}), enabled: searching && canDesigns, staleTime: 60000 });
  const devQ = useQuery({ queryKey: ['dev-requests', 'search'], queryFn: () => api.devRequests.list(), enabled: searching && canDev, staleTime: 60000 });
  const onboardingQ = useQuery({ queryKey: ['onboarding', 'search'], queryFn: api.onboarding.list, enabled: searching, staleTime: 60000 });

  const results = useMemo(() => {
    if (!searching) return [] as { group: string; hits: SearchHit[] }[];
    const has = (...vals: (string | undefined | null)[]) => vals.some((v) => v?.toLowerCase().includes(term));
    const out: { group: string; hits: SearchHit[] }[] = [
      { group: 'Pages', hits: allItems.filter((i) => has(i.label)).map((i) => ({ key: `p${i.key}`, label: i.label, to: i.key, icon: i.icon })) },
      { group: 'APIs', hits: (catalogQ.data ?? []).filter((a) => has(a.title, a.name, a.domain)).map((a) => ({ key: `a${a.id}`, label: a.title, hint: `v${a.version}`, to: `/catalog/${a.id}`, icon: NI.LibraryBooks })) },
      { group: 'Designs', hits: (designsQ.data ?? []).filter((d) => has(d.title, d.name)).map((d) => ({ key: `d${d.id}`, label: d.title, hint: `v${d.version} · ${d.status.replace(/_/g, ' ').toLowerCase()}`, to: `/designs/${d.id}`, icon: NI.Description })) },
      { group: 'Development requests', hits: (devQ.data ?? []).filter((r) => has(r.proxy_name, r.design_title)).map((r) => ({ key: `r${r.id}`, label: r.proxy_name ?? r.design_title, hint: r.status.replace(/_/g, ' ').toLowerCase(), to: `/dev-requests/${r.id}`, icon: NI.Code })) },
      { group: 'Onboarding', hits: (onboardingQ.data ?? []).filter((o) => has(o.org_name, o.app_name)).map((o) => ({ key: `o${o.id}`, label: `${o.org_name}${o.app_name ? ` – ${o.app_name}` : ''}`, hint: o.status?.replace(/_/g, ' ').toLowerCase(), to: `/onboarding/${o.id}`, icon: NI.PersonAdd })) },
    ];
    return out.map((g) => ({ ...g, hits: g.hits.slice(0, 5) })).filter((g) => g.hits.length);
  }, [searching, term, allItems, catalogQ.data, designsQ.data, devQ.data, onboardingQ.data]);
  const firstHit = results[0]?.hits[0];
  const totalHits = results.reduce((n, g) => n + g.hits.length, 0);
  const searchLoading = searching && (catalogQ.isLoading || designsQ.isFetching || devQ.isFetching || onboardingQ.isLoading);

  // Analytics: record the search once the user stops typing (finds terms that return nothing).
  useEffect(() => {
    if (!searching || searchLoading) return;
    const t = setTimeout(() => track.search(term, totalHits), 1200);
    return () => clearTimeout(t);
  }, [searching, searchLoading, term, totalHits]);

  // Before typing: recently visited pages and favorites; while typing: the hits by kind.
  const searchGroups: { group: string; hits: SearchHit[] }[] = searching ? results : [
    { group: 'Recently visited', hits: recentItems.map((i) => ({ key: `recent${i.key}`, label: i.label, hint: groupOf.get(i.key), to: i.key, icon: History })) },
    { group: 'Your favorites', hits: pinnedItems.map((i) => ({ key: `fav${i.key}`, label: i.label, hint: groupOf.get(i.key), to: i.key, icon: Star })) },
  ].filter((g) => g.hits.length);
  const hitTo = new Map(searchGroups.flatMap((g) => g.hits.map((h) => [h.key, h.to] as const)));
  const searchOptions = searchGroups.map((g) => ({
    label: <Typography.Text type="secondary" strong style={{ fontSize: token.fontSizeSM }}>{g.group}</Typography.Text>,
    title: g.group,
    options: g.hits.map((h) => ({
      value: h.key,
      label: (
        <Flex align="center" gap={12}>
          <h.icon size={18} aria-hidden style={{ flex: 'none', color: token.colorTextSecondary }} />
          <Flex vertical style={{ minWidth: 0 }}>
            <Typography.Text ellipsis>{h.label}</Typography.Text>
            {h.hint && <Typography.Text type="secondary" ellipsis style={{ fontSize: token.fontSizeSM }}>{h.hint}</Typography.Text>}
          </Flex>
        </Flex>
      ),
    })),
  }));

  const closeSearch = () => {
    setQuery('');
    setSearchOpen(false);
    searchInput.current?.blur();
  };
  const openHit = (to: string) => {
    go(to);
    closeSearch();
  };

  // Ctrl/Cmd+K focuses the search; Escape closes the header menus and the console dialogs (also when focus never moved into
  // them, e.g. after opening one with a shortcut). A click outside closes a menu through its own pop-up.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusSearch();
      }
      if (e.key === 'Escape') { setMenu(null); setDialog(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const recentNotifications: any[] = (notif?.items ?? []).slice(0, 5);
  const refreshNotifications = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const openNotification = async (n: any) => {
    setMenu(null);
    if (!n.read) {
      await api.notifications.markRead(n.id);
      refreshNotifications();
    }
    if (n.link) go(n.link);
  };
  const markAllRead = async () => {
    await api.notifications.markRead();
    refreshNotifications();
  };

  // Breadcrumbs on detail pages: section › Details › Edit
  const section = byKey.get(selected);

  // Browser tab title as in the console: page – menu group – product ("API Lifecycle – Discover – Tech Marvaly API Portal").
  const sectionLabel = section?.label;
  const sectionGroup = section ? groupOf.get(section.key) : undefined;
  const isDetail = segments.length > baseDepth;
  useEffect(() => {
    document.title = sectionLabel
      ? [isDetail ? 'Details' : null, sectionLabel, sectionGroup, BRAND.short].filter(Boolean).join(' – ')
      : `${BRAND.company} ${BRAND.product}`;
  }, [sectionLabel, sectionGroup, isDetail]);

  // Keyboard shortcuts (Settings and utilities → Keyboard shortcuts).
  useKeyboardShortcuts({
    help: () => openDialog('shortcuts'),
    nav: toggleSidebar,
    search: focusSearch,
    up: () => go(isDetail ? '/' + segments.slice(0, segments.length - 1).join('/') : '/'),
    home: () => go('/'),
    catalog: () => go('/catalog'),
    lifecycle: () => { if (byKey.has('/lifecycle')) go('/lifecycle'); },
    notifications: () => toggleMenu('notifications'),
    utilities: () => toggleMenu('utilities'),
    account: () => toggleMenu('profile'),
  }, shortcutsOff);
  const crumbs = segments.length > baseDepth && section
    ? [
        { title: <Link to={section.key}>{section.label}</Link> },
        // Middle parts appear only when they are pages of their own (e.g. Task Tracking); the last part shows a readable
        // name (proxy, task) as it is and an id as "Details" – never "Releases / Details / Details".
        ...segments.slice(baseDepth).flatMap((seg, i, rest): { title: ReactNode }[] => {
          const to = '/' + segments.slice(0, baseDepth + i + 1).join('/');
          const last = i === rest.length - 1;
          const page = byKey.get(to);
          if (!last) return page ? [{ title: <Link to={to}>{page.label}</Link> }] : [];
          const name = decodeURIComponent(seg);
          return [{ title: SEGMENT_LABEL[seg] ?? (/^[0-9a-f-]{20,}$/i.test(name) ? 'Details' : name) }];
        }),
      ]
    : null;

  /* ---------------- Side menu ---------------- */

  /** The always-visible "⋮" of a menu row with "Add to favorites", as in the Google Cloud console. */
  const moreButton = (i: NavItem) => {
    const fav = pins.includes(i.key);
    return (
      <span onClick={stop} onKeyDown={stop} style={{ display: 'flex', position: 'relative' }}>
        <Dropdown trigger={['click']} placement="bottomLeft" open={moreOpen === i.key}
          onOpenChange={(o) => setMoreOpen(o ? i.key : null)}
          menu={{
            items: [{ key: 'fav', icon: <Star size={18} aria-hidden fill={fav ? 'currentColor' : 'none'} />, label: fav ? 'Remove from favorites' : 'Add to favorites' }],
            onClick: ({ domEvent }) => { domEvent.stopPropagation(); togglePin(i.key); setMoreOpen(null); },
            style: MENU_STYLE,
          }}>
          <Tip title="More options" off={moreOpen === i.key}>
            <Button type="text" size="small" shape="circle" aria-label={`More options for ${i.label}`} aria-haspopup="menu"
              icon={<NI.MoreVert size={17} aria-hidden />} style={{ color: shell.navIcon }} />
          </Tip>
        </Dropdown>
      </span>
    );
  };

  /** A page in the menu; the row is named by the page alone (its "⋮" has its own name). */
  const navItem = (i: NavItem, rail: boolean) => ({
    key: i.key,
    icon: <i.icon size={20} aria-hidden style={{ color: shell.navIcon }} />,
    // Full menu: a long name ends in "…" so its "⋮" always stays in view (the row's aria-label keeps the whole name)
    // A link, as in the console: Ant Design stretches a menu row's link over the whole row
    label: <Link to={i.key} onClick={leaveToMenu} tabIndex={-1} title={rail ? undefined : i.label}
      style={rail ? undefined : { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', color: 'inherit' }}>{i.label}</Link>,
    extra: rail ? undefined : moreButton(i),
    'aria-label': i.label,
    'aria-current': selected === i.key ? 'page' : undefined,
    // Pages line up with their group's name (the Menu indents them one step deeper), as in the console
    style: rail ? undefined : { paddingLeft: 20 },
  });

  /** Full menu: one foldable group per area (folded groups are remembered). Icon rail, as in the console: each group starts
   *  with its chevron (folds the group there too; the tooltip names it), then its pages' icons. */
  const groupChevron = (open: boolean) => (open ? <NI.KeyboardArrowUp size={21} aria-hidden style={{ color: shell.navIcon }} /> : <NI.KeyboardArrowDown size={21} aria-hidden style={{ color: shell.navIcon }} />);
  const menuItems = (rail: boolean): MenuProps['items'] => (rail
    ? groups.flatMap((g) => {
        const open = !foldedGroups.includes(g.label);
        return [
          { key: `gt:${g.label}`, icon: groupChevron(open), label: `${open ? 'Collapse' : 'Expand'} ${g.label}`, 'aria-label': g.label, 'aria-expanded': open },
          ...(open ? g.items.map((i) => navItem(i, true)) : []),
        ];
      })
    : groups.map((g) => ({
        key: `g:${g.label}`,
        label: <span style={{ fontWeight: 500 }}>{g.label}</span>,
        // Pointing anywhere on a group's row shows "Collapse …" / "Expand …" beside its chevron, as in the console
        onTitleMouseEnter: () => setHoverGroup(g.label),
        onTitleMouseLeave: () => setHoverGroup(null),
        children: g.items.map((i) => navItem(i, false)),
      }))) as MenuProps['items'];
  const toggleGroup = (label: string) => {
    const next = foldedGroups.includes(label) ? foldedGroups.filter((l) => l !== label) : [...foldedGroups, label];
    writeList(FOLDED_KEY, next);
    setFoldedGroups(next);
  };
  const openGroups = groups.filter((g) => !foldedGroups.includes(g.label)).map((g) => `g:${g.label}`);
  const onGroupsChange = (keys: string[]) => {
    const visible = groups.map((g) => g.label);
    const next = [...foldedGroups.filter((l) => !visible.includes(l)), ...visible.filter((l) => !keys.includes(`g:${l}`))];
    writeList(FOLDED_KEY, next);
    setFoldedGroups(next);
  };

  // Keep the current page in sight in the sidebar, as the console does: after a reload, a new or duplicated tab, or a link
  // from elsewhere, open its group if it was folded and scroll the menu (only the menu, never the page) so its row shows.
  const selectedGroup = groupOf.get(selected);
  const selectedOpen = !!selectedGroup && !foldedGroups.includes(selectedGroup);
  useEffect(() => {
    if (selectedGroup && foldedGroups.includes(selectedGroup)) toggleGroup(selectedGroup);
    // Only when the page (or its group) changes, so the group can still be folded by hand afterwards.
  }, [selected, selectedGroup]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      document.querySelectorAll<HTMLElement>('.sidebar-scroll').forEach((box) => {
        const row = box.querySelector<HTMLElement>('.ant-menu-item-selected, .ant-menu-submenu-selected');
        if (!row || !box.offsetParent || !row.offsetHeight) return; // hidden: a folded group, or the rail's pop-up
        const b = box.getBoundingClientRect(), r = row.getBoundingClientRect();
        if (r.top >= b.top && r.bottom <= b.bottom) return; // already visible: leave the menu where the user put it
        box.scrollTo({ top: box.scrollTop + (r.top - b.top) - (b.height - r.height) / 2 });
      });
    }, 350); // after a group or the drawer has finished opening
    return () => window.clearTimeout(t);
  }, [selected, selectedOpen, collapsed, drawerOpen, groups.length]);

  /** Favorites (only shown once something is added): name with its section below and a blue star (click to remove);
   *  the pencil switches to reorder/remove. */
  const favorites = pinnedItems.length > 0 && (
    <section aria-label="Favorites" style={{ padding: '0 4px 8px' }}>
      <Flex align="center" justify="space-between" style={{ padding: '4px 0 4px 15px' }}>
        <Typography.Text strong style={{ color: shell.head }}>Portal favorites</Typography.Text>
        <Tip title={editFavs ? 'Done' : 'Edit favorites'}>
          <Button type="text" size="small" shape="circle" onClick={() => setEditFavs((e) => !e)} aria-pressed={editFavs}
            aria-label={editFavs ? 'Done editing favorites' : 'Edit favorites'} icon={editFavs ? <NI.Check size={20} aria-hidden /> : <NI.Edit size={20} aria-hidden />}
            style={{ color: shell.navIcon }} />
        </Tip>
      </Flex>
      <List split={false} dataSource={pinnedItems} renderItem={(i, idx) => {
        const active = selected === i.key;
        return (
          <List.Item style={{ padding: 0 }}>
            <Flex align="center" gap={2} style={{ width: '100%' }}>
              <Button block type="text" href={i.key} onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); go(i.key); }} aria-current={active ? 'page' : undefined}
                style={{ height: 'auto', minWidth: 0, padding: '4px 13px', borderRadius: 8, justifyContent: 'flex-start', textAlign: 'left', color: shell.navInk, ...(active ? { background: shell.navSel } : null) }}>
                <Flex vertical style={{ minWidth: 0 }}>
                  <Typography.Text ellipsis style={{ color: 'inherit' }}>{i.label}</Typography.Text>
                  <Typography.Text ellipsis style={{ fontSize: token.fontSizeSM, color: shell.navIcon }}>{groupOf.get(i.key)}</Typography.Text>
                </Flex>
              </Button>
              {editFavs ? (
                <Flex flex="none">
                  <Tip title="Move up" off={idx === 0}><Button type="text" size="small" shape="circle" disabled={idx === 0} onClick={() => moveFav(i.key, -1)} aria-label={`Move ${i.label} up`} icon={<NI.KeyboardArrowUp size={20} aria-hidden />} style={{ color: shell.navIcon }} /></Tip>
                  <Tip title="Move down" off={idx === pinnedItems.length - 1}><Button type="text" size="small" shape="circle" disabled={idx === pinnedItems.length - 1} onClick={() => moveFav(i.key, 1)} aria-label={`Move ${i.label} down`} icon={<NI.KeyboardArrowDown size={20} aria-hidden />} style={{ color: shell.navIcon }} /></Tip>
                  <Tip title="Remove"><Button type="text" size="small" shape="circle" onClick={() => togglePin(i.key)} aria-label={`Remove ${i.label} from favorites`} icon={<NI.Close size={20} aria-hidden />} style={{ color: shell.navIcon }} /></Tip>
                </Flex>
              ) : (
                <Tip title="Unfavorite" placement="left">
                  <Button type="text" size="small" shape="circle" onClick={() => togglePin(i.key)} aria-label={`Remove ${i.label} from favorites`}
                    icon={<NI.Star size={20} aria-hidden />} style={{ flex: 'none', color: token.colorPrimary }} />
                </Tip>
              )}
            </Flex>
          </List.Item>
        );
      }} />
    </section>
  );

  /** Product row ("Apigee" in the console) above the menu, then the menu; only the menu scrolls. In the icon rail both keep
   *  8 px free on the right, so the mark and every icon share one centre line (28 px), as in the console. */
  const sideNav = (rail: boolean) => (
    <Flex vertical style={{ height: '100%' }}>
      <ProductRow rail={rail} onToggle={toggleSidebar} onHome={() => go('/')} />
      <div className="sidebar-scroll" style={{ flex: '1 1 auto', minHeight: 0, overflowX: 'hidden', overflowY: 'auto', scrollbarGutter: 'stable', paddingBottom: 16, paddingRight: rail ? 8 : 15 }}>
        {!rail && favorites}
        {/* A new menu for the rail and for the full menu: switching one in place shows the groups as pop-ups while it animates */}
        <Menu key={rail ? 'rail' : 'full'} className="side-menu" mode="inline" inlineIndent={20} items={menuItems(rail)} selectedKeys={[selected]}
          style={{ '--side-bar': shell.navBar } as CSSProperties}
          // The group's chevron sits in the same column as the rows' "⋮" (the Menu keeps 34 px for it; 28 px of that is moved back)
          expandIcon={(info) => {
            const label = String((info as { eventKey?: string }).eventKey ?? '').replace(/^g:/, '');
            return (
              <Tip title={`${info.isOpen ? 'Collapse' : 'Expand'} ${label}`} placement="right" open={hoverGroup === label}>
                <span style={{ display: 'flex', marginInlineEnd: -28 }}>{groupChevron(!!info.isOpen)}</span>
              </Tip>
            );
          }}
          {...(rail ? {} : { openKeys: openGroups, onOpenChange: onGroupsChange })}
          onClick={({ key, domEvent }) => {
            if (key.startsWith('gt:')) toggleGroup(key.slice(3));
            else if (byKey.has(key) && plainClick(domEvent as ReactMouseEvent)) go(key);
          }} />
      </div>
    </Flex>
  );

  /* ---------------- Top bar ---------------- */

  const iconColor = { color: token.colorTextSecondary };
  const unread = notif?.unread ?? 0;
  // the bell (40 px) turns into the unread ring (32 px) once notifications load: the company name may fit then
  useEffect(() => setNameCut(false), [vw, unread > 0]);

  const notificationsPanel = (
    // As in the Cloud console: never taller than the window below the top bar. The title and "View all" stay in place;
    // only the list scrolls inside the panel, never the page behind it.
    // The popover body has no padding (styles.body below) so the list's scrollbar sits on the panel's right edge, as in the console.
    <section aria-label="Notifications" style={{ width: phone ? 'calc(100vw - 48px)' : 380, maxHeight: 'calc(100dvh - 96px)', display: 'flex', flexDirection: 'column' }}>
      <Flex align="center" justify="space-between" style={{ flex: 'none', padding: '12px 16px', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Typography.Title level={5} style={{ margin: 0 }}>Notifications</Typography.Title>
        {!!notif?.unread && (
          <Button type="link" size="small" icon={<CheckCheck size={16} aria-hidden />} onClick={markAllRead}>Mark all read</Button>
        )}
      </Flex>
      <div data-scroll-area style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: '4px 8px',
        scrollbarWidth: 'thin', scrollbarColor: `${token.colorTextQuaternary} ${token.colorFillQuaternary}`, scrollbarGutter: 'stable' }}>
      <List split dataSource={recentNotifications} locale={{ emptyText: "You're all caught up. Updates about your designs, requests and apps appear here." }}
        renderItem={(n) => {
          const tone = notificationTone(n.title);
          const Icon = tone === 'ok' ? CheckCircle2 : tone === 'bad' ? AlertCircle : Info;
          const toneColor = tone === 'ok' ? token.colorSuccess : tone === 'bad' ? token.colorError : token.colorPrimary;
          return (
            <List.Item style={{ padding: 0 }}>
              <Button type="text" block onClick={() => openNotification(n)}
                style={{ height: 'auto', padding: '10px 8px', justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal', fontWeight: 400 }}>
                <Flex gap={12} align="flex-start" style={{ width: '100%', minWidth: 0 }}>
                  <Icon size={20} aria-hidden style={{ flex: 'none', marginTop: 1, color: toneColor }} />
                  <Flex vertical gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Flex justify="space-between" gap={8}>
                      <Typography.Text strong={!n.read}>{n.title}</Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM, flex: 'none' }} title={fmtDate(n.created_at)}>{ago(n.created_at)}</Typography.Text>
                    </Flex>
                    {n.body && <Typography.Text type="secondary" ellipsis={{ tooltip: false }} style={{ fontSize: token.fontSizeSM }}>{n.body}</Typography.Text>}
                  </Flex>
                </Flex>
              </Button>
            </List.Item>
          );
        }} />
      </div>
      <div style={{ flex: 'none', padding: '10px 16px 12px', borderTop: `1px solid ${token.colorBorderSecondary}` }}>
        <Button block onClick={() => { setMenu(null); go('/notifications'); }}>View all notifications</Button>
      </div>
    </section>
  );

  const utilityItems: MenuProps['items'] = [
    { key: 'appearance', icon: <Palette size={18} aria-hidden />, label: 'Appearance' },
    { key: 'shortcuts', icon: <Keyboard size={18} aria-hidden />, label: 'Keyboard shortcuts' },
    { type: 'divider' },
    { key: '/guidelines', icon: <BookOpen size={18} aria-hidden />, label: 'Guidelines & rules' },
    { key: '/notifications', icon: <Bell size={18} aria-hidden />, label: 'Notification history' },
    ...(hasRole('ADMIN') ? [{ key: '/admin/integrations', icon: <Server size={18} aria-hidden />, label: 'Integration health' }] : []),
    { type: 'divider' },
    {
      key: 'about', icon: <Info size={18} aria-hidden />,
      label: <Flex vertical>About this portal<Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{BRAND.company} {BRAND.product}</Typography.Text></Flex>,
    },
  ];
  const onMenuCommand = ({ key }: { key: string }) => {
    if (key === 'appearance' || key === 'shortcuts' || key === 'about') openDialog(key);
    else { setMenu(null); go(key); }
  };

  const profilePanel = (
    <section aria-label="Account menu" style={{ width: phone ? 'calc(100vw - 48px)' : 340 }}>
      <Flex gap={16} align="flex-start" style={{ padding: '4px 4px 12px' }}>
        <Avatar size={56} style={{ flex: 'none', background: token.colorPrimary, fontSize: 22 }} aria-hidden>{initials(user?.name)}</Avatar>
        <Flex vertical gap={2} style={{ minWidth: 0 }}>
          <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>{user?.name}</Typography.Text>
          <Typography.Text type="secondary" ellipsis>{user?.email}</Typography.Text>
          <Flex wrap gap={4} style={{ marginTop: 6 }} aria-label="Roles">
            {user?.roles.map((r) => <Tag key={r} bordered={false} color="blue" style={{ marginInlineEnd: 0 }}>{r.replace(/_/g, ' ')}</Tag>)}
          </Flex>
          {user?.team && <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM, marginTop: 4 }}>Team: {user.team}</Typography.Text>}
        </Flex>
      </Flex>
      <Menu selectable={false} onClick={onMenuCommand} style={{ borderInlineEnd: 0, background: 'transparent' }} items={[
        { key: '/notifications', icon: <Bell size={18} aria-hidden />, label: 'Notification history' },
        { key: 'appearance', icon: <Palette size={18} aria-hidden />, label: 'Appearance' },
        { key: 'shortcuts', icon: <Keyboard size={18} aria-hidden />, label: 'Keyboard shortcuts' },
      ]} />
      <Divider style={{ margin: '8px 0 12px' }} />
      <Flex gap={8} justify="flex-end">
        <Button title="Signs out this tab only; your other tabs stay signed in" onClick={() => { logout({ thisTabOnly: true }); nav('/login', { state: { switchAccount: true } }); }}>Switch account</Button>
        <Button title="Signs out this account in every tab; tabs with another account stay signed in" onClick={() => { logout(); nav('/login'); }}>Sign out</Button>
      </Flex>
    </section>
  );

  const searchField = (
    <AutoComplete
      ref={searchInput}
      styles={POPUP_STYLES}
      value={query}
      onChange={setQuery}
      options={searchOptions}
      open={searchFocused && (searching || searchOptions.length > 0)}
      onFocus={() => setSearchFocused(true)}
      onBlur={() => { setSearchFocused(false); setQuery(''); if (phone) setSearchOpen(false); }}
      onSelect={(v: string) => { const to = hitTo.get(v); if (to) openHit(to); }}
      onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }}
      notFoundContent={searching ? (searchLoading ? 'Searching…' : `Nothing matches “${query.trim()}”. Try an API name, a domain or a page.`) : null}
      filterOption={false}
      defaultActiveFirstOption
      popupMatchSelectWidth
      style={{ width: '100%' }}
    >
      <Input.Search
        aria-label="Search pages, APIs, designs and requests"
        placeholder={`Search${k('search')} for pages, APIs, designs and requests`}
        enterButton={<><Search size={16} aria-hidden /> Search</>}
        allowClear
        onSearch={(_v, e) => {
          // Enter is handled by the list (it opens the highlighted hit); the button opens the first hit.
          if (e && 'key' in e) return;
          if (firstHit) openHit(firstHit.to); else searchInput.current?.focus();
        }}
      />
    </AutoComplete>
  );

  const header = (
    <Layout.Header style={{ position: 'relative', zIndex: 20, lineHeight: 'normal', ...(phone ? { paddingInlineEnd: 8 } : null) }}>
      <Flex align="center" justify="space-between" gap={phone ? 8 : 16} style={{ height: '100%' }}>
        {!(phone && searchOpen) && (
          // Narrow phones: this group gives way first – the company name drops out, the icons on the right always fit
          <Flex align="center" gap={phone ? 0 : 4} style={{ flex: phone ? '0 1 auto' : 'none', minWidth: 0 }}>
            <Tip title={`Navigation menu${k('nav')}`}>
              <Button type="text" shape="circle" size="large" onClick={toggleSidebar} aria-label="Navigation menu" aria-expanded={!collapsed}
                icon={<MenuIcon size={22} aria-hidden />} style={iconColor} />
            </Tip>
            <Tip title={`${BRAND.company} ${BRAND.product}: dashboard`}>
              <Button type="text" size="large" onClick={() => go('/')} aria-label={`${BRAND.company} ${BRAND.product}: go to the dashboard`}
                icon={<BrandMark size={24} dark={dark} />} style={{ paddingInline: phone ? 4 : 8, minWidth: 0, maxWidth: '100%' }}>
                {screenKnown && !nameCut && <Typography.Text ellipsis={{ onEllipsis: setNameCut }} style={{ fontSize: phone ? 18 : 20, color: shell.head, minWidth: 0, overflow: 'hidden' }}>{BRAND.company}</Typography.Text>}
              </Button>
            </Tip>
          </Flex>
        )}

        {phone && !searchOpen ? (
          <Flex flex={1} justify="flex-end">
            <Tip title={`Search${k('search')}`}>
              <Button type="text" shape="circle" size="large" aria-label="Open search" aria-expanded={false} onClick={focusSearch}
                icon={<Search size={20} aria-hidden />} style={iconColor} />
            </Tip>
          </Flex>
        ) : (
          <div role="search" style={{ flex: '0 1 720px', minWidth: 0, marginInline: 'auto' }}>{searchField}</div>
        )}

        {!(phone && searchOpen) && (
          <Flex align="center" gap={phone ? 0 : 4} style={{ flex: 'none' }}>
            <Popover trigger="click" placement="bottomRight" arrow={false} styles={{ body: { padding: 0, overflow: 'hidden' } }} open={menu === 'notifications'} onOpenChange={menuOpenChange('notifications')}
              content={notificationsPanel}>
              <Tip title={`Notifications${k('notifications')}`} off={menu === 'notifications'}>
                {unread > 0 ? (
                  // Unread notifications: the count in a green ring, as in the Cloud console
                  <UnreadButton dark={dark} count={unread} aria-expanded={menu === 'notifications'} aria-label={`Notifications (${unread} unread)`} />
                ) : (
                  <Button type="text" shape="circle" size="large" aria-expanded={menu === 'notifications'} aria-label="Notifications"
                    icon={<Bell size={20} aria-hidden />} style={iconColor} />
                )}
              </Tip>
            </Popover>
            <Dropdown trigger={['click']} placement="bottomRight" open={menu === 'utilities'} onOpenChange={menuOpenChange('utilities')}
              menu={{ items: utilityItems, onClick: onMenuCommand, style: MENU_STYLE }}>
              <Tip title={`Settings and utilities${k('utilities')}`} off={menu === 'utilities'}>
                <Button type="text" shape="circle" size="large" aria-label="Settings and utilities" aria-haspopup="menu" aria-expanded={menu === 'utilities'}
                  icon={<MoreVertical size={20} aria-hidden />} style={iconColor} />
              </Tip>
            </Dropdown>
            <Popover trigger="click" placement="bottomRight" arrow={false} open={menu === 'profile'} onOpenChange={menuOpenChange('profile')}
              content={profilePanel}>
              <Tip placement="bottomRight" off={menu === 'profile'} title={<>Account: {user?.name}<span style={{ display: 'block', opacity: 0.78, fontSize: 12 }}>({user?.email})</span></>}>
                <Button type="text" shape="circle" size="large" aria-label="Open profile" aria-expanded={menu === 'profile'} style={{ padding: 0 }}
                  icon={<Avatar size={32} style={{ background: dark ? token.colorPrimary : '#174ea6', fontSize: 13, fontWeight: 500 }}>{initials(user?.name)}</Avatar>} />
              </Tip>
            </Popover>
          </Flex>
        )}
      </Flex>
    </Layout.Header>
  );

  return (
    // `shell` / `dark-mode`: the hook page styles and tests use; `shell-main` / #main-content: the one scroll container of every page.
    <Layout className={`shell ${dark ? 'dark-mode' : ''}`} style={{ position: 'fixed', inset: 0, overflow: 'hidden' }}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {header}
      <Layout hasSider style={{ minHeight: 0, flex: 1, paddingRight: SHELL.gap }}>
        {small ? (
          <Drawer placement="left" open={drawerOpen} onClose={() => setDrawerOpen(false)} closable={false} width="min(288px, 86vw)"
            styles={{ body: { padding: 0, background: shell.frame } }} aria-label="Main navigation">
            <nav aria-label="Main navigation" style={{ height: '100%' }}>{sideNav(false)}</nav>
          </Drawer>
        ) : (
          <Layout.Sider width={SHELL.sideW} collapsedWidth={SHELL.railW} collapsed={collapsed} trigger={null} collapsible theme="light"
            aria-label="Main navigation" style={{ height: '100%' }}>
            {sideNav(rail)}
          </Layout.Sider>
        )}
        <Layout.Content className="shell-main" id="main-content" tabIndex={-1}
          style={{
            marginTop: 4, marginLeft: SHELL.gap, overflowY: 'auto', outline: 'none', borderRadius: '16px 16px 0 0', background: token.colorBgLayout,
            color: token.colorText, padding: small ? '20px 18px 32px' : '24px 30px 40px',
          }}>
          {crumbs && <Breadcrumb items={crumbs} style={{ marginBottom: 12 }} />}
          <Suspense fallback={<ListSkeleton rows={4} />}>
            <Outlet />
          </Suspense>
        </Layout.Content>
      </Layout>

      <AppearanceDialog open={dialog === 'appearance'} onClose={() => setDialog(null)} onSaved={setSnack} />
      <ShortcutsDialog open={dialog === 'shortcuts'} disabled={shortcutsOff} onClose={() => setDialog(null)}
        onSave={(off) => { setShortcutsOff(off); writeDisabledShortcuts(off); setDialog(null); setSnack('Keyboard shortcut preferences saved'); }} />
      <Modal open={dialog === 'about'} onCancel={() => setDialog(null)} footer={null} title={`About the ${BRAND.company} ${BRAND.product}`}>
        <Typography.Paragraph>One place to take an API on Apigee X from design to consumers, with governance at each step:</Typography.Paragraph>
        <Typography>
          <ol>
            <li>Designers upload or generate an OpenAPI spec; the governance check runs as they type.</li>
            <li>Security, Data and Approvers review the design; the designer publishes and completes its design pages in Confluence.</li>
            <li>Developers configure the proxy; after review the portal provisions Apigee, GitHub and Jenkins and writes the developer pages.</li>
            <li>Publishers list the API in the catalog, where consumers request access and try it in the sandbox.</li>
          </ol>
        </Typography>
        {byKey.has('/lifecycle') && <Typography.Paragraph>Follow any API from draft to consumers on the <Link to="/lifecycle" onClick={() => setDialog(null)}>API Lifecycle</Link> page (staff roles).</Typography.Paragraph>}
      </Modal>
      <Snackbar message={snack} onClose={closeSnack} />
    </Layout>
  );
}
