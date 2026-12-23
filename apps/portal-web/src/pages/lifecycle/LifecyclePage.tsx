import { Alert, Button, Grid, Input, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ExternalLink, GitBranch, SearchX } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type JourneySummary } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import JourneyView, { MilestoneBar } from '../../components/journey/JourneyView';
import { PHASE, waitingFor } from '../../components/journey/journeyFormat';
import './LifecyclePage.css';

type Filter = 'mine' | 'blocked' | 'progress' | 'live' | 'all';

const FILTERS: { value: Filter; label: string; test: (j: JourneySummary, me?: string) => boolean }[] = [
  { value: 'mine', label: 'Waiting on me', test: (j, me) => !!me && j.waiting.some((w) => w.people.some((p) => p.id === me)) },
  { value: 'blocked', label: 'Blocked', test: (j) => j.blocked },
  { value: 'progress', label: 'In progress', test: (j) => j.phase === 'DESIGN' || j.phase === 'BUILD' },
  { value: 'live', label: 'Live', test: (j) => j.phase === 'LIVE' || j.phase === 'DEPRECATED' },
  { value: 'all', label: 'All', test: () => true },
];

/**
 * API Lifecycle: every API from the first draft to its consumers. Left: the APIs, where each one stands and who it is
 * waiting on; right: the selected API's journey as a graph (like the VS Code Source Control graph).
 */
export default function LifecyclePage() {
  const { designId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const wide = !!Grid.useBreakpoint().xl;
  const [filter, setFilter] = useState<Filter | null>(null);
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['journey'], queryFn: api.journey.list, refetchInterval: 60_000 });

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.value, (q.data ?? []).filter((j) => f.test(j, user?.id)).length])) as Record<Filter, number>, [q.data, user?.id]);
  const active: Filter = filter ?? (counts.mine > 0 ? 'mine' : 'all');
  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    const test = FILTERS.find((f) => f.value === active)!.test;
    return (q.data ?? []).filter((j) => test(j, user?.id)).filter((j) => !term
      || [j.title, j.name, j.owner.name, j.headline, ...j.waiting.flatMap((w) => w.people.map((p) => p.name))].some((s) => s.toLowerCase().includes(term)));
  }, [q.data, active, search, user?.id]);

  const selectedId = designId ?? (wide ? list[0]?.designId : undefined);
  const selected = q.data?.find((j) => j.designId === selectedId);
  const showList = wide || !designId;
  // Picking an API further down the list: bring its journey (beside the list) back into view.
  useEffect(() => {
    if (!wide || !selectedId) return;
    const detail = document.querySelector('.lc-detail');
    const main = document.querySelector('.shell-main');
    if (detail && main && detail.getBoundingClientRect().top < main.getBoundingClientRect().top) {
      detail.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, [wide, selectedId]);
  const showDetail = wide || !!designId;

  const listPane = (
    <section className="lc-list" aria-label="APIs">
      <div className="lc-filters">
        <div className="lc-chips" role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" role="radio" aria-checked={active === f.value}
              className={`lc-chip ${active === f.value ? 'is-active' : ''}`} onClick={() => setFilter(f.value)}>
              {active === f.value && <Check size={14} aria-hidden />}{f.label}<b>{counts[f.value] ?? 0}</b>
            </button>
          ))}
        </div>
        <Input.Search allowClear placeholder="Search APIs or people" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search APIs or people" />
      </div>
      {q.isLoading ? <ListSkeleton rows={5} />
        : q.error ? <Alert type="error" showIcon message="Could not load the APIs" description={errorBody(q.error).message} />
        : !list.length ? (
          <EmptyState compact icon={active === 'mine' ? GitBranch : SearchX}
            title={search ? 'No API matches the search' : active === 'mine' ? 'Nothing is waiting on you' : 'No APIs here'}
            description={active === 'all' ? 'APIs appear here as soon as a designer saves a first draft.' : 'Choose “All” to see every API.'} />
        ) : (
          <ul className="lc-items">
            {list.map((j) => {
              const w = j.waiting[0];
              const people = w?.people ?? [];
              const phase = PHASE[j.phase];
              return (
                <li key={j.designId}>
                  <button type="button" className={`lc-item ${j.designId === selectedId ? 'is-selected' : ''} ${j.blocked ? 'is-blocked' : ''}`}
                    aria-current={j.designId === selectedId ? 'true' : undefined} onClick={() => navigate(`/lifecycle/${j.designId}`)}>
                    <span className="lc-item-top">
                      <span className="lc-title">{j.title}</span>
                      <span className="lc-ver">v{j.version}</span>
                      <Tag color={phase.color}>{phase.label}</Tag>
                      {j.blocked && <Tag color="red">Blocked</Tag>}
                    </span>
                    <span className="lc-next">{j.headline}</span>
                    {w && (
                      <span className="lc-who">
                        {w.kind === 'automation' ? 'Automation' : people.length ? people.slice(0, 2).map((p) => p.name).join(', ') + (people.length > 2 ? ` +${people.length - 2}` : '') : 'Nobody holds the role'}
                        {w.since && ` · waiting ${waitingFor(w.since)}`}
                      </span>
                    )}
                    <MilestoneBar compact milestones={j.milestones} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );

  const detailPane = (
    <section className="lc-detail" aria-label="Journey">
      {!wide && (
        <Link to="/lifecycle" className="lc-back"><ArrowLeft size={16} aria-hidden /> All APIs</Link>
      )}
      {selectedId ? (
        <>
          <div className="lc-detail-head">
            <div className="lc-detail-title">
              <h2>{selected?.title ?? 'API'}{selected && <span className="lc-ver">v{selected.version}</span>}</h2>
              {selected && (
                <div className="lc-detail-meta">
                  <Tag color={PHASE[selected.phase].color}>{PHASE[selected.phase].label}</Tag>
                  <span>{selected.name}</span>
                  <span>Designer: {selected.owner.name}</span>
                </div>
              )}
            </div>
            <Link to={`/designs/${selectedId}`}><Button icon={<ExternalLink size={15} />}>Open design</Button></Link>
          </div>
          <JourneyView key={selectedId} designId={selectedId} hideLink={`/designs/${selectedId}`} />
        </>
      ) : !q.isLoading && (
        <EmptyState icon={GitBranch} title="Choose an API" description="Its journey from the first draft to its consumers is shown here." />
      )}
    </section>
  );

  return (
    <>
      <PageHeader title="API Lifecycle"
        subtitle="Every API from the first draft to its consumers: where it stands, who has to act next, and where rejected work goes back to." />
      <div className={`lc ${wide ? 'is-wide' : ''}`}>
        {showList && listPane}
        {showDetail && detailPane}
      </div>
    </>
  );
}
