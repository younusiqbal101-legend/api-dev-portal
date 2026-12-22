import { Breadcrumb, Dropdown, Modal, Tag, Tooltip, type TooltipProps } from 'antd';
import {
  AppWindow, ArrowLeftRight, Bell, BookOpen, ChartColumn, Check, CheckCheck, ChevronDown, ChevronUp, CheckCircle2, AlertCircle, Info, Keyboard, Palette, Code, Files, FileText, GitBranch, History,
  LayoutDashboard, Library, Menu, MoreVertical, PanelLeft, PanelLeftClose, PanelLeftOpen, Pencil, Search, Server, ShieldCheck, Sparkles, Star, Upload, UserPlus,
  Users, X, Network, Rocket, ListChecks, TriangleAlert, Gauge, Layers, SlidersHorizontal, CloudUpload, Activity, Boxes, Settings2, GitCompareArrows, KeyRound, PackageCheck, GitPullRequestArrow, ScrollText, ShieldHalf, ShieldAlert, Database, BookMarked, Ruler, Puzzle, FlaskConical, type LucideIcon, Archive
} from 'lucide-react';
import { forwardRef, Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api';
import { fmtDate } from '../components/common';
import { ListSkeleton } from '../components/feedback';
import { useThemeMode } from '../theme/ThemeMode';
import { track } from '../analytics/track';
import { useNotificationStream } from './useNotificationStream';
import { BRAND } from '../brand/brand';
import { BrandMark } from '../brand/BrandMark';
import { ProductMark } from '../brand/ProductMark';
import { ago } from '../components/journey/journeyFormat';
import AppearanceDialog from './AppearanceDialog';
import ShortcutsDialog from './ShortcutsDialog';
import Snackbar from './Snackbar';
import { hint, readDisabledShortcuts, useKeyboardShortcuts, writeDisabledShortcuts, type ShortcutId } from './shortcuts';
import type { Role } from '../types';
import './AppLayout.css';

interface NavItem { key: string; label: string; icon: LucideIcon; roles?: Role[] }
interface NavGroup { label: string; items: NavItem[] }

const NAV: NavGroup[] = [
  { label: 'Discover', items: [
    { key: '/', label: 'Dashboard', icon: LayoutDashboard },
    { key: '/lifecycle', label: 'API Lifecycle', icon: GitBranch, roles: ['DESIGNER', 'APPROVER', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
    { key: '/inventory', label: 'API Inventory & Versions', icon: Archive, roles: ['PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'OPS', 'DATA', 'SECURITY', 'TESTER', 'PUBLISHER'] },
    { key: '/catalog', label: 'API Catalog', icon: Library },
    { key: '/guidelines', label: 'Guidelines & Rules', icon: BookOpen },
  ] },
  { label: 'Design governance', items: [
    { key: '/yaml-generator', label: 'YAML Generator', icon: Sparkles, roles: ['DESIGNER'] },
    { key: '/designs', label: 'API Designs', icon: FileText, roles: ['DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DATA'] },
    { key: '/publishing', label: 'API Publishing', icon: Upload, roles: ['DESIGNER', 'PUBLISHER'] },
    { key: '/design-governance', label: 'Design Standards & Waivers', icon: Ruler, roles: ['DESIGNER', 'APPROVER', 'ARCHITECT', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'OPS'] },
  ] },
  { label: 'Development governance', items: [
    { key: '/dev-requests', label: 'Development Requests', icon: Code, roles: ['DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER'] },
    { key: '/testing', label: 'Testing & Quality', icon: FlaskConical, roles: ['TESTER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DESIGNER', 'APPROVER', 'OPS', 'PRODUCT_OWNER', 'ARCHITECT', 'DATA'] },
    { key: '/patterns', label: 'Mediation Patterns', icon: Puzzle, roles: ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'SECURITY', 'DATA', 'OPS', 'DESIGNER', 'APPROVER', 'PRODUCT_OWNER'] },
  ] },
  { label: 'Error framework', items: [
    { key: '/errors', label: 'Error Catalogue', icon: TriangleAlert, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'OPS', 'ARCHITECT'] },
    { key: '/error-deployments', label: 'Error Deployments', icon: Rocket, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
    { key: '/errors/tasks', label: 'Task Tracking', icon: ListChecks, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
    { key: '/error-systems', label: 'Error Systems', icon: Network, roles: ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] },
  ] },
  { label: 'Traffic & consumption', items: [
    { key: '/traffic/consumers', label: 'Consumer Limits', icon: Gauge, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/proxies', label: 'Proxy Limits', icon: SlidersHorizontal, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/deployments', label: 'Traffic Deployments', icon: CloudUpload, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] },
    { key: '/traffic/tiers', label: 'Tiers', icon: Layers },
  ] },
  { label: 'Security', items: [
    { key: '/security', label: 'Security Profiles', icon: ShieldHalf, roles: ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'] },
    { key: '/security/exceptions', label: 'Security Exceptions', icon: ShieldAlert, roles: ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'] },
  ] },
  { label: 'Data governance', items: [
    { key: '/data', label: 'Data Governance', icon: Database, roles: ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
    { key: '/data/catalogue', label: 'Field Catalogue', icon: BookMarked, roles: ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] },
  ] },
  { label: 'Observability', items: [
    { key: '/observability', label: 'Observability', icon: Activity, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'PUBLISHER'] },
  ] },
  { label: 'Configuration & environments', items: [
    { key: '/config/environments', label: 'Environments', icon: Boxes, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/apis', label: 'API Configuration', icon: Settings2, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/drift', label: 'Drift Check', icon: GitCompareArrows, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/config/secrets', label: 'Secrets', icon: KeyRound, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] },
    { key: '/kvm-config', label: 'KVM Configuration', icon: SlidersHorizontal, roles: ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'] },
    { key: '/kvm-config/deployments', label: 'KVM Deployments', icon: CloudUpload, roles: ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'] },
  ] },
  { label: 'Releases', items: [
    { key: '/releases', label: 'Releases', icon: PackageCheck, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
    { key: '/releases/requests', label: 'Release Requests', icon: GitPullRequestArrow, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
    { key: '/releases/policy', label: 'Release Policy', icon: ScrollText, roles: ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'] },
  ] },
  { label: 'Consumers', items: [
    { key: '/onboarding', label: 'Onboarding', icon: UserPlus },
    { key: '/my-apps', label: 'My Apps & Sandbox', icon: AppWindow },
    { key: '/consumer-requests', label: 'Quota & Certificate Requests', icon: ArrowLeftRight },
    { key: '/traffic/my-limits', label: 'My Limits', icon: Gauge, roles: ['CONSUMER'] },
  ] },
  { label: 'Administration', items: [
    { key: '/admin/rulesets', label: 'Governance Rulesets', icon: ShieldCheck, roles: ['ARCHITECT', 'APPROVER', 'SECURITY'] },
    { key: '/admin/templates', label: 'Doc Templates', icon: Files, roles: ['APPROVER'] },
    { key: '/admin/users', label: 'Users & Roles', icon: Users, roles: ['ADMIN'] },
    { key: '/admin/integrations', label: 'Integration Health', icon: Server, roles: ['ADMIN'] },
    { key: '/admin/analytics', label: 'Portal Analytics', icon: ChartColumn, roles: ['ADMIN'] },
    { key: '/admin/audit', label: 'Audit Log', icon: History, roles: ['ADMIN', 'SECURITY'] },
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
 *  menu is open). Extra props and the ref are passed on, so it also works as the trigger child of a Dropdown. */
type TipProps = { title: ReactNode; children: ReactElement; placement?: TooltipProps['placement']; off?: boolean } & Omit<HTMLAttributes<HTMLElement>, 'title'>;
const Tip = forwardRef<unknown, TipProps>(function Tip({ title, children, placement = 'bottom', off, ...rest }, ref) {
  return (
    <Tooltip {...rest} ref={ref as never} title={title} color={TOOLTIP_COLOR} placement={placement} arrow={false} mouseEnterDelay={0.3}
      rootClassName="gc-tooltip" open={off ? false : undefined}>
      {children}
    </Tooltip>
  );
});

const isSmallScreen = () => window.matchMedia('(max-width: 900px)').matches;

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

interface SearchHit { key: string; label: string; hint?: string; to: string; icon: LucideIcon }

export default function AppLayout() {
  const { user, logout, hasRole } = useAuth();
  const { dark } = useThemeMode();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();

  // Live notifications (stream) with slow polling as a fallback.
  useNotificationStream(!!user);
  const { data: notif } = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list, refetchInterval: 120000 });

  // Sidebar: on large screens a full menu or a slim icon rail (remembered); on phones/tablets a drawer, closed by default.
  const [collapsed, setCollapsed] = useState<boolean>(() => isSmallScreen() || localStorage.getItem(COLLAPSED_KEY) === '1');
  const toggleSidebar = () => setCollapsed((c) => {
    if (!isSmallScreen()) localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1');
    return !c;
  });
  const closeDrawerOnSmallScreen = () => { if (isSmallScreen()) setCollapsed(true); };

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [menu, setMenu] = useState<'notifications' | 'utilities' | 'profile' | null>(null);
  const toggleMenu = (m: 'notifications' | 'utilities' | 'profile') => setMenu((cur) => (cur === m ? null : m));
  const [dialog, setDialog] = useState<'appearance' | 'shortcuts' | 'about' | null>(null);
  const openDialog = (d: 'appearance' | 'shortcuts' | 'about') => { setMenu(null); setDialog(d); };
  const [snack, setSnack] = useState<string | null>(null);
  const closeSnack = useCallback(() => setSnack(null), []);
  const [shortcutsOff, setShortcutsOff] = useState<ShortcutId[]>(readDisabledShortcuts);
  const k = (id: ShortcutId) => hint(id, shortcutsOff);
  const [foldedGroups, setFoldedGroups] = useState<string[]>(() => readList(FOLDED_KEY));
  const toggleGroup = (label: string) => setFoldedGroups((f) => {
    const next = f.includes(label) ? f.filter((x) => x !== label) : [...f, label];
    writeList(FOLDED_KEY, next);
    return next;
  });
  const [pins, setPins] = useState<string[]>(() => readList(PINS_KEY));
  const [recent, setRecent] = useState<string[]>(() => readList(RECENT_KEY));
  const searchInput = useRef<HTMLInputElement>(null);
  const topRight = useRef<HTMLDivElement>(null);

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
      { group: 'APIs', hits: (catalogQ.data ?? []).filter((a) => has(a.title, a.name, a.domain)).map((a) => ({ key: `a${a.id}`, label: a.title, hint: `v${a.version}`, to: `/catalog/${a.id}`, icon: Library })) },
      { group: 'Designs', hits: (designsQ.data ?? []).filter((d) => has(d.title, d.name)).map((d) => ({ key: `d${d.id}`, label: d.title, hint: `v${d.version} · ${d.status.replace(/_/g, ' ').toLowerCase()}`, to: `/designs/${d.id}`, icon: FileText })) },
      { group: 'Development requests', hits: (devQ.data ?? []).filter((r) => has(r.proxy_name, r.design_title)).map((r) => ({ key: `r${r.id}`, label: r.proxy_name ?? r.design_title, hint: r.status.replace(/_/g, ' ').toLowerCase(), to: `/dev-requests/${r.id}`, icon: Code })) },
      { group: 'Onboarding', hits: (onboardingQ.data ?? []).filter((o) => has(o.org_name, o.app_name)).map((o) => ({ key: `o${o.id}`, label: `${o.org_name}${o.app_name ? ` – ${o.app_name}` : ''}`, hint: o.status?.replace(/_/g, ' ').toLowerCase(), to: `/onboarding/${o.id}`, icon: UserPlus })) },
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

  const closeSearch = () => {
    setQuery('');
    setSearchOpen(false);
    searchInput.current?.blur();
  };
  const openHit = (to: string) => {
    go(to);
    closeSearch();
  };

  // Ctrl/Cmd+K focuses the search; Escape or a click outside closes the header menus (Escape also closes the console dialogs,
  // even when focus never moved into them, e.g. after opening one with a shortcut).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInput.current?.focus(), 0);
      }
      if (e.key === 'Escape') { setMenu(null); setDialog(null); }
    };
    const onClick = (e: MouseEvent) => {
      if (topRight.current && !topRight.current.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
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
    search: () => { setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0); },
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
        ...segments.slice(baseDepth).map((seg, i, rest) => {
          const label = SEGMENT_LABEL[seg] ?? 'Details';
          const to = '/' + segments.slice(0, baseDepth + i + 1).join('/');
          return { title: i < rest.length - 1 ? <Link to={to}>{label}</Link> : label };
        }),
      ]
    : null;

  /** A menu item: icon + label, and an always-visible "⋮" button with "Add to favorites" – as in the Google Cloud console. */
  const navButton = (i: NavItem) => {
    const fav = pins.includes(i.key);
    return (
      <div className={`nav-row ${moreOpen === i.key ? 'menu-open' : ''}`} key={i.key}>
        <Tip title={collapsed ? i.label : undefined} placement="right">
          <button type="button" className={`nav ${selected === i.key ? 'active' : ''}`}
            aria-current={selected === i.key ? 'page' : undefined} onClick={() => go(i.key)}>
            <i.icon className="nav-icon" strokeWidth={1.8} aria-hidden />
            <span className="nav-label">{i.label}</span>
          </button>
        </Tip>
        <Dropdown trigger={['click']} placement="bottomLeft" open={moreOpen === i.key}
          onOpenChange={(o) => setMoreOpen(o ? i.key : null)}
          menu={{
            items: [{ key: 'fav', icon: <Star size={18} aria-hidden fill={fav ? 'currentColor' : 'none'} />, label: fav ? 'Remove from favorites' : 'Add to favorites' }],
            onClick: () => { togglePin(i.key); setMoreOpen(null); },
          }}>
          <Tip title="More options" off={moreOpen === i.key}>
            <button type="button" className="nav-more" aria-label={`More options for ${i.label}`} aria-haspopup="menu">
              <MoreVertical aria-hidden />
            </button>
          </Tip>
        </Dropdown>
      </div>
    );
  };

  /** Favorites (only shown once something is added): name with its section below and a blue star (click to remove);
   *  the pencil switches to reorder/remove. */
  const favorites = pinnedItems.length > 0 && (
    <section className="nav-favorites" aria-label="Favorites">
      <div className="nav-fav-head">
        <span className="nav-fav-title">Portal favorites</span>
        <Tip title={editFavs ? 'Done' : 'Edit favorites'}>
          <button type="button" className="nav-fav-edit" onClick={() => setEditFavs((e) => !e)}
            aria-label={editFavs ? 'Done editing favorites' : 'Edit favorites'} aria-pressed={editFavs}>
            {editFavs ? <Check aria-hidden /> : <Pencil aria-hidden />}
          </button>
        </Tip>
      </div>
      {pinnedItems.map((i, idx) => (
        <div className="fav-row" key={i.key}>
          <button type="button" className={`fav ${selected === i.key ? 'active' : ''}`} aria-current={selected === i.key ? 'page' : undefined}
            onClick={() => go(i.key)}>
            <span className="fav-label">{i.label}</span>
            <span className="fav-sub">{groupOf.get(i.key)}</span>
          </button>
          {editFavs ? (
            <span className="fav-actions">
              <Tip title="Move up" off={idx === 0}><button type="button" className="fav-action" disabled={idx === 0} onClick={() => moveFav(i.key, -1)} aria-label={`Move ${i.label} up`}><ChevronUp aria-hidden /></button></Tip>
              <Tip title="Move down" off={idx === pinnedItems.length - 1}><button type="button" className="fav-action" disabled={idx === pinnedItems.length - 1} onClick={() => moveFav(i.key, 1)} aria-label={`Move ${i.label} down`}><ChevronDown aria-hidden /></button></Tip>
              <Tip title="Remove"><button type="button" className="fav-action" onClick={() => togglePin(i.key)} aria-label={`Remove ${i.label} from favorites`}><X aria-hidden /></button></Tip>
            </span>
          ) : (
            <Tip title="Unfavorite" placement="left">
              <button type="button" className="fav-star" onClick={() => togglePin(i.key)} aria-label={`Remove ${i.label} from favorites`}>
                <Star aria-hidden fill="currentColor" />
              </button>
            </Tip>
          )}
        </div>
      ))}
    </section>
  );

  const showStart = searchFocused && !searching && (recentItems.length > 0 || pinnedItems.length > 0);

  return (
    <div className={`shell ${dark ? 'dark-mode' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="shell-header">
        <div className="header-left">
          <Tip title={`Navigation menu${k('nav')}`}>
            <button type="button" className="icon-button sidebar-toggle" onClick={toggleSidebar}
              aria-label="Navigation menu" aria-expanded={!collapsed}>
              <Menu aria-hidden />
            </button>
          </Tip>
          <Tip title={`${BRAND.company} ${BRAND.product}: dashboard`}>
            <button type="button" className="brand" onClick={() => go('/')}
              aria-label={`${BRAND.company} ${BRAND.product}: go to the dashboard`}>
              <BrandMark size={24} />
              <span className="brand-name">{BRAND.company}</span>
            </button>
          </Tip>
        </div>

        <div
          className={`header-search ${searchOpen ? 'is-open' : ''}`}
          role="search"
          onFocus={() => setSearchFocused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) { setQuery(''); setSearchOpen(false); setSearchFocused(false); }
          }}
          onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }}
        >
          <Tip title={searchOpen ? 'Close search' : `Search${k('search')}`}>
            <button type="button" className="icon-button search-toggle" aria-label={searchOpen ? 'Close search' : 'Open search'}
              aria-expanded={searchOpen}
              onClick={() => { setSearchOpen((o) => !o); setTimeout(() => searchInput.current?.focus(), 0); }}>
              <Search aria-hidden />
            </button>
          </Tip>
          <div className="search-field" onClick={() => searchInput.current?.focus()}>
            <input
              ref={searchInput}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && firstHit) openHit(firstHit.to); }}
              placeholder={`Search${k('search')} for pages, APIs, designs and requests`}
              aria-label="Search pages, APIs, designs and requests"
              autoComplete="off"
              aria-controls="header-search-results"
            />
            <button type="button" className="search-submit" onMouseDown={(e) => e.preventDefault()}
              onClick={() => (firstHit ? openHit(firstHit.to) : searchInput.current?.focus())}>
              <Search aria-hidden /> Search
            </button>
          </div>
          {(searching || showStart) && (
            <div className="search-results" id="header-search-results">
              {showStart && recentItems.length > 0 && (
                <section>
                  <h3>Recently visited</h3>
                  <ul>
                    {recentItems.map((i) => (
                      <li key={i.key}>
                        <button type="button" onClick={() => openHit(i.key)}>
                          <History aria-hidden />
                          <span className="hit-text"><span className="hit-label">{i.label}</span><small>{groupOf.get(i.key)}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {showStart && pinnedItems.length > 0 && (
                <section>
                  <h3>Your favorites</h3>
                  <ul>
                    {pinnedItems.map((i) => (
                      <li key={i.key}>
                        <button type="button" onClick={() => openHit(i.key)}>
                          <Star aria-hidden />
                          <span className="hit-text"><span className="hit-label">{i.label}</span><small>{groupOf.get(i.key)}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {results.map((g) => (
                <section key={g.group}>
                  <h3>{g.group}</h3>
                  <ul>
                    {g.hits.map((h) => (
                      <li key={h.key}>
                        <button type="button" onClick={() => openHit(h.to)}>
                          <h.icon aria-hidden />
                          <span className="hit-text"><span className="hit-label">{h.label}</span>{h.hint && <small>{h.hint}</small>}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {searching && !totalHits && (
                <p className="search-empty">{searchLoading ? 'Searching…' : `Nothing matches “${query.trim()}”. Try an API name, a domain or a page.`}</p>
              )}
            </div>
          )}
        </div>

        <div className="top-right" ref={topRight}>
          <Tip title={`Notifications${k('notifications')}`} off={menu === 'notifications'}>
            <button type="button" className={`icon-button notification-button ${menu === 'notifications' ? 'is-open' : ''}`}
              onClick={() => toggleMenu('notifications')}
              aria-label={`Notifications${notif?.unread ? ` (${notif.unread} unread)` : ''}`}
              aria-expanded={menu === 'notifications'}>
              {notif?.unread ? <span className="notif-count" aria-hidden>{notif.unread > 99 ? '99+' : notif.unread}</span> : <Bell aria-hidden />}
            </button>
          </Tip>
          <Tip title={`Settings and utilities${k('utilities')}`} off={menu === 'utilities'}>
            <button type="button" className={`icon-button ${menu === 'utilities' ? 'is-open' : ''}`} onClick={() => toggleMenu('utilities')}
              aria-label="Settings and utilities" aria-haspopup="menu" aria-expanded={menu === 'utilities'}>
              <MoreVertical aria-hidden />
            </button>
          </Tip>
          <Tip placement="bottomRight" off={menu === 'profile'} title={<>Account: {user?.name}<span className="gc-tip-sub">({user?.email})</span></>}>
            <button type="button" className="avatar" onClick={() => toggleMenu('profile')}
              aria-label="Open profile" aria-expanded={menu === 'profile'}>
              {initials(user?.name)}
            </button>
          </Tip>

          {menu === 'notifications' && (
            <section className="top-menu notifications-menu" aria-label="Notifications">
              <div className="top-menu-heading">
                <h2>Notifications</h2>
                {!!notif?.unread && (
                  <Tip title="Mark all as read">
                    <button type="button" className="text-button" onClick={markAllRead}><CheckCheck aria-hidden /> Mark all read</button>
                  </Tip>
                )}
              </div>
              <div className="notification-list">
                {recentNotifications.length === 0 && (
                  <p className="top-menu-empty">You're all caught up. Updates about your designs, requests and apps appear here.</p>
                )}
                {recentNotifications.map((n) => {
                  const tone = notificationTone(n.title);
                  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'bad' ? AlertCircle : Info;
                  return (
                    <button key={n.id} type="button" className={`notification-item ${n.read ? '' : 'is-unread'}`} onClick={() => openNotification(n)}>
                      <Icon className={`is-${tone}`} aria-hidden />
                      <b>{n.title}</b>
                      <small title={fmtDate(n.created_at)}>{ago(n.created_at)}</small>
                      {n.body && <span>{n.body}</span>}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="view-all-notifications" onClick={() => { setMenu(null); go('/notifications'); }}>
                View all notifications
              </button>
            </section>
          )}

          {menu === 'utilities' && (
            <section className="top-menu utilities-menu" aria-label="Settings and utilities">
              <div className="menu-group">
                <button type="button" className="menu-item" onClick={() => openDialog('appearance')}><Palette aria-hidden /> Appearance</button>
                <button type="button" className="menu-item" onClick={() => openDialog('shortcuts')}><Keyboard aria-hidden /> Keyboard shortcuts</button>
              </div>
              <div className="menu-group">
                <button type="button" className="menu-item" onClick={() => { setMenu(null); go('/guidelines'); }}><BookOpen aria-hidden /> Guidelines &amp; rules</button>
                <button type="button" className="menu-item" onClick={() => { setMenu(null); go('/notifications'); }}><Bell aria-hidden /> Notification history</button>
                {hasRole('ADMIN') && (
                  <button type="button" className="menu-item" onClick={() => { setMenu(null); go('/admin/integrations'); }}><Server aria-hidden /> Integration health</button>
                )}
              </div>
              <div className="menu-group">
                <button type="button" className="menu-item" onClick={() => openDialog('about')}>
                  <Info aria-hidden />
                  <span className="menu-item-text">About this portal<small>{BRAND.company} {BRAND.product}</small></span>
                </button>
              </div>
            </section>
          )}

          {menu === 'profile' && (
            <section className="top-menu profile-menu" aria-label="Account menu">
              <div className="profile-summary">
                <span className="profile-avatar-large" aria-hidden>{initials(user?.name)}</span>
                <div>
                  <strong>{user?.name}</strong>
                  <small>{user?.email}</small>
                  <div className="profile-roles" aria-label="Roles">
                    {user?.roles.map((r) => <Tag key={r} bordered={false} color="blue">{r.replace(/_/g, ' ')}</Tag>)}
                  </div>
                  {user?.team && <div className="profile-team">Team: {user.team}</div>}
                </div>
              </div>
              <div className="menu-group">
                <button type="button" className="menu-item" onClick={() => { setMenu(null); go('/notifications'); }}><Bell aria-hidden /> Notification history</button>
                <button type="button" className="menu-item" onClick={() => openDialog('appearance')}><Palette aria-hidden /> Appearance</button>
                <button type="button" className="menu-item" onClick={() => openDialog('shortcuts')}><Keyboard aria-hidden /> Keyboard shortcuts</button>
              </div>
              <div className="profile-footer">
                <button type="button" className="pill-button" onClick={() => { logout(); nav('/login', { state: { switchAccount: true } }); }}>Switch account</button>
                <button type="button" className="pill-button" onClick={() => { logout(); nav('/login'); }}>Sign out</button>
              </div>
            </section>
          )}
        </div>
      </header>

      <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Main navigation">
        {/* Product row, as the console shows "Apigee" above its menu: product mark + name (to the dashboard) and the toggle */}
        <div className="product-head">
          {/* In the icon rail the toggle lies over the mark and takes its place on hover, as in the console */}
          <Link to="/" className="product-link" onClick={closeDrawerOnSmallScreen} aria-label={`${BRAND.product}: dashboard`}>
            <ProductMark size={26} />
            <span className="product-name">{BRAND.product}</span>
          </Link>
          <Tip title={`Toggle ${BRAND.product} navigation menu`} placement={collapsed ? 'right' : 'bottom'}>
            <button type="button" className="product-toggle" onClick={toggleSidebar}
              aria-label={`Toggle ${BRAND.product} navigation menu`} aria-expanded={!collapsed}>
              {collapsed ? <PanelLeftOpen aria-hidden /> : (
                <>
                  <PanelLeft aria-hidden className="pt-rest" />
                  <PanelLeftClose aria-hidden className="pt-active" />
                </>
              )}
            </button>
          </Tip>
        </div>
        {/* Only the menu below scrolls: the product row stays put above it, as "Apigee" does in the console */}
        <div className="sidebar-scroll">
        {favorites}
        {groups.map((g, gi) => {
          const folded = !collapsed && foldedGroups.includes(g.label);
          return (
            <Fragment key={g.label}>
              {gi > 0 && <hr />}
              <Tip title={`${folded ? 'Expand' : 'Collapse'} ${g.label}`} placement="right">
                <button type="button" className="nav-section nav-section-toggle" aria-expanded={!folded} onClick={() => toggleGroup(g.label)}>
                  {g.label}
                  {folded ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
                </button>
              </Tip>
              {!folded && g.items.map((i) => navButton(i))}
            </Fragment>
          );
        })}
        </div>
      </aside>

      {/* Phone/tablet: tapping outside the open drawer closes it. */}
      {!collapsed && <div className="sidebar-backdrop" aria-hidden onClick={() => setCollapsed(true)} />}

      <main className="shell-main" id="main-content" tabIndex={-1}>
        {crumbs && <Breadcrumb className="shell-breadcrumb" items={crumbs} />}
        <Suspense fallback={<ListSkeleton rows={4} />}>
          <Outlet />
        </Suspense>
      </main>

      <AppearanceDialog open={dialog === 'appearance'} onClose={() => setDialog(null)} onSaved={setSnack} />
      <ShortcutsDialog open={dialog === 'shortcuts'} disabled={shortcutsOff} onClose={() => setDialog(null)}
        onSave={(off) => { setShortcutsOff(off); writeDisabledShortcuts(off); setDialog(null); setSnack('Keyboard shortcut preferences saved'); }} />
      <Modal open={dialog === 'about'} onCancel={() => setDialog(null)} footer={null} title={`About the ${BRAND.company} ${BRAND.product}`}>
        <p>One place to take an API on Apigee X from design to consumers, with governance at each step:</p>
        <ol style={{ paddingLeft: 20, lineHeight: 1.8 }}>
          <li>Designers upload or generate an OpenAPI spec; the governance check runs as they type.</li>
          <li>Approvers and Security review the design; Confluence pages are generated.</li>
          <li>Developers configure the proxy; after review the portal provisions Apigee, GitHub and Jenkins.</li>
          <li>Publishers list the API in the catalog, where consumers request access and try it in the sandbox.</li>
        </ol>
        {byKey.has('/lifecycle') && <p>Follow any API from draft to consumers on the <Link to="/lifecycle" onClick={() => setDialog(null)}>API Lifecycle</Link> page (staff roles).</p>}
      </Modal>
      <Snackbar message={snack} onClose={closeSnack} />
    </div>
  );
}
