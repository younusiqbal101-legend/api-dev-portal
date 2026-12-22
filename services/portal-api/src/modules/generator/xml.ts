export const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Element text: quotes stay readable (conditions such as request.verb = "GET"). */
export const escText = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** <Step><Name>X</Name><Condition>..</Condition></Step> */
export const step = (name: string, condition?: string) =>
  `<Step><Name>${esc(name)}</Name>${condition ? `<Condition>${esc(condition)}</Condition>` : ''}</Step>`;

export const steps = (list: { policy: string; condition?: string }[], indent = '      ') =>
  list.length ? list.map((s) => `${indent}${step(s.policy, s.condition)}`).join('\n') + '\n' : '';

/** Converts an OpenAPI path (/customers/{id}) to an Apigee MatchesPath pattern (/customers/*). */
export const toMatchPath = (p: string) => p.replace(/\{[^}]+\}/g, '*');

export interface GeneratedFile {
  path: string;
  content: string;
  /** write only when the file does not exist yet on the branch (placeholders people fill in by hand, e.g. prod values) */
  ifMissing?: boolean;
}
