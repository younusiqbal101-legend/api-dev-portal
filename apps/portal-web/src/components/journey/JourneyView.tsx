import { Alert, Button, Switch, Tooltip } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Bot, Check, CircleCheckBig, Clock, ExternalLink, RotateCcw, Undo2, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Journey, type JourneyNode, type JourneyWaiting } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useThemeMode } from '../../theme/ThemeMode';
import { ListSkeleton } from '../feedback';
import JourneyGraph, { laneColor, NodeMark } from './JourneyGraph';
import { fmtDate, ROLE_LABEL, waitingFor } from './journeyFormat';
import './JourneyView.css';

const KIND_ICON = { action: UserRound, rework: RotateCcw, failure: AlertTriangle, automation: Bot } as const;
const KIND_LABEL = { action: 'Waiting for action', rework: 'Sent back for rework', failure: 'Failed – needs a fix', automation: 'Automation running' } as const;

/** Milestones as a row of steps: done ones ticked, the rest hollow. */
export function MilestoneBar({ milestones, compact }: { milestones: Journey['milestones']; compact?: boolean }) {
  const done = milestones.filter((m) => m.done).length;
  if (compact)
    return (
      <Tooltip title={<div>{milestones.map((m) => <div key={m.key}>{m.done ? '✓' : '○'} {m.label}</div>)}</div>}>
        <div className="jv-progress" role="img" aria-label={`${done} of ${milestones.length} milestones done`}>
          {milestones.map((m) => <i key={m.key} className={m.done ? 'is-done' : ''} />)}
          <span>{done}/{milestones.length}</span>
        </div>
      </Tooltip>
    );
  return (
    <ol className="jv-milestones" aria-label={`Milestones: ${done} of ${milestones.length} done`}>
      {milestones.map((m) => (
        <li key={m.key} className={m.done ? 'is-done' : ''}>
          <span className="jv-ms-dot" aria-hidden>{m.done && <Check size={11} strokeWidth={3} />}</span>
          <span>{m.label}<span className="sr-only">{m.done ? ' – done' : ' – not yet'}</span></span>
        </li>
      ))}
    </ol>
  );
}

function WaitingList({ waiting, userId, hideLink }: { waiting: JourneyWaiting[]; userId?: string; hideLink?: string }) {
  return (
    <ul className="jv-waiting" aria-label="Waiting now">
      {waiting.map((w) => {
        const Icon = KIND_ICON[w.kind];
        const mine = !!userId && w.people.some((p) => p.id === userId);
        const role = w.role ? ROLE_LABEL[w.role] ?? w.role : null;
        return (
          <li key={w.nodeId} className={`jv-wait is-${w.kind} ${mine ? 'is-mine' : ''}`}>
            <Icon size={18} className="jv-wait-icon" aria-hidden />
            <div className="jv-wait-body">
              <div className="jv-wait-kind">{KIND_LABEL[w.kind]}{mine && <b className="jv-you">You</b>}</div>
              <div className="jv-wait-title">{w.title}</div>
              <div className="jv-wait-who">
                {w.kind === 'automation' ? 'The portal is running this step'
                  : w.people.length ? <>Who: <b>{w.people.map((p) => p.name).join(', ')}</b>{role ? ` (${role})` : ''}</>
                  : <>Who: nobody holds the {role ?? 'required'} role yet</>}
                {w.since && <> · <Clock size={12} aria-hidden /> <Tooltip title={`Since ${fmtDate(w.since)}`}><span className="nowrap">waiting {waitingFor(w.since)}</span></Tooltip></>}
              </div>
              {w.onReject && <div className="jv-wait-reject"><Undo2 size={13} aria-hidden /> {w.onReject}</div>}
            </div>
            {w.link && w.link !== hideLink && (
              <Link to={w.link}><Button size="small" icon={<ExternalLink size={14} />}>Open</Button></Link>
            )}
          </li>
        );
      })}
    </ul>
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
  const shape = (state: JourneyNode['state'], label: string) => (
    <span><svg width="14" height="14" aria-hidden><NodeMark state={state} color={dark ? '#a7b3c6' : '#5f6368'} dark={dark} x={7} y={7} /></svg>{label}</span>
  );
  return (
    <div className="jg-legend" aria-label="Legend">
      {[...lanes.entries()].map(([label, n]) => (
        <span key={label}><svg width="18" height="10" aria-hidden><path d="M1 5h16" stroke={laneColor(n, dark)} strokeWidth="2.5" strokeLinecap="round" /></svg>{label}</span>
      ))}
      {shape('done', 'Done')}
      {shape('current', 'Waiting now')}
      {shape('pending', 'Upcoming')}
      {shape('changes', 'Changes asked')}
      {shape('failed', 'Rejected / failed')}
    </div>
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
    <div className="jv">
      <MilestoneBar milestones={j.milestones} />
      {j.waiting.length > 0 ? (
        <WaitingList waiting={j.waiting} userId={user?.id} hideLink={hideLink} />
      ) : (
        <div className="jv-idle"><CircleCheckBig size={18} aria-hidden /> {j.headline}</div>
      )}
      <div className="jv-graph-head">
        <h3>Journey</h3>
        <label className="jv-toggle"><Switch size="small" checked={upcoming} onChange={setUpcoming} /> Show upcoming steps</label>
      </div>
      <Legend nodes={nodes} />
      <JourneyGraph nodes={nodes} hideLink={hideLink} />
    </div>
  );
}
