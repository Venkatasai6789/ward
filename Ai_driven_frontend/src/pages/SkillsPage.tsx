import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Blocks,
  Check,
  Copy,
  Eye,
  LayoutGrid,
  List,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { SkillItem } from '../types';
import {
  Button,
  EmptyState,
  PageHeader,
  SegmentedTabs,
  SkeletonBlock,
  StatusPill,
  TabOption,
} from '../components/ward/ui';
import {
  SkillCard,
  SkillDetailDrawer,
  formatInstallCount,
  getSkillCliCommand,
  resolveSkillTrust,
} from '../components/genui/SkillCard';
import { ApiService } from '../services/api';
import { useWard } from '../context/WardContext';

type SkillTab = 'all' | 'attached' | 'frontend' | 'sre' | 'security' | 'verified';

const VALID_TABS: SkillTab[] = ['all', 'attached', 'frontend', 'sre', 'security', 'verified'];

function matchesCategoryTab(skill: SkillItem, tab: SkillTab): boolean {
  const cat = (skill.category || '').toLowerCase();
  const hay = `${skill.name} ${skill.slug} ${skill.repo} ${skill.description} ${cat}`.toLowerCase();

  if (tab === 'frontend') {
    return (
      cat.includes('front') ||
      cat.includes('ui') ||
      cat.includes('web') ||
      /\b(react|next|tailwind|css|ui|design|frontend|accessibility)\b/.test(hay)
    );
  }
  if (tab === 'sre') {
    return (
      cat.includes('sre') ||
      cat.includes('infra') ||
      cat.includes('ops') ||
      cat.includes('data') ||
      /\b(kubernetes|k8s|postgres|pgvector|pgbouncer|prometheus|slo|docker|sre|incident|infra|cloud)\b/.test(
        hay
      )
    );
  }
  if (tab === 'security') {
    return (
      cat.includes('sec') ||
      /\b(security|owasp|waf|auth|audit|firewall|ebpf|cve|vulnerability)\b/.test(hay)
    );
  }
  if (tab === 'verified') {
    return resolveSkillTrust(skill).level === 'verified';
  }
  return true;
}

export const SkillsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { attachedSkills, toggleAttachSkill, pushToast } = useWard();

  const initialQ = searchParams.get('q') || '';
  const rawTab = (searchParams.get('tab') || 'all').toLowerCase() as SkillTab;
  const initialTab: SkillTab = VALID_TABS.includes(rawTab) ? rawTab : 'all';

  const [query, setQuery] = useState(initialQ);
  const [activeTab, setActiveTab] = useState<SkillTab>(initialTab);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [catalogSource, setCatalogSource] = useState<'live' | 'unavailable'>('live');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedSkill, setSelectedSkill] = useState<SkillItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sync inbound URL changes (e.g. from CommandPalette or AgentHomePage links)
  useEffect(() => {
    const urlQ = searchParams.get('q') || '';
    const urlTab = (searchParams.get('tab') || 'all').toLowerCase() as SkillTab;
    setQuery((prev) => (prev !== urlQ ? urlQ : prev));
    if (VALID_TABS.includes(urlTab)) {
      setActiveTab((prev) => (prev !== urlTab ? urlTab : prev));
    }
  }, [searchParams]);

  const updateUrlParams = (nextQ: string, nextTab: SkillTab) => {
    const next = new URLSearchParams();
    if (nextQ.trim()) next.set('q', nextQ.trim());
    if (nextTab !== 'all') next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  };

  const handleQueryChange = (val: string) => {
    setQuery(val);
    updateUrlParams(val, activeTab);
  };

  const handleTabChange = (tab: SkillTab) => {
    setActiveTab(tab);
    updateUrlParams(query, tab);
  };

  // Debounced live skills.sh discovery via backend proxy (no curated fallback)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const timer = setTimeout(async () => {
      try {
        const res = await ApiService.searchSkills(query.trim(), 24);
        if (cancelled) return;
        if (res && res.catalog_source === 'unavailable') {
          setSkills([]);
          setCatalogSource('unavailable');
          setLoadError(res.error || 'Live skills.sh catalog is currently unreachable.');
        } else {
          setSkills(Array.isArray(res?.skills) ? res.skills : []);
          setCatalogSource('live');
          setLoadError(null);
        }
      } catch (err) {
        if (cancelled) return;
        setSkills([]);
        setCatalogSource('unavailable');
        setLoadError(
          err instanceof Error
            ? `Backend unreachable: ${err.message}`
            : 'Unable to reach /api/v1/skills/search.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, reloadKey]);

  // Combine fetched catalog with attached skills when viewing Attached tab
  const basePool = useMemo(() => {
    if (activeTab === 'attached') {
      const q = query.trim().toLowerCase();
      if (!q) return attachedSkills;
      return attachedSkills.filter((s) =>
        `${s.name} ${s.owner}/${s.repo} ${s.description}`.toLowerCase().includes(q)
      );
    }
    return skills;
  }, [activeTab, attachedSkills, skills, query]);

  const filteredSkills = useMemo(() => {
    if (activeTab === 'all' || activeTab === 'attached') return basePool;
    return basePool.filter((skill) => matchesCategoryTab(skill, activeTab));
  }, [basePool, activeTab]);

  const hasCautionItems = useMemo(
    () => filteredSkills.some((s) => resolveSkillTrust(s).level === 'caution'),
    [filteredSkills]
  );

  const tabs = useMemo<TabOption<SkillTab>[]>(
    () => [
      { value: 'all', label: 'All', count: skills.length },
      { value: 'attached', label: 'Attached', count: attachedSkills.length },
      { value: 'frontend', label: 'Frontend' },
      { value: 'sre', label: 'SRE & Infra' },
      { value: 'security', label: 'Security' },
      { value: 'verified', label: 'Verified' },
    ],
    [skills.length, attachedSkills.length]
  );

  const handleCopyRowCli = async (e: React.MouseEvent, skill: SkillItem) => {
    e.stopPropagation();
    const cmd = getSkillCliCommand(skill);
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(skill.id);
      pushToast({ title: 'CLI command copied', description: cmd, tone: 'neutral' });
      setTimeout(() => setCopiedId((prev) => (prev === skill.id ? null : prev)), 1800);
    } catch {
      pushToast({ title: 'Clipboard unavailable', description: cmd, tone: 'warn' });
    }
  };

  return (
    <div className="flex flex-col min-h-full bg-[var(--bg-canvas)]">
      <PageHeader
        title="Skills"
        subtitle="Discover open agent skills from skills.sh and attach runbook context to Ward."
        actions={
          <>
            <StatusPill tone={catalogSource === 'live' ? 'ok' : 'crit'}>
              {catalogSource === 'live' ? 'skills.sh live' : 'skills.sh unavailable'}
            </StatusPill>
            <StatusPill tone={attachedSkills.length > 0 ? 'info' : 'neutral'} className="tabular-nums">
              {attachedSkills.length} attached
            </StatusPill>
            <Button
              variant="primary"
              onClick={() => {
                const prompt = query.trim()
                  ? `Search skills.sh for ${query.trim()} and recommend safe verified packages`
                  : 'Search skills.sh for Kubernetes, Postgres, and React agent skills';
                navigate(`/?q=${encodeURIComponent(prompt)}`);
              }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask Agent</span>
            </Button>
          </>
        }
      />

      {/* Toolbar: Segmented Tabs + Search Input + Grid/Table Toggle */}
      <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          tabs={tabs}
          value={activeTab}
          onChange={handleTabChange}
          ariaLabel="Skill categories"
        />

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="h-[34px] px-3 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] flex items-center gap-2 flex-1 sm:w-[272px]">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search skills.sh (react, k8s, security)…"
              aria-label="Search skills catalog"
              className="w-full bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => handleQueryChange('')}
                aria-label="Clear search"
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="View mode"
            className="inline-flex items-center p-[2px] rounded-[9px] bg-[var(--bg-rail)] border border-[var(--border-subtle)] shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              className={`ward-press w-[30px] h-[28px] rounded-[7px] inline-flex items-center justify-center cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
              style={viewMode === 'grid' ? { boxShadow: 'var(--shadow-pill)' } : undefined}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              aria-pressed={viewMode === 'table'}
              className={`ward-press w-[30px] h-[28px] rounded-[7px] inline-flex items-center justify-center cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
              style={viewMode === 'table' ? { boxShadow: 'var(--shadow-pill)' } : undefined}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Catalog Viewport */}
      <div className="p-5 flex flex-col gap-4 flex-1">
        {/* Supply-chain Caution Discipline Notice */}
        {hasCautionItems && !loading && (
          <div
            className="rounded-[10px] px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
            style={{
              backgroundColor: 'var(--status-warn-bg)',
              borderColor: 'var(--status-warn-border)',
            }}
          >
            <span className="inline-flex items-center gap-2 text-[var(--ink-primary)]">
              <ShieldAlert className="w-4 h-4 text-[var(--status-warn)] shrink-0" />
              <span>
                Skills with fewer than 100 installs are marked <strong>Caution</strong>. Verify{' '}
                <code className="font-mono">SKILL.md</code> and scripts before running{' '}
                <code className="font-mono">npx skills add</code>.
              </span>
            </span>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3"
              >
                <SkeletonBlock className="h-4 w-2/3" />
                <SkeletonBlock className="h-3 w-1/3" />
                <SkeletonBlock className="h-10 w-full" />
                <SkeletonBlock className="h-7 w-full" />
              </div>
            ))}
          </div>
        ) : filteredSkills.length === 0 ? (
          <EmptyState
            icon={<Blocks className="w-5 h-5" />}
            title={
              activeTab === 'attached'
                ? 'No skills attached yet'
                : catalogSource === 'unavailable'
                ? 'skills.sh catalog unavailable'
                : 'No matching skills'
            }
            description={
              activeTab === 'attached'
                ? 'Attach live skills from skills.sh to enrich Ward agent sessions.'
                : catalogSource === 'unavailable'
                ? loadError || 'Unable to reach live skills.sh via the backend proxy.'
                : 'Try broadening your search terms or switching back to All skills.'
            }
            action={
              catalogSource === 'unavailable' ? (
                <Button variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry live search
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setActiveTab('all');
                    setSearchParams({}, { replace: true });
                  }}
                >
                  View all skills
                </Button>
              )
            }
          />
        ) : viewMode === 'grid' ? (
          /* Responsive 3-Column Card Grid */
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredSkills.map((skill) => (
              <SkillCard key={skill.id} skill={skill} onPreview={setSelectedSkill} />
            ))}
          </div>
        ) : (
          /* Veriq Flush Hairline Table View */
          <div className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[12px] font-medium text-[var(--ink-muted)]">
                  <th className="py-2.5 px-4 font-medium">Skill</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium text-right">Installs</th>
                  <th className="py-2.5 px-4 font-medium">Trust</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSkills.map((skill) => {
                  const trust = resolveSkillTrust(skill);
                  const isAttached = attachedSkills.some((s) => s.id === skill.id);
                  const isCopied = copiedId === skill.id;
                  return (
                    <tr
                      key={skill.id}
                      onClick={() => setSelectedSkill(skill)}
                      className="border-b last:border-b-0 border-[var(--border-row)] hover:bg-[var(--bg-canvas)] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 max-w-[320px]">
                        <div className="text-[14px] font-semibold text-[var(--ink-primary)] truncate">
                          {skill.name}
                        </div>
                        <div className="text-[12.5px] text-[var(--ink-muted)] truncate mt-0.5">
                          {skill.description}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="text-[12.5px] font-mono text-[var(--ink-secondary)]">
                          {skill.owner}/{skill.repo}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums text-[13px] text-[var(--ink-primary)]">
                        {formatInstallCount(skill.installs)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusPill tone={trust.tone}>
                          {trust.level === 'verified' && <ShieldCheck className="w-3.5 h-3.5" />}
                          {trust.level === 'community' && <Users className="w-3.5 h-3.5" />}
                          {trust.level === 'caution' && <ShieldAlert className="w-3.5 h-3.5" />}
                          <span>{trust.label}</span>
                        </StatusPill>
                      </td>
                      <td
                        className="py-3 px-4 whitespace-nowrap text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedSkill(skill)}
                            className="ward-press h-[28px] px-2.5 rounded-[7px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Preview</span>
                          </button>

                          <button
                            type="button"
                            onClick={(e) => handleCopyRowCli(e, skill)}
                            className="ward-press h-[28px] px-2.5 rounded-[7px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                                <span className="text-[var(--status-ok)]">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>CLI</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleAttachSkill(skill)}
                            className={`ward-press h-[28px] px-2.5 rounded-[7px] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                              isAttached
                                ? 'border border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                                : 'bg-[var(--bg-inverse)] text-[var(--ink-inverse)] hover:opacity-90'
                            }`}
                          >
                            {isAttached ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Attached</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>Attach</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Slide-Over SKILL.md Preview Drawer */}
      <SkillDetailDrawer skill={selectedSkill} onClose={() => setSelectedSkill(null)} />
    </div>
  );
};

export default SkillsPage;
