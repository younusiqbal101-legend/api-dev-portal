import { Badge, Button, Flex, Tag, Tooltip, Typography, theme } from 'antd';
import { ExternalLink, Undo2, UserRound } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { JourneyNode, JourneyNodeState } from '../../api';
import { useThemeMode } from '../../theme/ThemeMode';
import { ago, fmtDate, ROLE_LABEL } from './journeyFormat';
import './JourneyGraph.css';

/**
 * The journey of one API as a commit graph, in the style of the VS Code Source Control graph: one column per lane
 * (design trunk, a branch per development request, publishing, a branch per consumer, rework branches that merge back),
 * one row per step, oldest at the top and the steps still to come at the bottom.
 */

/** Lane colours: the validated categorical slots in fixed order (light / dark) – identity is also written on every row. */
const LANE_COLORS = {
  design: ['#257de0', '#338ced'],
  development: ['#f47230', '#e76624'],
  publishing: ['#00b894', '#00a888'],
  rework: ['#f2a600', '#d28e05'],
  consumers: ['#ee7fac', '#e24d8b'],
  lifecycle: ['#257de0', '#338ced'],
} as const;
const CRITICAL = ['#dc3c3d', '#eb6263'] as const;

const LANE_W = 18;
const PAD = 13;
const NODE_Y = 17;
const R = 5.5;

type LaneKind = keyof typeof LANE_COLORS;
const laneKind = (n: JourneyNode): LaneKind => (n.lane.includes('rework') ? 'rework' : n.track);
export const laneColor = (n: JourneyNode, dark: boolean) => LANE_COLORS[laneKind(n)][dark ? 1 : 0];

interface Layout { col: Map<string, number>; cols: number }

/** Give every lane a column for the rows it spans (fork source → last node or merge target); free columns are reused. */
function layout(nodes: JourneyNode[]): Layout {
  const row = new Map(nodes.map((n, i) => [n.id, i]));
  const span = new Map<string, { start: number; end: number; first: number }>();
  nodes.forEach((n, i) => {
    const s = span.get(n.lane);
    if (s) s.end = i;
    else span.set(n.lane, { start: i, end: i, first: i });
  });
  nodes.forEach((n, i) => {
    for (const src of n.from ?? []) {
      const r = row.get(src);
      if (r === undefined) continue;
      const source = nodes[r]!;
      if (source.lane === n.lane) continue;
      if (span.get(n.lane)!.first === i) span.get(n.lane)!.start = Math.min(span.get(n.lane)!.start, r); // fork: lane starts at its source
      else span.get(source.lane)!.end = Math.max(span.get(source.lane)!.end, i);                         // merge: lane runs to its target
    }
  });
  const col = new Map<string, number>();
  const colEnd: number[] = [];
  const trunk = nodes[0]?.lane;
  if (trunk) { col.set(trunk, 0); colEnd[0] = Infinity; }
  [...span.entries()].filter(([lane]) => lane !== trunk).sort((a, b) => a[1].start - b[1].start || a[1].first - b[1].first)
    .forEach(([lane, s]) => {
      let c = 1;
      while (colEnd[c] !== undefined && colEnd[c]! >= s.start) c++;
      col.set(lane, c);
      colEnd[c] = s.end;
    });
  return { col, cols: Math.max(1, colEnd.length) };
}

const STATE_TAG: Partial<Record<JourneyNodeState, { color: string; label: string }>> = {
  current: { color: 'processing', label: 'Waiting' },
  failed: { color: 'error', label: 'Failed' },
  rejected: { color: 'error', label: 'Rejected' },
  changes: { color: 'warning', label: 'Changes asked' },
};

export function NodeMark({ state, color, dark, x, y }: { state: JourneyNodeState; color: string; dark: boolean; x: number; y: number }) {
  const surface = dark ? '#0f1729' : '#ffffff';
  const red = CRITICAL[dark ? 1 : 0];
  switch (state) {
    case 'done':
      return <circle cx={x} cy={y} r={R} fill={color} stroke={surface} strokeWidth={2} />;
    case 'current':
      return (
        <g>
          <circle cx={x} cy={y} r={R + 4} fill={color} opacity={0.22} className="jg-pulse" />
          <circle cx={x} cy={y} r={R} fill={surface} stroke={color} strokeWidth={2.5} />
          <circle cx={x} cy={y} r={2} fill={color} />
        </g>
      );
    case 'pending':
      return <circle cx={x} cy={y} r={R - 0.5} fill={surface} stroke={color} strokeWidth={1.6} strokeDasharray="2.2 2" opacity={0.9} />;
    case 'changes':
      return (
        <g>
          <circle cx={x} cy={y} r={R + 0.5} fill={LANE_COLORS.rework[dark ? 1 : 0]} stroke={surface} strokeWidth={2} />
          <path d={`M${x} ${y - 3}v3.4M${x} ${y + 2.4}v0.2`} stroke={surface} strokeWidth={1.6} strokeLinecap="round" />
        </g>
      );
    default: // failed · rejected
      return (
        <g>
          <circle cx={x} cy={y} r={R + 0.5} fill={red} stroke={surface} strokeWidth={2} />
          <path d={`M${x - 2.2} ${y - 2.2}l4.4 4.4M${x + 2.2} ${y - 2.2}l-4.4 4.4`} stroke={surface} strokeWidth={1.5} strokeLinecap="round" />
        </g>
      );
  }
}

/** Comments and error messages: long ones (provisioning errors) are clamped to two lines with a toggle. */
function Detail({ text }: { text: string }) {
  const { token } = theme.useToken();
  return (
    <Typography.Paragraph ellipsis={{ rows: 2, expandable: 'collapsible', symbol: (open) => (open ? 'Show less' : 'Show more') }}
      style={{ margin: '2px 0 0', paddingInlineStart: 8, borderInlineStart: `2px solid ${token.colorBorderSecondary}`, fontSize: 12.5, lineHeight: '18px', overflowWrap: 'anywhere' }}>
      {text}
    </Typography.Paragraph>
  );
}

export default function JourneyGraph({ nodes, hideLink }: { nodes: JourneyNode[]; hideLink?: string }) {
  const { dark } = useThemeMode();
  const { token } = theme.useToken();
  const nav = useNavigate();
  const small = { fontSize: 12.5, lineHeight: '18px', overflowWrap: 'anywhere' as const };
  const { col, cols } = useMemo(() => layout(nodes), [nodes]);
  const listRef = useRef<HTMLOListElement>(null);
  const [geo, setGeo] = useState<{ tops: number[]; height: number }>({ tops: [], height: 0 });

  // Rows grow with their text, so the graph is drawn from the measured row positions (and redrawn on resize).
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const rows = [...list.children] as HTMLElement[];
      setGeo({ tops: rows.map((r) => r.offsetTop), height: list.scrollHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    return () => ro.disconnect();
  }, [nodes]);

  const row = new Map(nodes.map((n, i) => [n.id, i]));
  const x = (n: JourneyNode) => PAD + (col.get(n.lane) ?? 0) * LANE_W;
  const y = (i: number) => (geo.tops[i] ?? i * 56) + NODE_Y;
  const graphW = PAD * 2 + (cols - 1) * LANE_W;
  const ready = geo.tops.length === nodes.length;

  // Edges: the line between consecutive nodes of a lane, plus fork / merge curves for `from`.
  const edges: { d: string; color: string; dashed: boolean; key: string }[] = [];
  if (ready) {
    const lastInLane = new Map<string, number>();
    nodes.forEach((n, i) => {
      const prev = lastInLane.get(n.lane);
      if (prev !== undefined)
        edges.push({ key: `l${n.id}`, d: `M${x(n)} ${y(prev)}V${y(i)}`, color: laneColor(n, dark), dashed: n.state === 'pending' });
      lastInLane.set(n.lane, i);
      for (const src of n.from ?? []) {
        const r = row.get(src);
        if (r === undefined || nodes[r]!.lane === n.lane) continue;
        const s = nodes[r]!;
        const xs = x(s), ys = y(r), xt = x(n), yt = y(i);
        const h = Math.min(22, (yt - ys) / 2);
        const fork = prev === undefined;
        edges.push(fork
          ? { key: `f${n.id}${src}`, d: `M${xs} ${ys}C${xs} ${ys + h * 0.75} ${xt} ${ys + h * 0.25} ${xt} ${ys + h}V${yt}`, color: laneColor(n, dark), dashed: n.state === 'pending' }
          : { key: `m${n.id}${src}`, d: `M${xs} ${ys}V${yt - h}C${xs} ${yt - h * 0.25} ${xt} ${yt - h * 0.75} ${xt} ${yt}`, color: laneColor(s, dark), dashed: n.state === 'pending' });
      }
    });
  }

  return (
    <div className="jg" style={{ ['--jg-graph-w' as string]: `${graphW}px` }}>
      <svg className="jg-svg" width={graphW} height={geo.height} aria-hidden focusable="false">
        {edges.map((e) => (
          <path key={e.key} d={e.d} fill="none" stroke={e.color} strokeWidth={2} strokeLinecap="round" strokeDasharray={e.dashed ? '3 4' : undefined} opacity={e.dashed ? 0.7 : 1} />
        ))}
        {ready && nodes.map((n, i) => <NodeMark key={n.id} state={n.state} color={laneColor(n, dark)} dark={dark} x={x(n)} y={y(i)} />)}
      </svg>
      <ol className="jg-rows" ref={listRef} aria-label="API journey, oldest step first">
        {nodes.map((n) => {
          const tag = STATE_TAG[n.state];
          const role = n.role ? ROLE_LABEL[n.role] ?? n.role : null;
          const meta = [n.actor?.name, role].filter(Boolean).join(' · ');
          return (
            <li key={n.id} className={`jg-row is-${n.state}`} style={n.state === 'current' ? { background: token.colorPrimaryBg } : undefined}>
              <Flex vertical gap={1} style={{ flex: '1 1 auto', minWidth: 0 }}>
                <Flex wrap align="center" gap="4px 8px" style={{ minHeight: 22 }}>
                  <Typography.Text strong={n.state !== 'pending'} type={n.state === 'pending' ? 'secondary' : undefined}>{n.title}</Typography.Text>
                  <Badge color={laneColor(n, dark)} text={<Typography.Text type="secondary" style={small}>{n.laneLabel}</Typography.Text>} />
                  {tag && <Tag color={tag.color} style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>{n.role === 'SYSTEM' && n.state === 'current' ? 'Running' : tag.label}</Tag>}
                  {n.state === 'pending' && <Typography.Text type="secondary" italic style={small}>Upcoming</Typography.Text>}
                </Flex>
                {(meta || n.at) && (
                  <Typography.Text type="secondary" style={small}>
                    {n.state === 'pending' && role ? `Next: ${role}` : meta}
                    {n.at && n.state !== 'pending' && <>{meta ? ' · ' : ''}<Tooltip title={fmtDate(n.at)}>
                      <span style={{ cursor: 'help', textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>{ago(n.at)}</span>
                    </Tooltip></>}
                  </Typography.Text>
                )}
                {n.detail && <Detail text={n.detail} />}
                {n.state === 'current' && !!n.waitingOn?.length && (
                  <Flex gap={6} align="flex-start">
                    <UserRound size={14} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
                    <Typography.Text style={small}>Waiting on <b>{n.waitingOn.map((p) => p.name).join(', ')}</b>{role ? ` (${role})` : ''}</Typography.Text>
                  </Flex>
                )}
                {n.state === 'current' && !n.waitingOn?.length && n.role !== 'SYSTEM' && (
                  <Flex gap={6} align="flex-start">
                    <UserRound size={14} aria-hidden style={{ flex: 'none', marginTop: 2, color: token.colorError }} />
                    <Typography.Text type="danger" style={small}>No active user holds the {role ?? 'required'} role – ask an administrator to assign one</Typography.Text>
                  </Flex>
                )}
                {n.onReject && n.state !== 'pending' && (
                  <Flex gap={6} align="flex-start">
                    <Undo2 size={14} aria-hidden style={{ flex: 'none', marginTop: 2, color: token.colorTextSecondary }} />
                    <Typography.Text type="secondary" style={small}>{n.onReject}</Typography.Text>
                  </Flex>
                )}
              </Flex>
              {n.link && n.link !== hideLink && (
                <Tooltip title="Open">
                  <Button type="text" shape="circle" size="small" aria-label={`Open: ${n.title}`} onClick={() => nav(n.link!)}
                    icon={<ExternalLink size={14} aria-hidden />} style={{ flex: 'none', color: token.colorTextSecondary }} />
                </Tooltip>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
