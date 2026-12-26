import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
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
  ArrowRight,
} from 'lucide-react';
import { useWard } from '../../context/WardContext';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  to: string;
  icon: React.ReactNode;
}

export const CommandPalette: React.FC = () => {
  const { isCommandOpen, setCommandOpen, incidents } = useWard();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const navigate = useNavigate();

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      { id: 'nav-agent', group: 'Screens', label: 'Agent Home', hint: 'Chat & GenUI', to: '/', icon: <Sparkles className="w-4 h-4" /> },
      { id: 'nav-overview', group: 'Screens', label: 'Overview', hint: 'KPIs & SLA gauge', to: '/overview', icon: <LayoutGrid className="w-4 h-4" /> },
      { id: 'nav-incidents', group: 'Screens', label: 'Incidents', hint: 'Active & history', to: '/incidents', icon: <AlertTriangle className="w-4 h-4" /> },
      { id: 'nav-alerts', group: 'Screens', label: 'Alerts', hint: 'Live telemetry stream', to: '/alerts', icon: <Radio className="w-4 h-4" /> },
      { id: 'nav-approvals', group: 'Screens', label: 'Approvals', hint: 'Human-in-the-loop gate', to: '/approvals', icon: <ShieldCheck className="w-4 h-4" /> },
      { id: 'nav-topology', group: 'Infrastructure', label: 'Flow & Topology', hint: 'Agentic directed graph', to: '/topology', icon: <GitBranch className="w-4 h-4" /> },
      { id: 'nav-chaos', group: 'Infrastructure', label: 'Chaos Lab', hint: 'Fault simulations', to: '/chaos', icon: <Flame className="w-4 h-4" /> },
      { id: 'nav-runbooks', group: 'Infrastructure', label: 'Runbooks', hint: 'pgvector SOP catalog', to: '/runbooks', icon: <BookOpen className="w-4 h-4" /> },
      { id: 'nav-skills', group: 'Infrastructure', label: 'Skills', hint: 'Search skills.sh', to: '/skills', icon: <Blocks className="w-4 h-4" /> },
      { id: 'nav-settings', group: 'Workspace', label: 'Settings', hint: 'Integrations & theme', to: '/settings', icon: <Settings className="w-4 h-4" /> },
    ];

    const incItems: CommandItem[] = incidents.slice(0, 6).map((inc) => ({
      id: `inc-${inc.id}`,
      group: 'Incidents',
      label: inc.title,
      hint: `${inc.severity} · ${inc.status}`,
      to: `/incidents/${inc.id}`,
      icon: <AlertTriangle className="w-4 h-4" />,
    }));

    return [...base, ...incItems];
  }, [incidents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        i.hint.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (!isCommandOpen) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [isCommandOpen]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!isCommandOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCommandOpen(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        navigate(filtered[activeIdx].to);
        setCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isCommandOpen, filtered, activeIdx, navigate, setCommandOpen]);

  // Zero animation on keyboard command palette (Emil design-eng rule)
  if (!isCommandOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/40 backdrop-blur-[2px]"
      onClick={() => setCommandOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="flex items-center gap-2.5 px-4 h-[52px] border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a screen, incident, or search skills…"
            aria-label="Search commands"
            className="flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          <kbd className="text-[12px] font-mono px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto py-2 px-2">
          {filtered.length === 0 && query.trim() ? (
            <button
              type="button"
              onClick={() => {
                navigate(`/skills?q=${encodeURIComponent(query.trim())}`);
                setCommandOpen(false);
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-[10px] text-left bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-[14px] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Blocks className="w-4 h-4 text-[var(--ink-muted)]" />
                <span>Search skills.sh for “{query.trim()}”</span>
              </span>
              <ArrowRight className="w-4 h-4 text-[var(--ink-muted)]" />
            </button>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  navigate(item.to);
                  setCommandOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] text-left cursor-pointer ${
                  idx === activeIdx
                    ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <span className="text-[var(--ink-muted)] shrink-0">{item.icon}</span>
                  <span className="text-[14px] font-medium truncate">{item.label}</span>
                </span>
                <span className="text-[12px] text-[var(--ink-muted)] shrink-0">{item.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
