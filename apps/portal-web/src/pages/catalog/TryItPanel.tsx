import { Alert, App, Button, Card, Col, Empty, Flex, Row, Segmented, Select, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, FlaskConical } from 'lucide-react';
import { LANGUAGES, buildRequest, codeSample, listOperations, mockResponse, responseCodes, type Language, type Spec } from './specSamples';
import { CodeBlock, MethodTag } from '../../components/ui';

/**
 * Code samples for every operation (curl, JavaScript, Python, Java) and a mock response built from the spec's examples,
 * so consumers can see what a call looks like before they have credentials. "Send in the sandbox" opens the sandbox
 * console with the request pre-filled.
 */
export default function TryItPanel({ spec, deployments }: { spec: Spec; deployments: { environment: string; gateway_url: string; base_path: string }[] }) {
  const { message } = App.useApp();
  const ops = useMemo(() => listOperations(spec), [spec]);
  const [opKey, setOpKey] = useState(ops[0] ? `${ops[0].method} ${ops[0].path}` : '');
  const [env, setEnv] = useState(deployments[0]?.environment);
  const [lang, setLang] = useState<Language>('curl');
  const op = ops.find((o) => `${o.method} ${o.path}` === opKey);
  const deployment = deployments.find((d) => d.environment === env);
  const baseUrl = deployment?.gateway_url ?? spec.servers?.[0]?.url ?? 'https://<gateway-host>/<base-path>';
  const codes = op ? responseCodes(op) : [];
  const [code, setCode] = useState<string>();
  const shownCode = code && codes.includes(code) ? code : codes.find((c) => c.startsWith('2')) ?? codes[0];

  if (!op) return <Card><Empty description="This specification has no operations" /></Card>;

  const request = buildRequest(spec, op, baseUrl);
  const sample = codeSample(request, lang);
  const mock = shownCode ? mockResponse(spec, op, shownCode) : undefined;
  const sandboxPath = deployment ? `${deployment.base_path}${request.url.slice(deployment.gateway_url.length)}` : null;

  const copy = async () => {
    await navigator.clipboard.writeText(sample);
    message.success('Copied');
  };

  return (
    <Card>
      <Flex vertical gap={16}><Flex wrap gap="small">
        <Select showSearch style={{ width: 420, maxWidth: '100%' }} value={opKey} onChange={(v) => { setOpKey(v); setCode(undefined); }}
          aria-label="Operation"
          options={ops.map((o) => ({ value: `${o.method} ${o.path}`, label: <><MethodTag method={o.method} />{o.path}{o.summary ? ` – ${o.summary}` : ''}</> }))}
          filterOption={(input, opt) => String(opt?.value).toLowerCase().includes(input.toLowerCase())} />
        {deployments.length > 1 && (
          <Select style={{ width: 160 }} value={env} onChange={setEnv} aria-label="Environment" options={deployments.map((d) => ({ value: d.environment, label: d.environment }))} />
        )}
      </Flex>
      {!deployments.length && <Alert showIcon type="info" message="Not deployed yet: the samples use the server from the specification." />}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={13}>
          <Flex justify="space-between" align="center" gap="small" style={{ marginBottom: 8 }}>
            <Segmented size="small" value={lang} onChange={(v) => setLang(v as Language)} options={[...LANGUAGES]} />
            <Button size="small" icon={<Copy size={14} />} onClick={copy}>Copy</Button>
          </Flex>
          <CodeBlock label={`${lang} sample`}>{sample}</CodeBlock>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
            Put your credentials in the environment (<code>ACCESS_TOKEN</code> or <code>API_KEY</code>) – never in source code.
            {request.mtls && ' This API requires mutual TLS: use the client certificate you registered during onboarding.'}
          </Typography.Paragraph>
          {sandboxPath && (
            <Link to={`/my-apps?method=${request.method}&path=${encodeURIComponent(sandboxPath)}`}
              state={{ body: request.body }}>
              <Button type="primary">Send in the sandbox</Button>
            </Link>
          )}
        </Col>
        <Col xs={24} xl={11}>
          <Flex justify="space-between" align="center" gap="small" style={{ marginBottom: 8 }}>
            <Typography.Text strong><FlaskConical size={16} style={{ verticalAlign: '-3px' }} /> Mock response</Typography.Text>
            <Select size="small" style={{ width: 120 }} value={shownCode} onChange={setCode} aria-label="Response status"
              options={codes.map((c) => ({ value: c, label: c }))} />
          </Flex>
          <CodeBlock>{mock !== undefined ? JSON.stringify(mock, null, 2) : '(no body)'}</CodeBlock>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
            Built from the specification's examples – no call is made. Use it to start coding before you have credentials.
          </Typography.Paragraph>
        </Col>
      </Row></Flex>
    </Card>
  );
}
