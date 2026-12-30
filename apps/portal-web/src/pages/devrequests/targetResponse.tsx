/**
 * Backend response rules of a target (sf-target-response-v1): the format of the backend's answers, which HTTP status codes are a
 * success, for XML / SOAP the error object or status field, and where the error's code, description and system stand.
 * The server checks the fields (targetresponse.standard.ts); this file only shows them.
 */
import { Col, Form, type FormInstance, Input, InputNumber, Radio, Row, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Hint } from '../../components/ui';

type Path = (string | number)[];
export interface TargetResponse {
  format?: 'JSON' | 'XML' | 'SOAP' | 'OTHER';
  successCodes?: (number | string)[];
  errorObject?: string;
  statusField?: string;
  successValues?: string[];
  error?: { code?: string; message?: string; system?: string };
  errorSystem?: string;
  errorStatus?: number;
}

/** Same as DEFAULT_RESPONSE of the API: what a request saved before this feature starts with. */
export const DEFAULT_RESPONSE: TargetResponse = { format: 'JSON', successCodes: [200, 201, 202, 204], successValues: [], error: {}, errorSystem: 'BACKEND', errorStatus: 502 };

const FORMATS = [{ value: 'JSON', label: 'JSON' }, { value: 'XML', label: 'XML' }, { value: 'SOAP', label: 'SOAP' }, { value: 'OTHER', label: 'Other' }];
const EXAMPLES = {
  JSON: { code: '$.error.code', message: '$.error.description', system: '$.error.system', object: '', status: '' },
  XML: { code: '/response/error/code', message: '/response/error/text', system: '/response/error/system', object: '/response/error', status: '/response/returnCode' },
  SOAP: { code: '/Envelope/Body/Fault/detail/error/code', message: '/Envelope/Body/Fault/faultstring', system: 'errorSystem', object: '/Envelope/Body/result/error', status: '/Envelope/Body/result/status' },
};
const HOW = {
  JSON: 'The HTTP status decides: a code of the list is a success, every other one an error. Fields: a name (errorCode) or a path from the root ($.error.code, $.errors[0].code).',
  XML: 'A status outside the list is an error. With a status of the list the payload decides: enter the error object, the status field, or both. Fields: an element name (errorCode), a path (/response/error/code) or an attribute (/response/@status); prefixes are ignored.',
  SOAP: 'A status outside the list or a SOAP Fault is an error; the Fault\'s code and text are read without further settings. Enter an error object or a status field when the backend reports errors inside a normal answer. Fields: an element name, a path (/Envelope/Body/…) or an attribute; prefixes are ignored.',
  OTHER: 'The HTTP status alone decides; the payload is not read.',
};
const tags = { mode: 'tags' as const, open: false, suffixIcon: null };
const asText = (v?: unknown[]) => ({ value: (v ?? []).map(String) });

/** `name` = the fields' form names (relative inside a Form.List), `path` = the same place from the form's root. */
export function ResponseFields({ form, name, path }: { form: FormInstance; name: Path; path: Path }) {
  const format: keyof typeof HOW = Form.useWatch([...path, 'format'], form) ?? 'JSON';
  const statusField: string | undefined = Form.useWatch([...path, 'statusField'], form);
  const systems = useQuery({ queryKey: ['error-systems'], queryFn: api.errorSystems.list });
  const xml = format === 'XML' || format === 'SOAP';
  const ex = EXAMPLES[format === 'OTHER' ? 'JSON' : format];
  /** a path of the other notation ($.a.b or /a/b) cannot be used any more; plain names stay */
  const onFormat = (next: string) => {
    if (next === 'OTHER') return;
    const wrong = next === 'JSON' ? /[/@]/ : /^\$/;
    for (const f of [['error', 'code'], ['error', 'message'], ['error', 'system']]) {
      if (wrong.test(form.getFieldValue([...path, ...f]) ?? '')) form.setFieldValue([...path, ...f], undefined);
    }
  };
  return (
    <>
      <Row gutter={16}>
        <Col xs={24} xl={9}><Form.Item name={[...name, 'format']} label="Response format"><Radio.Group optionType="button" options={FORMATS} onChange={(e) => onFormat(e.target.value)} /></Form.Item></Col>
        <Col xs={24} xl={15}><Form.Item name={[...name, 'successCodes']} label="HTTP status codes that mean success" getValueProps={asText}
          rules={[
            { required: true, message: 'Enter at least one status code' },
            { validator: (_, v?: unknown[]) => ((v ?? []).every((x) => /^[23]\d\d$/.test(String(x))) ? Promise.resolve() : Promise.reject(new Error('Codes from 200 to 399'))) },
          ]}>
          <Select {...tags} tokenSeparators={[',', ' ']} placeholder="200, 201, 202" />
        </Form.Item></Col>
      </Row>
      <Hint block style={{ marginBottom: 12 }}>{HOW[format]}</Hint>
      {xml && (
        <Row gutter={16}>
          <Col xs={24} xl={8}><Form.Item name={[...name, 'errorObject']} label="Error object" tooltip="An element that is present and filled only when the call failed."><Input placeholder={ex.object} /></Form.Item></Col>
          <Col xs={24} xl={8}><Form.Item name={[...name, 'statusField']} label="Status field" tooltip="An element or attribute with the result of the call. Any other value than the success values, or no value, is an error."><Input placeholder={ex.status} /></Form.Item></Col>
          <Col xs={24} xl={8}><Form.Item name={[...name, 'successValues']} label="Values that mean success" dependencies={[[...name, 'statusField']]} rules={[{ required: !!statusField, message: 'Enter the values that mean success' }]}>
            <Select {...tags} tokenSeparators={[',']} placeholder="0, OK" />
          </Form.Item></Col>
        </Row>
      )}
      <Row gutter={16}>
        {format !== 'OTHER' && (
          <>
            <Col xs={24} xl={8}><Form.Item name={[...name, 'error', 'code']} label="Error code field"><Input placeholder={ex.code} /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={[...name, 'error', 'message']} label="Error description field"><Input placeholder={ex.message} /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={[...name, 'error', 'system']} label="Error system field"><Input placeholder={ex.system} /></Form.Item></Col>
          </>
        )}
        <Col xs={24} xl={8}><Form.Item name={[...name, 'errorSystem']} label="Error system" rules={[{ required: true }]}
          tooltip="System of the error catalogue the backend's codes belong to. Used when the payload does not name one.">
          <Select showSearch loading={systems.isLoading} options={(systems.data ?? []).filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }))} />
        </Form.Item></Col>
        <Col xs={24} xl={8}><Form.Item name={[...name, 'errorStatus']} label="Status for backend failures" rules={[{ required: true }]}
          tooltip="Sent to the consumer when the backend's status cannot be passed on (5xx, 401, 407, or an error with status 200) and the error catalogue has no own status for the code.">
          <InputNumber min={400} max={599} style={{ width: '100%' }} />
        </Form.Item></Col>
      </Row>
    </>
  );
}

/** "Same as …" or own rules; own rules start as a copy of the inherited ones. */
export function OwnResponseSwitch({ form, path, inherited, inheritedLabel, onChange, size }: {
  form: FormInstance; path: Path; inherited: () => TargetResponse | undefined; inheritedLabel: string; onChange: () => void; size?: 'small';
}) {
  const own = !!Form.useWatch(path, { form, preserve: true });
  return (
    <Radio.Group optionType="button" size={size} value={own} aria-label="Backend response rules"
      options={[{ value: false, label: inheritedLabel }, { value: true, label: 'Own rules' }]}
      onChange={(e) => {
        form.setFieldValue(path, e.target.value ? structuredClone(inherited() ?? DEFAULT_RESPONSE) : undefined);
        onChange();
      }} />
  );
}

/** The rules as text, for read-only pages. */
export function ResponseText({ value }: { value?: TargetResponse }) {
  const r = { ...DEFAULT_RESPONSE, ...value };
  const xml = r.format === 'XML' || r.format === 'SOAP';
  const fields = r.format === 'OTHER' ? [] : ([['code', r.error?.code], ['description', r.error?.message], ['system', r.error?.system]] as const).filter(([, v]) => v);
  return (
    <span style={{ overflowWrap: 'anywhere' }}>
      {r.format === 'OTHER' ? 'Other format' : r.format} · success HTTP {r.successCodes?.join(', ')}
      {r.format === 'SOAP' && <> · error = SOAP Fault</>}
      {xml && r.errorObject && <> · error object <Typography.Text code>{r.errorObject}</Typography.Text></>}
      {xml && r.statusField && <> · status <Typography.Text code>{r.statusField}</Typography.Text> = {r.successValues?.join(' | ')}</>}
      {fields.map(([k, v]) => <span key={k}> · {k} <Typography.Text code>{v}</Typography.Text></span>)}
      {' '}· error system {r.errorSystem} · failures as {r.errorStatus}
    </span>
  );
}
