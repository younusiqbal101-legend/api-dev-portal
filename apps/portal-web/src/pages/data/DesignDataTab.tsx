import { Alert, Card, Col, Row, Statistic, Table, Tag, Tooltip, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { api } from '../../api';
import { ListSkeleton } from '../../components/feedback';
import type { DataClass, DataField } from '../../types';
import { ClassTag, MaskView } from './DataGovernancePage';

/** F3: the data view of a design – class of every field, what is masked in debug sessions, catalogue suggestions. */
export default function DesignDataTab({ designId }: { designId: string }) {
  const { data: x, isLoading, error } = useQuery({ queryKey: ['design-data', designId], queryFn: () => api.data.design(designId) });
  if (error) return <Alert type="warning" showIcon message="The data view needs a role on the API team." />;
  if (isLoading || !x) return <ListSkeleton rows={5} />;
  const c = x.counts;
  return (
    <Flex vertical gap={16}>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="API class" valueRender={() => <ClassTag cls={x.apiClass} />} /><Typography.Text type="secondary">highest field: {x.highestFieldClass}</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Fields classified explicitly" value={`${c.explicit} / ${c.fields}`} /></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Masked in debug sessions" value={c.masked} /><Typography.Text type="secondary">{c.restricted} restricted</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="To check" value={c.suspects + c.unknownTerms} valueStyle={c.suspects + c.unknownTerms ? { color: '#d46b08' } : undefined} /><Typography.Text type="secondary">{c.suspects} look personal · {c.unknownTerms} unknown terms · {c.suggestions} suggestions</Typography.Text></Card></Col>
      </Row>
      {x.policy && (
        <Alert type={x.review.required ? 'warning' : 'info'} showIcon
          message={`${x.apiClass}: logs kept ${x.policy.logRetentionDays} days · caching ${x.policy.cache.toLowerCase()} · ${x.review.required ? 'Data Governance reviews this design before approval' : 'no DATA review needed'}`}
          description={x.review.review ? `DATA review: ${x.review.review.decision === 'DATA_OK' ? 'cleared' : 'concerns'} by ${x.review.review.reviewer_name}${x.review.review.comments ? ` – ${x.review.review.comments}` : ''}` : undefined} />
      )}
      <Card size="small" title="Fields">
        <Table<DataField> size="small" rowKey={(f) => `${f.operationId}:${f.direction}:${f.status ?? ''}:${f.location}:${f.jsonPath ?? f.name}`} dataSource={x.fields} pagination={{ pageSize: 20 }} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Operation', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (_: unknown, f) => <><Tag>{f.verb.toUpperCase()}</Tag><code>{f.path}</code></>, filters: [...new Set(x.fields.map((f) => f.operationId))].map((o) => ({ text: o, value: o })), onFilter: (v, f) => f.operationId === v },
            { title: 'Field', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (_: unknown, f) => <><Tag style={{ whiteSpace: 'normal' }}>{f.direction}{f.status ? ` ${f.status}` : ''} {f.location}</Tag><code>{f.jsonPath ?? f.name}</code></> },
            { title: 'Class', dataIndex: 'effectiveClass', render: (cl: DataClass, f) => <><ClassTag cls={cl} />{!f.explicit && <div><Typography.Text type="secondary">inherited</Typography.Text></div>}</>,
              filters: ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'].map((v) => ({ text: v, value: v })), onFilter: (v, f) => f.effectiveClass === v },
            { title: 'Marked as', responsive: ['md'], render: (_: unknown, f) => (
              <>
                {f.term && <Tag color={f.unknownTerm ? 'red' : 'geekblue'}>{f.term}{f.unknownTerm ? ' (unknown)' : ''}</Tag>}
                {f.explicitClass && <Tag>x-data-classification</Tag>}
                {f.pii && <Tag color="purple">x-pii</Tag>}
              </>
            ) },
            { title: 'Masked', dataIndex: 'masked', responsive: ['sm'], render: (m: boolean) => (m ? <CheckCircle2 size={16} color="#389e0d" /> : null) },
            { title: 'Check', responsive: ['sm'], render: (_: unknown, f) => (
              <>
                {f.suspect && <Tooltip title="The name looks like personal data. Mark it with x-pii and/or x-data-term, or leave it if it is not personal data (rule DATA-004)."><Tag color="orange">looks personal</Tag></Tooltip>}
                {f.suggestedTerm && <Tooltip title="Suggested x-data-term: a catalogue term lists this name as alias"><Tag color="cyan">term: {f.suggestedTerm}</Tag></Tooltip>}
              </>
            ),
              filters: [{ text: 'needs attention', value: 'x' }], onFilter: (_v, f) => f.suspect || !!f.suggestedTerm || f.unknownTerm },
          ]} />
      </Card>
      <Card size="small" title="Debug mask set of this API (added to the environment mask with the baseline)">
        <MaskView mask={x.mask} />
        <Descriptions size="small" column={1}>
          <Descriptions.Item label="Note">Apigee masks per environment for every proxy; only fields marked x-pii or classified CONFIDENTIAL / RESTRICTED explicitly or by their term are masked (inherited classes are not).</Descriptions.Item>
        </Descriptions>
      </Card>
    </Flex>
  );
}
