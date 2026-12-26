import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { RunbookItem, RunbookSearchResult } from '../types';
import {
  Button,
  DrawerSheet,
  EmptyState,
  PageHeader,
  SkeletonBlock,
  StatusPill,
} from '../components/ward/ui';
import { useWard } from '../context/WardContext';

const THRESHOLD_OPTIONS = [0.45, 0.55, 0.7] as const;

export const RunbooksPage: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useWard();

  const [runbooks, setRunbooks] = useState<RunbookItem[]>([]);
  const [dataSource, setDataSource] = useState<'postgres' | 'disk' | 'offline'>('offline');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const [query, setQuery] = useState<string>('');
  const [threshold, setThreshold] = useState<number>(0.55);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<RunbookSearchResult[] | null>(null);

  const [selectedRunbook, setSelectedRunbook] = useState<RunbookItem | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const loadRunbooks = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await ApiService.getRunbooks();
      setRunbooks(Array.isArray(res?.items) ? res.items : []);
      setDataSource(res?.source || 'postgres');
    } catch (err) {
      setRunbooks([]);
      setDataSource('offline');
      setLoadError(
        err instanceof Error ? err.message : 'Unable to reach /api/v1/runbooks.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRunbooks();
  }, [loadRunbooks]);

  const cycleThreshold = () => {
    const idx = THRESHOLD_OPTIONS.indexOf(threshold as (typeof THRESHOLD_OPTIONS)[number]);
    const next = THRESHOLD_OPTIONS[(idx + 1) % THRESHOLD_OPTIONS.length];
    setThreshold(next);
  };

  const runSemanticSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) {
      setSearchResults(null);
      setSearchError(null);
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      const res = await ApiService.searchRunbooks(q, 5, threshold);
      setSearchResults(Array.isArray(res?.results) ? res.results : []);
    } catch (err) {
      setSearchResults(null);
      setSearchError(
        err instanceof Error ? err.message : 'Unable to reach /api/v1/runbooks/search.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      pushToast({
        title: 'Command copied',
        description: cmd.slice(0, 56),
        tone: 'ok',
      });
      setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1800);
    } catch {
      pushToast({
        title: 'Copy unavailable',
        description: 'Clipboard permission denied in this context.',
        tone: 'warn',
      });
    }
  };

  const openFromSearchResult = (res: RunbookSearchResult) => {
    const matched =
      runbooks.find(
        (rb) =>
          rb.id === res.id ||
          rb.source_file === res.source_file ||
          res.title.toLowerCase().includes(rb.sop_code.toLowerCase())
      ) || runbooks[0];
    if (matched) setSelectedRunbook(matched);
  };

  const totalChunks = useMemo(
    () => runbooks.reduce((sum, r) => sum + (r.chunk_count || 0), 0),
    [runbooks]
  );

  const sourceLabel =
    dataSource === 'postgres'
      ? 'pgvector'
      : dataSource === 'disk'
      ? 'disk runbooks/*.md'
      : 'offline';

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        title="Runbooks"
        subtitle={`${runbooks.length} SOPs · ${totalChunks} chunks`}
        actions={
          <>
            <StatusPill
              tone={
                dataSource === 'postgres'
                  ? 'ok'
                  : dataSource === 'disk'
                  ? 'info'
                  : 'crit'
              }
            >
              {sourceLabel}
            </StatusPill>
            <Button variant="secondary" onClick={loadRunbooks} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {/* Search & semantic similarity test bar */}
      <form
        onSubmit={runSemanticSearch}
        className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center gap-2.5 bg-[var(--bg-canvas)]"
      >
        <div className="relative flex-1 min-w-[230px]">
          <Search
            className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search runbooks by symptom or SOP…"
            aria-label="Search runbooks by symptom or SOP"
            className="w-full h-[34px] pl-8 pr-8 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSearchResults(null);
              }}
              aria-label="Clear search query"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={cycleThreshold}
          title="Click to cycle cosine similarity threshold"
          className="ward-press h-[34px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer"
        >
          <span className="text-[var(--ink-muted)]">Threshold</span>
          <span className="font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
            {threshold.toFixed(2)}
          </span>
        </button>

        <Button type="submit" variant="primary" disabled={searching}>
          <Search className="w-3.5 h-3.5" />
          <span>{searching ? 'Searching…' : 'Search'}</span>
        </Button>
      </form>

      {/* Search error strip */}
      {searchError && (
        <div
          className="px-5 py-2.5 border-b border-[var(--border-subtle)] text-[12.5px] text-[var(--status-crit)]"
          style={{ backgroundColor: 'var(--status-crit-bg)' }}
        >
          Search failed: <span className="font-mono">{searchError}</span>
        </div>
      )}

      {/* Semantic Similarity Test Results Strip */}
      {searchResults !== null && (
        <section
          aria-label="Semantic similarity matches"
          className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="px-5 py-2.5 border-b border-[var(--border-row)] flex items-center justify-between text-[12.5px]">
            <span className="font-medium text-[var(--ink-primary)]">
              Similarity results ({searchResults.length} above {threshold.toFixed(2)})
            </span>
            <button
              type="button"
              onClick={() => setSearchResults(null)}
              className="text-[12.5px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              Dismiss
            </button>
          </div>

          {searchResults.length === 0 ? (
            <div className="px-5 py-4 text-[13px] text-[var(--ink-muted)]">
              No chunks exceeded cosine threshold {threshold.toFixed(2)} — Ward escalates out-of-domain queries to on-call SRE.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-row)]">
              {searchResults.map((res, idx) => (
                <button
                  key={`${res.id}-${idx}`}
                  type="button"
                  onClick={() => openFromSearchResult(res)}
                  className="w-full px-5 py-3 text-left hover:bg-[var(--bg-subtle)]/55 flex flex-wrap items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-medium text-[var(--ink-primary)] truncate">
                        {res.title}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-subtle)] text-[12px] font-mono text-[var(--ink-muted)]">
                        {res.match_mode}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-[var(--ink-muted)] truncate mt-0.5">
                      {res.snippet}
                    </p>
                  </div>

                  <StatusPill tone={res.similarity_score >= 0.75 ? 'ok' : 'info'}>
                    <span className="font-mono tabular-nums">
                      {(res.similarity_score * 100).toFixed(1)}%
                    </span>
                  </StatusPill>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Flush hairline table */}
      <section aria-label="Runbook catalog" className="flex-1">
        {loading ? (
          <div className="p-5 space-y-3">
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
        ) : runbooks.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="w-5 h-5" />}
            title={dataSource === 'offline' ? 'Runbooks API unreachable' : 'No runbooks indexed'}
            description={
              dataSource === 'offline'
                ? loadError || 'Start FastAPI on port 8000 to fetch runbooks from PostgreSQL or runbooks/*.md.'
                : 'Ingest SOP Markdown files from runbooks/ into pgvector to enable RAG retrieval.'
            }
            action={
              dataSource === 'offline' ? (
                <Button variant="secondary" onClick={loadRunbooks}>
                  Retry
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-row)] text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)]">
                  <th className="py-2.5 pl-5 pr-3">SOP</th>
                  <th className="py-2.5 px-3">Title</th>
                  <th className="py-2.5 px-3">Source file</th>
                  <th className="py-2.5 px-3">Chunks</th>
                  <th className="py-2.5 px-3">Commands</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-row)]">
                {runbooks.map((rb) => (
                  <tr
                    key={rb.id}
                    tabIndex={0}
                    role="button"
                    onClick={() => setSelectedRunbook(rb)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedRunbook(rb);
                      }
                    }}
                    className="hover:bg-[var(--bg-subtle)]/55 transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                      <span className="h-[24px] px-2 rounded-[6px] bg-[var(--bg-subtle)] text-[12px] font-mono font-medium text-[var(--ink-primary)] inline-flex items-center">
                        {rb.sop_code}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-[13.5px] font-medium text-[var(--ink-primary)] max-w-[360px] truncate">
                      {rb.title}
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] font-mono text-[var(--ink-muted)] whitespace-nowrap">
                      {rb.source_file}
                    </td>
                    <td className="py-3.5 px-3 text-[13px] font-mono tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                      {rb.chunk_count}
                    </td>
                    <td className="py-3.5 px-3 text-[13px] font-mono tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                      {rb.commands?.length || 0}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRunbook(rb);
                        }}
                      >
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Safe Markdown & Extracted Command Drawer */}
      <DrawerSheet
        open={Boolean(selectedRunbook)}
        title={selectedRunbook ? `${selectedRunbook.sop_code} · ${selectedRunbook.title}` : 'Runbook'}
        subtitle={
          selectedRunbook
            ? `${selectedRunbook.source_file} · ${selectedRunbook.chunk_count} chunks`
            : undefined
        }
        onClose={() => setSelectedRunbook(null)}
        footer={
          selectedRunbook && (
            <div className="flex items-center justify-between gap-2">
              <Button variant="secondary" onClick={() => setSelectedRunbook(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const prompt = `Summarize ${selectedRunbook.sop_code} (${selectedRunbook.title}) and verify guardrail classification for its commands`;
                  setSelectedRunbook(null);
                  navigate(`/?q=${encodeURIComponent(prompt)}`);
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask Agent</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          )
        }
      >
        {selectedRunbook && (
          <div className="space-y-5">
            {/* Extracted Remediation Commands */}
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)] inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Extracted remediation commands</span>
                </span>
                <span className="text-[12px] font-mono tabular-nums text-[var(--ink-muted)]">
                  {selectedRunbook.commands?.length || 0}
                </span>
              </div>

              {selectedRunbook.commands && selectedRunbook.commands.length > 0 ? (
                <div className="space-y-2">
                  {selectedRunbook.commands.map((cmd, idx) => {
                    const isCopied = copiedCmd === cmd;
                    return (
                      <div
                        key={`${idx}-${cmd}`}
                        className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 flex items-center justify-between gap-2.5"
                      >
                        <code className="text-[12.5px] font-mono text-[var(--ink-primary)] break-all">
                          {cmd}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyCommand(cmd)}
                          aria-label="Copy remediation command"
                          className="ward-press h-7 px-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3 h-3 text-[var(--status-ok)]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[13px] text-[var(--ink-muted)]">
                  No shell or SQL commands extracted from this document.
                </p>
              )}
            </div>

            {/* Safe Plain Pre/Formatted Markdown Content */}
            <div className="pt-4 border-t border-[var(--border-row)]">
              <div className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--ink-muted)] mb-2.5">
                Markdown source
              </div>
              <pre className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-[12.5px] font-mono text-[var(--ink-primary)] leading-relaxed whitespace-pre-wrap break-words overflow-x-auto">
                {selectedRunbook.content}
              </pre>
            </div>
          </div>
        )}
      </DrawerSheet>
    </div>
  );
};

export default RunbooksPage;
