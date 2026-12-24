import { Alert, Button, Card, Flex, Progress, Switch, Tag, Tooltip, Typography, theme } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Bot, CircleCheck, CircleCheckBig, CircleDashed, Clock, ExternalLink, RotateCcw, Undo2, UserRound } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Journey, type JourneyNode, type JourneyWaiting } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useThemeMode } from '../../theme/ThemeMode';
import { ListSkeleton } from '../feedback';
import JourneyGraph, { laneColor, NodeMark } from './JourneyGraph';
import { fmtDate, ROLE_LABEL, waitingFor } from './journeyFormat';

const KIND_ICON = { action: UserRound, rework: RotateCcw, failure: AlertTriangle, automation: Bot } as const;
/** Read out by screen readers only (the tag's colour and icon already say it on screen). */
const VISUALLY_HIDDEN: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };
const KIND_LABEL = { action: 'Waiting for action', rework: 'Sent back for rework', failure: 'Failed – needs a fix', automation: 'Automation running' } as const;

/** Milestones as a row of steps: done ones ticked (blue), the rest with a dashed circle. Compact: a step bar with "done/all". */
export function MilestoneBar({ milestones, compact }: { milestones: Journey['milestones']; compact?: boolean }) {
  const { token } = theme.useToken();
  const done = milestones.filter((m) => m.done).length;
  if (compact)
    return (
      <Tooltip title={<div>{milestones.map((m) => <div key={m.key}>{m.done ? '✓' : '○'} {m.label}</div>)}</div>}>
        <span role="img" aria-label={`${done} of ${milestones.length} milestones done`}>
          <Progress steps={milestones.length} percent={(done / Math.max(1, milestones.length)) * 100} size={[14, 5]}
            strokeColor={token.colorPrimary} status="normal" format={() => `${done}/${milestones.length}`} />
        </span>
      </Tooltip>
    );
  return (
    <Flex component="ol" wrap gap={6} aria-label={`Milestones: ${done} of ${milestones.length} done`} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {milestones.map((m) => (
        <li key={m.key}>
          <Tag bordered={!m.done} color={m.done ? 'blue' : undefined} style={{ margin: 0, paddingBlock: 2 }}
            icon={m.done ? <CircleCheck size={15} aria-hidden style={{ verticalAlign: -3, marginInlineEnd: 6 }} />
              : <CircleDashed size={15} aria-hidden style={{ verticalAlign: -3, marginInlineEnd: 6, color: token.colorTextTertiary }} />}>
            {m.label}
          </Tag>
          <span style={VISUALLY_HIDDEN}>{m.done ? ' – done' : ' – not yet'}</span>
        </li>
      ))}
    </Flex>
  );
}

/** What is waiting now, one card per open step: the left edge and icon say what kind (action, rework, failure, automation). */
function WaitingList({ waiting, userId, hideLink }: { waiting: JourneyWaiting[]; userId?: string; hideLink?: string }) {
  const { token } = theme.useToken();
  const nav = useNavigate();
  const kindColor = { action: token.colorPrimary, rework: token.colorWarning, failure: token.colorError, automation: token.colorTextSecondary } as const;
  return (
    <Flex component="ul" vertical gap={8} aria-label="Waiting now" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {waiting.map((w) => {
        const Icon = KIND_ICON[w.kind];
        const mine = !!userId && w.people.some((p) => p.id === userId);
        const role = w.role ? ROLE_LABEL[w.role] ?? w.role : null;
        return (
          <li key={w.nodeId}>
            <Card size="small" style={{ borderInlineStart: `4px solid ${kindColor[w.kind]}`, background: mine ? token.colorPrimaryBg : undefined }}>
              <Flex gap={12} align="flex-start" wrap>
                <Icon size={18} aria-hidden style={{ flex: 'none', marginTop: 2, color: kindColor[w.kind] }} />
                <Flex vertical gap={2} style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <Flex align="center" gap={8}>
                    <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{KIND_LABEL[w.kind]}</Typography.Text>
                    {mine && <Tag color={token.colorPrimary} style={{ margin: 0 }}>You</Tag>}
                  </Flex>
                  <Typography.Text strong>{w.title}</Typography.Text>
                  <Typography.Text style={{ fontSize: token.fontSizeSM }}>
                    {w.kind === 'automation' ? 'The portal is running this step'
                      : w.people.length ? <>Who: <b>{w.people.map((p) => p.name).join(', ')}</b>{role ? ` (${role})` : ''}</>
                      : <>Who: nobody holds the {role ?? 'required'} role yet</>}
                    {w.since && <> · <Clock size={12} aria-hidden style={{ verticalAlign: -2 }} /> <Tooltip title={`Since ${fmtDate(w.since)}`}><span className="nowrap">waiting {waitingFor(w.since)}</span></Tooltip></>}
                  </Typography.Text>
                  {w.onReject && (
                    <Flex gap={6} align="flex-start">
                      <Undo2 size={13} aria-hidden style={{ flex: 'none', marginTop: 4, color: token.colorTextSecondary }} />
                      <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{w.onReject}</Typography.Text>
                    </Flex>
                  )}
                </Flex>
                {w.link && w.link !== hideLink && (
                  <Button size="small" icon={<ExternalLink size={14} aria-hidden />} onClick={() => nav(w.link!)}>Open</Button>
                )}
              </Flex>
            </Card>
          </li>
        );
      })}
    </Flex>
  );
}

function Legend({ nodes }: { nodes: JourneyNode[] }) {
  const { dark } = useThemeMode();
  const lanes = new Map<string, JourneyNode>();
  for (const n of nodes) {
    const key = n.lane.includes('rework') ? 'Rework' : n.track === 'design' ? 'Design' : n.track === 'development' ? 'Development'
      : n.track === 'publishing' ? 'Publishing' : n.track === 'consumers' ? 'Consumers' : 'Lifecycle';
    if (!lanes.has(key)) lanes.set(key, n);
  }
  const item = (mark: ReactNode, label: string) => (
    <Flex key={label} align="center" gap={6}>{mark}<Typography.Text type="secondary" style={{ fontSize: 12 }}>{label}</Typography.Text></Flex>
  );
  const shape = (state: JourneyNode['state'], label: string) =>
    item(<svg width="14" height="14" aria-hidden><NodeMark state={state} color={dark ? '#a7b3c6' : '#5f6368'} dark={dark} x={7} y={7} /></svg>, label);
  return (
    <Flex wrap gap="6px 16px" aria-label="Legend">
      {[...lanes.entries()].map(([label, n]) =>
        item(<svg width="18" height="10" aria-hidden><path d="M1 5h16" stroke={laneColor(n, dark)} strokeWidth="2.5" strokeLinecap="round" /></svg>, label))}
      {shape('done', 'Done')}
      {shape('current', 'Waiting now')}
      {shape('pending', 'Upcoming')}
      {shape('changes', 'Changes asked')}
      {shape('failed', 'Rejected / failed')}
    </Flex>
  );
}

/** Where an API stands: what is waiting and on whom, its milestones and the full journey graph. */
export default function JourneyView({ designId, hideLink }: { designId: string; hideLink?: string }) {
  const { user } = useAuth();
  const [upcoming, setUpcoming] = useState(true);
  const q = useQuery({ queryKey: ['journey', designId], queryFn: () => api.journey.get(designId), refetchInterval: 60_000 });
  const nodes = useMemo(() => (q.data ? (upcoming ? q.data.nodes : q.data.nodes.filter((n) => n.state !== 'pending')) : []), [q.data, upcoming]);

  if (q.isLoading) return <ListSkeleton rows={6} />;
  if (q.error) return <Alert type="error" showIcon message="Could not load the journey" description={errorBody(q.error).message} />;
  const j = q.data!;

  return (
    <Flex vertical gap={14} style={{ minWidth: 0 }}>
      <MilestoneBar milestones={j.milestones} />
      {j.waiting.length > 0 ? (
        <WaitingList waiting={j.waiting} userId={user?.id} hideLink={hideLink} />
      ) : (
        <Alert type="info" showIcon icon={<CircleCheckBig size={18} aria-hidden />} message={j.headline} role="status" />
      )}
      <Flex wrap align="center" justify="space-between" gap={8} style={{ marginTop: 4 }}>
        <Typography.Title level={5} style={{ margin: 0 }}>Journey</Typography.Title>
        <Flex align="center" gap={8}>
          <Switch id={`jv-upcoming-${designId}`} size="small" checked={upcoming} onChange={setUpcoming} />
          <Typography.Text type="secondary"><label htmlFor={`jv-upcoming-${designId}`} style={{ cursor: 'pointer' }}>Show upcoming steps</label></Typography.Text>
        </Flex>
      </Flex>
      <div>
        <Legend nodes={nodes} />
      </div>
      <JourneyGraph nodes={nodes} hideLink={hideLink} />
    </Flex>
  );
}
