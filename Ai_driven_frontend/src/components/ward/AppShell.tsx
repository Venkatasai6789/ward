import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  LayoutGrid,
  AlertTriangle,
  Radio,
  ShieldCheck,
  GitBranch,
  Flame,
  BookOpen,
  Blocks,
  Settings,
  Search,
  Sun,
  Moon,
  Bell,
  ChevronRight,
  ChevronDown,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { WardMark, WardWordmark } from './WardLogo';
import { CommandPalette } from './CommandPalette';
import { useWard } from '../../context/WardContext';

interface NavEntry {
  to: string;
  label: string;
  group: 'Core' | 'Infrastructure' | 'Workspace';
  icon: React.ComponentType<{ className?: string }>;
  badgeKey?: 'approvals' | 'alerts';
}

const CORE_NAV: NavEntry[] = [
  { to: '/', label: 'Agent', group: 'Core', icon: Sparkles },
  { to: '/overview', label: 'Overview', group: 'Core', icon: LayoutGrid },
  { to: '/incidents', label: 'Incidents', group: 'Core', icon: AlertTriangle },
  { to: '/alerts', label: 'Alerts', group: 'Core', icon: Radio, badgeKey: 'alerts' },
  { to: '/approvals', label: 'Approvals', group: 'Core', icon: ShieldCheck, badgeKey: 'approvals' },
];

const INFRA_NAV: NavEntry[] = [
  { to: '/topology', label: 'Flow & Topology', group: 'Infrastructure', icon: GitBranch },
  { to: '/chaos', label: 'Chaos Lab', group: 'Infrastructure', icon: Flame },
  { to: '/runbooks', label: 'Runbooks', group: 'Infrastructure', icon: BookOpen },
  { to: '/skills', label: 'Skills', group: 'Infrastructure', icon: Blocks },
];

const WORKSPACE_NAV: NavEntry[] = [
  { to: '/settings', label: 'Settings', group: 'Workspace', icon: Settings },
];

const NAV_GROUPS: Array<{ key: 'Core' | 'Infrastructure' | 'Workspace'; title?: string; items: NavEntry[] }> = [
  { key: 'Core', items: CORE_NAV },
  { key: 'Infrastructure', title: 'Infrastructure', items: INFRA_NAV },
  { key: 'Workspace', title: 'Workspace', items: WORKSPACE_NAV },
];

function isRouteActive(pathname: string, target: string) {
  if (target === '/') return pathname === '/';
  return pathname === target || pathname.startsWith(`${target}/`);
}

function getBreadcrumb(pathname: string): { group: string; page: string; groupTo: string } {
  if (pathname === '/') return { group: 'Core', page: 'Agent', groupTo: '/' };
  if (pathname.startsWith('/incidents/')) {
    return { group: 'Incidents', page: pathname.split('/')[2]?.slice(0, 12) || 'Detail', groupTo: '/incidents' };
  }
  const all = [...CORE_NAV, ...INFRA_NAV, ...WORKSPACE_NAV];
  const match = all.find((n) => isRouteActive(pathname, n.to));
  if (match) return { group: match.group, page: match.label, groupTo: match.to };
  return { group: 'Core', page: 'Overview', groupTo: '/overview' };
}

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    isDark,
    toggleTheme,
    isConnected,
    backendStatus,
    apiError,
    approvals,
    alerts,
    setCommandOpen,
    toasts,
    dismissToast,
  } = useWard();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [workspaceGroupOpen, setWorkspaceGroupOpen] = useState(true);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const firingAlertsCount = alerts.filter((a) =>
    ['ACTIVE', 'FIRING', 'OPEN', 'INVESTIGATING'].includes((a.status || '').toUpperCase())
  ).length;
  const pendingApprovalsCount = approvals.counts.pending;

  const badgeFor = (key?: 'approvals' | 'alerts') => {
    if (key === 'approvals' && pendingApprovalsCount > 0) return pendingApprovalsCount;
    if (key === 'alerts' && firingAlertsCount > 0) return firingAlertsCount;
    return undefined;
  };

  const crumb = getBreadcrumb(location.pathname);

  const statusDotColor =
    backendStatus === 'online'
      ? 'var(--status-ok)'
      : backendStatus === 'degraded'
      ? 'var(--status-warn)'
      : 'var(--status-crit)';

  const statusLabel =
    backendStatus === 'online'
      ? isConnected
        ? 'Live stream'
        : 'API connected'
      : backendStatus === 'degraded'
      ? 'DB unreachable'
      : 'API offline';

  const renderExpandedNav = (isMobile = false) => (
    <nav aria-label="Primary navigation" className="flex flex-col gap-5 px-3 pb-4 overflow-y-auto flex-1">
      {NAV_GROUPS.map((group) => {
        const isCollapsible = group.key === 'Workspace';
        const showItems = !isCollapsible || workspaceGroupOpen;
        return (
          <div
            key={group.key}
            className={
              group.title
                ? 'pt-4 border-t border-[var(--border-subtle)] flex flex-col gap-1'
                : 'flex flex-col gap-0.5'
            }
          >
            {group.title &&
              (isCollapsible ? (
                <button
                  type="button"
                  onClick={() => setWorkspaceGroupOpen((o) => !o)}
                  className="px-2.5 pb-1 flex items-center justify-between text-[12px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                  aria-expanded={workspaceGroupOpen}
                >
                  <span>{group.title}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${workspaceGroupOpen ? '' : '-rotate-90'}`}
                  />
                </button>
              ) : (
                <div className="px-2.5 pb-1 text-[12px] font-medium text-[var(--ink-muted)]">
                  {group.title}
                </div>
              ))}

            {showItems &&
              group.items.map((item) => {
                const active = isRouteActive(location.pathname, item.to);
                const count = badgeFor(item.badgeKey);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={isMobile ? () => setMobileMenuOpen(false) : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`ward-press h-[36px] px-2.5 rounded-[10px] flex items-center justify-between text-[14px] ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]/80'
                    }`}
                    style={active ? { boxShadow: 'var(--shadow-pill)' } : undefined}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <item.icon
                        className={`w-[15px] h-[15px] shrink-0 ${
                          active ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-muted)]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof count === 'number' && (
                      <span className="min-w-[24px] h-[22px] px-1.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-mono tabular-nums text-[var(--ink-primary)] inline-flex items-center justify-center">
                        {count}
                      </span>
                    )}
                  </Link>
                );
              })}
          </div>
        );
      })}

      {/* Bottom Live Status strip */}
      <div className="mt-auto pt-3 border-t border-[var(--border-subtle)]">
        <Link
          to="/settings?tab=connections"
          title={apiError || statusLabel}
          className="px-2.5 py-2 rounded-[10px] bg-[var(--bg-surface)]/70 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] flex items-center justify-between gap-2 text-[12.5px] transition-colors"
        >
          <span className="inline-flex items-center gap-2 text-[var(--ink-secondary)] min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: statusDotColor }}
              aria-hidden="true"
            />
            <span className="truncate">{statusLabel}</span>
          </span>
          <span className="text-[12px] font-mono text-[var(--ink-muted)] shrink-0">v1</span>
        </Link>
      </div>
    </nav>
  );

  const renderCollapsedNav = () => (
    <nav aria-label="Primary navigation" className="flex flex-col items-center gap-1.5 px-2 pb-3 overflow-y-auto flex-1 w-full">
      {NAV_GROUPS.map((group, gIdx) => (
        <React.Fragment key={group.key}>
          {gIdx > 0 && <div className="w-7 h-[1px] bg-[var(--border-subtle)] my-1.5 shrink-0" aria-hidden="true" />}
          {group.items.map((item) => {
            const active = isRouteActive(location.pathname, item.to);
            const count = badgeFor(item.badgeKey);
            return (
              <Link
                key={item.to}
                to={item.to}
                title={typeof count === 'number' ? `${item.label} (${count})` : item.label}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`ward-press relative w-[38px] h-[36px] rounded-[10px] inline-flex items-center justify-center shrink-0 ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]/80'
                }`}
                style={active ? { boxShadow: 'var(--shadow-pill)' } : undefined}
              >
                <item.icon className="w-[16px] h-[16px]" />
                {typeof count === 'number' && (
                  <span
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-[var(--bg-rail)]"
                    style={{
                      backgroundColor: item.badgeKey === 'alerts' ? 'var(--status-crit)' : 'var(--status-warn)',
                    }}
                    aria-hidden="true"
                  />
                )}
              </Link>
            );
          })}
        </React.Fragment>
      ))}

      <div className="mt-auto pt-3 w-full flex flex-col items-center gap-2 border-t border-[var(--border-subtle)]">
        <Link
          to="/settings?tab=connections"
          title={apiError || statusLabel}
          aria-label={statusLabel}
          className="w-8 h-8 rounded-[8px] inline-flex items-center justify-center hover:bg-[var(--bg-subtle)]"
        >
          <span
            className="w-2.5 h-2.5 rounded-full"
            style={{ backgroundColor: statusDotColor }}
          />
        </Link>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen h-screen w-screen overflow-hidden flex bg-[var(--bg-rail)] text-[var(--ink-primary)]">
      {/* 1. Single Unified Collapsible Sidebar (Desktop) — zero duplicate icon rail */}
      <aside
        aria-label="Workspace sidebar"
        className={`hidden md:flex flex-col shrink-0 select-none transition-[width] duration-200 ease-out overflow-hidden ${
          sidebarOpen ? 'w-[236px]' : 'w-[68px]'
        }`}
      >
        {/* Top brand row */}
        <div
          className={`h-[72px] shrink-0 flex items-center ${
            sidebarOpen ? 'px-4 justify-between' : 'justify-center px-2'
          }`}
        >
          {sidebarOpen ? (
            <>
              <Link to="/" className="hover:opacity-85 transition-opacity min-w-0">
                <WardWordmark markSize={22} />
              </Link>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="ward-press w-7 h-7 rounded-[7px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </>
          ) : (
            <Link
              to="/"
              aria-label="Ward home"
              title="Ward"
              className="ward-press w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <WardMark size={24} />
            </Link>
          )}
        </div>

        {/* Navigation body */}
        <div className="flex-1 min-h-0 flex flex-col">
          {sidebarOpen ? renderExpandedNav(false) : renderCollapsedNav()}
        </div>

        {/* Expand toggle shown cleanly at bottom only when collapsed */}
        {!sidebarOpen && (
          <div className="pb-4 pt-1 flex justify-center shrink-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="ward-press w-[38px] h-[34px] rounded-[9px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              style={{ boxShadow: '0 0 0 1px var(--border-subtle)' }}
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex bg-black/40" onClick={() => setMobileMenuOpen(false)}>
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-[260px] h-full bg-[var(--bg-rail)] border-r border-[var(--border-subtle)] flex flex-col"
          >
            <div className="h-[64px] px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
              <WardWordmark markSize={22} />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="w-8 h-8 rounded-[8px] inline-flex items-center justify-center text-[var(--ink-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="pt-4 flex flex-col flex-1 min-h-0">{renderExpandedNav(true)}</div>
          </aside>
        </div>
      )}

      {/* 2. Floating Rounded-14px Workspace Frame (clean, single column) */}
      <div
        className="flex-1 flex flex-col min-w-0 h-full md:h-[calc(100vh-24px)] md:my-3 md:mr-3 md:rounded-[14px] overflow-hidden bg-[var(--bg-canvas)]"
        style={{ boxShadow: 'var(--shadow-frame)' }}
      >
        <header className="h-[64px] md:h-[68px] px-4 md:px-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-canvas)]">
          {/* Left: Mobile menu + Breadcrumb */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden w-8 h-8 rounded-[8px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-[14px]">
              <Link
                to={crumb.groupTo}
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors hidden sm:inline truncate"
              >
                {crumb.group}
              </Link>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] hidden sm:inline shrink-0" aria-hidden="true" />
              <span className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-subtle)] text-[var(--ink-primary)] font-medium text-[14px] truncate">
                {crumb.page}
              </span>
            </nav>
          </div>

          {/* Right: Search ⌘K + Sun/Moon Pill Toggle + Bell + Avatar */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Search commands and pages"
              className="ward-press h-[32px] w-9 sm:w-[220px] lg:w-[272px] px-2.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] flex items-center justify-between gap-2 text-[var(--ink-muted)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline text-[13.5px] truncate">Search…</span>
              </span>
              <kbd className="hidden sm:inline-flex items-center px-1.5 h-[22px] rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--ink-secondary)]">
                ⌘K
              </kbd>
            </button>

            {/* Tactile Light/Dark switch */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light theme' : 'Dark theme'}
              className="ward-press relative w-[64px] h-[32px] rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-[2px] flex items-center justify-between cursor-pointer shrink-0"
            >
              <span
                className="w-[28px] h-[26px] rounded-[7px] inline-flex items-center justify-center transition-colors"
                style={
                  !isDark
                    ? { background: 'radial-gradient(circle at 50% 45%, #111214 0%, #24262C 70%, #444750 100%)', color: '#FFFFFF' }
                    : { color: 'var(--ink-muted)' }
                }
              >
                <Sun className="w-3.5 h-3.5" />
              </span>
              <span
                className="w-[28px] h-[26px] rounded-[7px] inline-flex items-center justify-center transition-colors"
                style={
                  isDark
                    ? { background: 'radial-gradient(circle at 50% 45%, #F5F4F2 0%, #E0DDD8 100%)', color: '#111214' }
                    : { color: 'var(--ink-muted)' }
                }
              >
                <Moon className="w-3.5 h-3.5" />
              </span>
            </button>

            {/* Notifications bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Notifications"
                className="ward-press relative w-[32px] h-[32px] rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] inline-flex items-center justify-center text-[var(--ink-secondary)] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {pendingApprovalsCount + firingAlertsCount > 0 && (
                  <span
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full"
                    style={{ backgroundColor: 'var(--status-crit)' }}
                    aria-hidden="true"
                  />
                )}
              </button>

              {notifOpen && (
                <div
                  className="absolute right-0 top-[40px] w-[300px] rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] z-40 overflow-hidden"
                  style={{ boxShadow: 'var(--shadow-popover)' }}
                >
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[13px] font-medium">
                    <span>Notifications</span>
                    <span className="text-[12px] text-[var(--ink-muted)] font-mono tabular-nums">
                      {pendingApprovalsCount + firingAlertsCount}
                    </span>
                  </div>
                  <div className="max-h-[260px] overflow-y-auto">
                    {backendStatus === 'offline' ? (
                      <div className="px-4 py-6 text-center text-[13px] text-[var(--ink-muted)]">
                        <AlertCircle className="w-5 h-5 mx-auto mb-1.5 text-[var(--status-crit)]" />
                        Backend API offline — unable to load alerts.
                      </div>
                    ) : pendingApprovalsCount === 0 && firingAlertsCount === 0 ? (
                      <div className="px-4 py-6 text-center text-[13px] text-[var(--ink-muted)]">
                        <CheckCircle2 className="w-5 h-5 mx-auto mb-1.5 text-[var(--status-ok)]" />
                        All clear — no pending actions.
                      </div>
                    ) : (
                      <>
                        {pendingApprovalsCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              navigate('/approvals');
                              setNotifOpen(false);
                            }}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-subtle)] border-b border-[var(--border-row)] cursor-pointer"
                          >
                            <div className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                              {pendingApprovalsCount} pending approval{pendingApprovalsCount === 1 ? '' : 's'}
                            </div>
                            <div className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                              Review proposed remediation commands
                            </div>
                          </button>
                        )}
                        {alerts.slice(0, 4).map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => {
                              navigate(a.incident_id ? `/incidents/${a.incident_id}` : '/alerts');
                              setNotifOpen(false);
                            }}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-subtle)] border-b border-[var(--border-row)] cursor-pointer"
                          >
                            <div className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                              {a.title}
                            </div>
                            <div className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                              {a.service} · {a.timeAgo}
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Operator Avatar menu */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((o) => !o)}
                aria-label="Operator profile menu"
                className="ward-press w-[32px] h-[32px] rounded-[10px] bg-[var(--bg-inverse)] text-[var(--ink-inverse)] text-[12px] font-semibold inline-flex items-center justify-center cursor-pointer"
              >
                VS
              </button>
              {profileOpen && (
                <div
                  className="absolute right-0 top-[40px] w-[240px] rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2 z-40"
                  style={{ boxShadow: 'var(--shadow-popover)' }}
                >
                  <div className="px-2.5 py-2 border-b border-[var(--border-row)] mb-1">
                    <div className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Venkat</div>
                    <div className="text-[12px] text-[var(--ink-muted)]">Primary On-Call · SRE</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigate('/settings');
                      setProfileOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-[8px] text-left text-[13.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    Workspace settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleTheme();
                      setProfileOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-[8px] text-left text-[13.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    Switch to {isDark ? 'light' : 'dark'} theme
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main scrollable page viewport */}
        <main id="main-content" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
          {children}
        </main>
      </div>

      {/* Global Command Palette */}
      <CommandPalette />

      {/* Live Toast Region */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-[340px] w-[calc(100vw-2rem)] pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-3 flex items-start justify-between gap-3"
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-[var(--ink-primary)]">{t.title}</div>
              {t.description && (
                <div className="text-[12.5px] text-[var(--ink-muted)] mt-0.5 leading-snug">{t.description}</div>
              )}
              {t.actionTo && t.actionLabel && (
                <Link
                  to={t.actionTo}
                  onClick={() => dismissToast(t.id)}
                  className="inline-block mt-1.5 text-[12.5px] font-medium text-[var(--ink-primary)] underline underline-offset-2"
                >
                  {t.actionLabel}
                </Link>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
