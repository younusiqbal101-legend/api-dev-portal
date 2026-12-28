import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, Flex, Input, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { Descriptions, Hint } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { RelPolicy, RelStageRule, Role } from '../../types';
import { REL_POLICY_OWNERS, REL_SECURITY_OWNERS, roleName } from './releaseCommon';

const NO_RULE: RelStageRule = { approvals: [], changeTicket: false, evidence: false, securityForSensitive: false, tests: false };

/** F8: the release policy – promotion path, what each target environment needs, quality gates (ci/quality-gates.json). */
export default function ReleasePolicyPage() {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['rel-policy'], queryFn: api.releases.policy });
  const [p, setP] = useState<RelPolicy | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setP(structuredClone(data.policy));
  }, [data]);
  if (isLoading || !data || !p) return <ListSkeleton rows={6} />;
  const arch = hasRole(...REL_POLICY_OWNERS);
  const security = hasRole(...REL_SECURITY_OWNERS);
  const sec = arch || security;
  /** an architect makes security settings stricter; only Security relaxes a saved one (enforced by the API too) */
  const locked = (saved: boolean | undefined, now: boolean) => !security && !!saved && now;
  const dirty = JSON.stringify(p) !== JSON.stringify(data.policy);
  const setRule = (env: string, patch: Partial<RelStageRule>) => setP({ ...p, stages: { ...p.stages, [env]: { ...(p.stages[env] ?? NO_RULE), ...patch } } });
  const setPath = (path: string[]) => {
    const stages: Record<string, RelStageRule> = {};
    for (const e of path.slice(1)) stages[e] = p.stages[e] ?? data.policy.stages[e] ?? NO_RULE;
    setP({ ...p, path, stages });
  };
  const save = async () => {
    setBusy(true);
    try {
      await api.releases.savePolicy(p, data.version);
      message.success('Release policy saved');
      qc.invalidateQueries({ queryKey: ['rel-policy'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const publish = async () => {
    setBusy(true);
    try {
      const r = await api.releases.publishGates();
      message.success('Gate settings committed – merge the pull request');
      window.open(r.prUrl, '_blank', 'noopener');
      qc.invalidateQueries({ queryKey: ['rel-policy'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const roleOptions = data.approverRoles.map((r) => ({ label: roleName(r), value: r }));
  const prod = data.environments.find((e) => e.production)?.name;

  return (
    <>
      <PageHeader title="Release policy"
        subtitle="Owned by the architect; Security owns the secret-scan gate and the Security approval of sensitive APIs. Applies to new requests."
        extra={<Space>
          {(arch || sec) && <Button type="primary" disabled={!dirty} loading={busy} onClick={save}>Save</Button>}
          {sec && <Button loading={busy} disabled={dirty} onClick={publish}>Publish gate settings</Button>}
        </Space>} />
      <Descriptions size="small" column={{ xs: 1, md: 2, xxl: 3 }} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="Version">{data.saved ? data.version : 'defaults (not saved yet)'}</Descriptions.Item>
        <Descriptions.Item label="Changed">{data.updatedAt ? `${fmtDate(data.updatedAt)} by ${data.updatedBy}` : '–'}</Descriptions.Item>
        <Descriptions.Item label="Gate settings in git">
          {data.published ? <>{data.published.current ? <Tag color="green">published</Tag> : <Tag color="orange">changed since v{data.published.version}</Tag>} <a href={data.published.prUrl} target="_blank" rel="noreferrer">pull request</a></> : <Typography.Text type="secondary">not published – pipelines use the defaults</Typography.Text>}
        </Descriptions.Item>
      </Descriptions>

      <Card size="small" title="Promotion path" style={{ marginBottom: 16 }}>
        <Select mode="multiple" style={{ width: '100%' }} disabled={!arch} value={p.path} onChange={setPath}
          options={data.environments.map((e) => ({ value: e.name, label: `${e.name}${e.production ? ' (production)' : ''}` }))} />
        <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
          In order. The first environment is deployed by the development request; every next one only by promoting the revision from the one before. {prod ? `Production (${prod}) must be last.` : ''}
        </Typography.Paragraph>
      </Card>

      <Card size="small" title="Promoting into…" style={{ marginBottom: 16 }}>
        <Table size="small" rowKey="env" pagination={false} scroll={{ x: 'max-content' }} dataSource={p.path.slice(1).map((env) => ({ env, rule: p.stages[env] ?? NO_RULE }))}
          columns={[
            { title: 'Environment', dataIndex: 'env', render: (e: string) => <b>{e}</b> },
            { title: 'Approvals (one user per role, never the requester)', render: (_: unknown, x) => (
              <Select mode="multiple" style={{ minWidth: 260 }} disabled={!arch} value={x.rule.approvals} options={roleOptions} onChange={(v: Role[]) => setRule(x.env, { approvals: v })} />
            ) },
            { title: 'Change ticket', render: (_: unknown, x) => <Checkbox disabled={!arch} checked={x.rule.changeTicket} onChange={(e) => setRule(x.env, { changeTicket: e.target.checked })} /> },
            { title: 'Test evidence', render: (_: unknown, x) => <Checkbox disabled={!arch} checked={x.rule.evidence} onChange={(e) => setRule(x.env, { evidence: e.target.checked })} /> },
            { title: 'Passing API tests (F9)', render: (_: unknown, x) => <Checkbox disabled={!arch} checked={!!x.rule.tests} onChange={(e) => setRule(x.env, { tests: e.target.checked })} /> },
            { title: 'Security for sensitive APIs', render: (_: unknown, x) => <Checkbox disabled={!sec || locked(data.policy.stages[x.env]?.securityForSensitive, x.rule.securityForSensitive)} checked={x.rule.securityForSensitive} onChange={(e) => setRule(x.env, { securityForSensitive: e.target.checked })} /> },
          ]} />
        <Space style={{ marginTop: 12 }} wrap>
          <span>Production rollbacks need:</span>
          <Select mode="multiple" style={{ minWidth: 240 }} disabled={!arch} value={p.rollbackApprovals} options={roleOptions} placeholder="no approval (fastest restore)" onChange={(v: Role[]) => setP({ ...p, rollbackApprovals: v })} />
          <span>Production must run the tested bundle:</span>
          <Switch disabled={!arch} checked={p.requireSameBundle} onChange={(v) => setP({ ...p, requireSameBundle: v })} />
        </Space>
      </Card>

      <Card size="small" title="Quality gates (every proxy and shared flow pipeline)" styles={{ title: { whiteSpace: 'normal' } }}>
        <Descriptions size="small" column={1} colon={false} styles={{ label: { flex: '0 0 260px', whiteSpace: 'normal' }, content: { minWidth: 0 } }}>
          <Descriptions.Item label={<Flex vertical><span>Lint</span><Hint>apigeelint</Hint></Flex>}>always blocks · excluded rules{' '}
            <Input style={{ width: 200 }} disabled={!arch} value={p.gates.apigeelintExcluded} onChange={(e) => setP({ ...p, gates: { ...p.gates, apigeelintExcluded: e.target.value.toUpperCase() } })} placeholder="BN003" />
          </Descriptions.Item>
          <Descriptions.Item label="Secret scan">
            <Select style={{ width: 160 }} disabled={!sec} value={p.gates.secretScan} onChange={(v) => setP({ ...p, gates: { ...p.gates, secretScan: v } })} options={[{ value: 'block', label: 'block' }, { value: 'warn', label: 'warn only', disabled: locked(data.policy.gates.secretScan === 'block', true) }]} />
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>Security profiles</span><Hint>F2</Hint></Flex>}>
            <div>
              <Select style={{ width: 160 }} disabled={!sec} value={p.gates.securityBaseline ?? 'warn'} onChange={(v) => setP({ ...p, gates: { ...p.gates, securityBaseline: v } })}
                options={(['off', 'warn', 'block'] as const).map((v) => ({ value: v, label: v === 'warn' ? 'warn only' : v, disabled: !security && ({ off: 0, warn: 1, block: 2 }[v] < { off: 0, warn: 1, block: 2 }[data.policy.gates.securityBaseline ?? 'warn']) }))} />
              <Hint block style={{ marginTop: 4 }}>a proxy with a profile has no own authentication; every other proxy authenticates; exceptions in security/exceptions.json</Hint>
            </div>
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>Unit tests</span><Hint>tests/unit/&lt;artifact&gt;/</Hint></Flex>}>
            <Select style={{ width: 160 }} disabled={!arch} value={p.gates.unitTests} onChange={(v) => setP({ ...p, gates: { ...p.gates, unitTests: v } })}
              options={[{ value: 'off', label: 'off' }, { value: 'when-present', label: 'run when present' }, { value: 'required', label: 'required for code' }]} />
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>API tests after deployment</span><Hint>F9 · tests/api/&lt;proxy&gt;.json</Hint></Flex>}>
            <div>
              <Select style={{ width: 160 }} disabled={!arch} value={p.gates.apiTests ?? 'warn'} onChange={(v) => setP({ ...p, gates: { ...p.gates, apiTests: v } })}
                options={[{ value: 'off', label: 'off' }, { value: 'warn', label: 'warn only' }, { value: 'block', label: 'block' }]} />
              <Hint block style={{ marginTop: 4 }}>block: a failed run fails the job and blocks the promotion of that revision</Hint>
            </div>
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>Breaking contract changes</span><Hint>F10 · contracts/&lt;proxy&gt;.json</Hint></Flex>}>
            <div>
              <Select style={{ width: 160 }} disabled={!arch} value={p.gates.breakingChanges ?? 'warn'} onChange={(v) => setP({ ...p, gates: { ...p.gates, breakingChanges: v } })}
                options={[{ value: 'off', label: 'off' }, { value: 'warn', label: 'warn only' }, { value: 'block', label: 'block' }]} />
              <Hint block style={{ marginTop: 4 }}>compares the contract with the default branch; a breaking change needs a new major version (new proxy -vN)</Hint>
            </div>
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>Service callout logging</span><Hint>F5 · sf-callout-log-v1</Hint></Flex>}>
            <div>
              <Select style={{ width: 160 }} disabled={!arch} value={p.gates.calloutLogging ?? 'block'} onChange={(v) => setP({ ...p, gates: { ...p.gates, calloutLogging: v } })}
                options={[{ value: 'off', label: 'off' }, { value: 'warn', label: 'warn only' }, { value: 'block', label: 'block' }]} />
              <Hint block style={{ marginTop: 4 }}>every ServiceCallout must be followed, in the same flow, by a FlowCallout to sf-callout-log-v1 with callout.input.name = the policy</Hint>
            </div>
          </Descriptions.Item>
          <Descriptions.Item label={<Flex vertical><span>Spectral</span><Hint>.spectral.yaml in the repo</Hint></Flex>}>
            <Select style={{ width: 160 }} disabled={!arch} value={p.gates.spectral} onChange={(v) => setP({ ...p, gates: { ...p.gates, spectral: v } })} options={[{ value: 'off', label: 'off' }, { value: 'warn', label: 'warn' }, { value: 'block', label: 'block' }]} />
          </Descriptions.Item>
        </Descriptions>
        <Alert type="info" showIcon style={{ marginTop: 8 }} message="Save, then Publish gate settings: the portal commits ci/quality-gates.json with a pull request. Pipelines read the file from the branch they build – merge it into the base and the default branch." />
      </Card>
    </>
  );
}
