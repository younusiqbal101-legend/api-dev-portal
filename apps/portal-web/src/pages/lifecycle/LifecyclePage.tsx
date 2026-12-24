import { Alert, Badge, Button, Card, Col, Flex, Grid, Input, List, Row, Tag, Typography, theme } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ExternalLink, GitBranch, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type JourneySummary } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import JourneyView, { MilestoneBar } from '../../components/journey/JourneyView';
import { PHASE, waitingFor } from '../../components/journey/journeyFormat';
import { Hint } from '../../components/ui';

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
  const { token } = theme.useToken();
  const detailRef = useRef<HTMLElement>(null);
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
    const detail = detailRef.current;
    const main = document.getElementById('main-content');
    if (detail && main && detail.getBoundingClientRect().top < main.getBoundingClientRect().top) {
      detail.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, [wide, selectedId]);
  const showDetail = wide || !!designId;

  const listPane = (
    <section aria-label="APIs">
      <Flex vertical gap={8} style={{ marginBottom: 10 }}>
        <Flex wrap gap={6} role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => {
            const on = active === f.value;
            return (
              <Button key={f.value} role="radio" aria-checked={on} onClick={() => setFilter(f.value)}
                color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} icon={on ? <Check size={14} aria-hidden /> : undefined}>
                {f.label}<Badge count={counts[f.value] ?? 0} showZero size="small" color={on ? token.colorPrimary : token.colorTextQuaternary} />
              </Button>
            );
          })}
        </Flex>
        <Input.Search allowClear placeholder="Search APIs or people" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search APIs or people" />
      </Flex>
      {q.isLoading ? <ListSkeleton rows={5} />
        : q.error ? <Alert type="error" showIcon message="Could not load the APIs" description={errorBody(q.error).message} />
        : !list.length ? (
          <EmptyState compact icon={active === 'mine' ? GitBranch : SearchX}
            title={search ? 'No API matches the search' : active === 'mine' ? 'Nothing is waiting on you' : 'No APIs here'}
            description={active === 'all' ? 'APIs appear here as soon as a designer saves a first draft.' : 'Choose “All” to see every API.'} />
        ) : (
          <List split={false} dataSource={list} rowKey="designId" renderItem={(j) => {
            const w = j.waiting[0];
            const people = w?.people ?? [];
            const phase = PHASE[j.phase];
            const isSel = j.designId === selectedId;
            const open = () => navigate(`/lifecycle/${j.designId}`);
            return (
              <List.Item style={{ padding: '3px 0' }}>
                <Card hoverable size="small" role="button" tabIndex={0} aria-current={isSel ? 'true' : undefined} onClick={open}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
                  style={{
                    width: '100%',
                    ...(isSel ? { borderColor: token.colorPrimary, background: token.colorPrimaryBg } : null),
                    ...(j.blocked ? { borderInlineStart: `4px solid ${token.colorError}` } : null),
                  }}
                  styles={{ body: { padding: '10px 12px' } }}>
                  <Flex vertical align="flex-start" gap={4}>
                    <Flex wrap align="center" gap="4px 8px">
                      <Typography.Text style={{ fontWeight: 500 }}>{j.title}</Typography.Text>
                      <Hint>v{j.version}</Hint>
                      <Tag color={phase.color} style={{ marginInlineEnd: 0 }}>{phase.label}</Tag>
                      {j.blocked && <Tag color="red" style={{ marginInlineEnd: 0 }}>Blocked</Tag>}
                    </Flex>
                    <Typography.Text style={{ overflowWrap: 'anywhere' }}>{j.headline}</Typography.Text>
                    {w && (
                      <Hint>
                        {w.kind === 'automation' ? 'Automation' : people.length ? people.slice(0, 2).map((p) => p.name).join(', ') + (people.length > 2 ? ` +${people.length - 2}` : '') : 'Nobody holds the role'}
                        {w.since && ` · waiting ${waitingFor(w.since)}`}
                      </Hint>
                    )}
                    <MilestoneBar compact milestones={j.milestones} />
                  </Flex>
                </Card>
              </List.Item>
            );
          }} />
        )}
    </section>
  );

  const detailPane = (
    <section ref={detailRef} aria-label="Journey" style={{ scrollMarginTop: 16 }}>
      <Card>
        {!wide && (
          <Link to="/lifecycle"><Flex align="center" gap={6} style={{ marginBottom: 12 }}><ArrowLeft size={16} aria-hidden /> All APIs</Flex></Link>
        )}
        {selectedId ? (
          <>
            <Flex wrap justify="space-between" align="flex-start" gap="small middle" style={{ marginBottom: 14 }}>
              <div style={{ minWidth: 0 }}>
                <Typography.Title level={4} style={{ margin: 0, fontWeight: 500 }}>
                  {selected?.title ?? 'API'}{selected && <Hint style={{ marginLeft: 6 }}>v{selected.version}</Hint>}
                </Typography.Title>
                {selected && (
                  <Flex wrap align="center" gap="4px 12px" style={{ marginTop: 4 }}>
                    <Tag color={PHASE[selected.phase].color} style={{ marginInlineEnd: 0 }}>{PHASE[selected.phase].label}</Tag>
                    <Hint>{selected.name}</Hint>
                    <Hint>Designer: {selected.owner.name}</Hint>
                  </Flex>
                )}
              </div>
              <Link to={`/designs/${selectedId}`}><Button icon={<ExternalLink size={15} />}>Open design</Button></Link>
            </Flex>
            <JourneyView key={selectedId} designId={selectedId} hideLink={`/designs/${selectedId}`} />
          </>
        ) : !q.isLoading && (
          <EmptyState icon={GitBranch} title="Choose an API" description="Its journey from the first draft to its consumers is shown here." />
        )}
      </Card>
    </section>
  );

  return (
    <>
      <PageHeader title="API Lifecycle"
        subtitle="Every API from the first draft to its consumers: where it stands, who has to act next, and where rejected work goes back to." />
      <Row gutter={16} align="top" wrap={!wide}>
        {showList && <Col flex={wide ? '0 0 360px' : '1 1 100%'} style={{ minWidth: 0 }}>{listPane}</Col>}
        {showDetail && <Col flex="1 1 0" style={{ minWidth: 0 }}>{detailPane}</Col>}
      </Row>
    </>
  );
}
