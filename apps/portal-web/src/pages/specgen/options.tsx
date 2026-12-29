import { Tag } from 'antd';
import type { BuildMode, DocType, OperationKind } from '../../types';

/** Choices shared by the wizard, the list and the job page of the YAML generator. */
export const BUILD_MODES: { value: BuildMode; label: string; desc: string }[] = [
  { value: 'STANDARD', label: 'Standard API', desc: 'Names, payloads and paging follow the design guidelines. With a target specification the API gets the same number of resources as the target.' },
  { value: 'PASS_THROUGH', label: 'Pass-through API', desc: 'Resources and success payloads of the target are used as they are. Failures always use the APIM standard error. Needs a target specification.' },
];
export const BuildModeTag = ({ mode }: { mode?: BuildMode }) => (
  <Tag color={mode === 'PASS_THROUGH' ? 'gold' : 'blue'}>{mode === 'PASS_THROUGH' ? 'Pass-through' : 'Standard'}</Tag>
);

export const AUDIENCES = [
  { value: 'INTERNAL', label: 'Internal', desc: 'Systems inside the company. OAuth 2.0 client credentials, corporate JWT or API key.' },
  { value: 'PARTNER', label: 'Partner (B2B)', desc: 'Known partners. Mutual TLS + OAuth 2.0 client credentials (certificate-bound tokens).' },
  { value: 'PUBLIC', label: 'Public', desc: 'Anyone outside the company: web / mobile apps or third-party systems.' },
];
export const PUBLIC_CLIENTS = [
  { value: 'BROWSER_APP', label: 'Web or mobile app – OAuth 2.0 Authorization Code with PKCE, CORS' },
  { value: 'EXTERNAL', label: 'Third-party systems – mutual TLS + OAuth 2.0 client credentials' },
];

export const DOC_TYPES: { value: DocType; label: string }[] = [
  { value: 'BRD', label: 'Business requirements (BRD)' },
  { value: 'USER_STORIES', label: 'User stories' },
  { value: 'SOLUTION_DESIGN', label: 'Solution design' },
  { value: 'TARGET_DESIGN', label: 'Target design' },
  { value: 'TARGET_SPEC', label: 'Target specification' },
  { value: 'OTHER', label: 'Other' },
];

export const KINDS: { value: OperationKind; label: string }[] = [
  { value: 'LIST', label: 'List' },
  { value: 'GET', label: 'Read one' },
  { value: 'CREATE', label: 'Create' },
  { value: 'UPDATE', label: 'Update' },
  { value: 'REPLACE', label: 'Replace' },
  { value: 'DELETE', label: 'Delete' },
  { value: 'ACTION', label: 'Action' },
];
export const kindLabel = (k: OperationKind) => KINDS.find((x) => x.value === k)?.label ?? k;
