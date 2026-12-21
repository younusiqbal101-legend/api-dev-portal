/**
 * F3 Data Governance & Privacy: the standard (classes, policies, terms – in step with migration 016), the lint rules
 * DATA-001…004, field extraction and debug-mask sets, the files committed to the APIM repo, the cache rule, the journey
 * step, and the runtime parts (sf-logging-v1 reads the data class; the datagov deploy kind).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { lintSpec } from '../src/modules/governance/ruleEngine';
import { entryDiff } from '../src/modules/data/data.service';
import { environmentFile, registrationFile, retentionFile, RegisteredApi } from '../src/modules/data/data.files';
import {
  apiKey, BASELINE_MASK, cacheIssues, classifyApi, DATA_CLASSES, DATA_KVM, dataReviewRequired, DEFAULT_CLASS_POLICIES, DEFAULT_TERMS, effectiveClass, envFilePath,
  isMaskedField, jsonSeg, looksPersonal, markedNodes, maskMissing, maskSetOf, maskSize, maxClass, mergeMasks, operationFields, policyProblems, raiseForPersonalData,
  registrationPath, TermIndex, termProblems,
} from '../src/modules/data/data.standard';
import { buildJourney, type JourneyFacts, type Person } from '../src/modules/journey/journey.rules';

const ROOT = path.join(__dirname, '../../..');
const APIM = path.join(ROOT, 'templates/apim-repo');
const SQL = fs.readFileSync(path.join(__dirname, '../src/db/migrations/016_data_governance.sql'), 'utf8');
const sample = () => YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const TERMS: TermIndex = new Map(DEFAULT_TERMS.map((t) => [t.name, { class: t.class, pii: t.pii, status: t.status }]));
const flows = (over: Partial<Record<'preFlow' | 'postFlow' | 'targetPreFlow' | 'targetPostFlow', string[]>> = {}) => ({ preFlow: [], postFlow: [], targetPreFlow: [], targetPostFlow: [], ...over });

/** A small API: a customer resource with body, header and query fields. */
function customerApi(cls = 'CONFIDENTIAL') {
  return {
    openapi: '3.0.3',
    info: { title: 'Customers', version: '1.0.0', 'x-api-metadata': { dataClassification: cls } },
    paths: {
      '/customers': {
        get: {
          operationId: 'listCustomers',
          parameters: [
            { name: 'email', in: 'query', schema: { type: 'string' }, 'x-data-term': 'customer.email' },
            { name: 'X-Request-Id', in: 'header', schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'ok',
              headers: { 'X-Customer-Ref': { schema: { type: 'string' }, 'x-pii': true } },
              content: { 'application/json': { schema: { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Customer' } } } } } },
            },
          },
        },
        post: {
          operationId: 'createCustomer',
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } },
          responses: { '201': { description: 'created', content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } } },
        },
      },
    },
    components: {
      schemas: {
        Customer: {
          type: 'object',
          properties: {
            id: { type: 'string', 'x-data-term': 'customer.id' },
            email: { type: 'string', 'x-pii': true, 'x-data-term': 'customer.email' },
            'home-address': { type: 'string', 'x-data-classification': 'CONFIDENTIAL' },
            nickname: { type: 'string' },
            properties: { type: 'object', description: 'a field called "properties"', properties: { theme: { type: 'string' } } },
            example: { type: 'string' },
          },
          example: { email: 'jane@example.com' },
        },
      },
    },
  } as any;
}

describe('F3 standard', () => {
  it('keeps the class policies in step with migration 016', () => {
    const rows = [...SQL.matchAll(/\('(PUBLIC|INTERNAL|CONFIDENTIAL|RESTRICTED)', '([^']+)', '([^']+)', (\d+), (true|false), '(ALLOWED|PRIVATE|NEVER)'\)/g)].map((m) => ({
      class: m[1], title: m[2], description: m[3], logRetentionDays: Number(m[4]), dataReview: m[5] === 'true', cache: m[6],
    }));
    expect(rows).toEqual(DEFAULT_CLASS_POLICIES);
    expect(DEFAULT_CLASS_POLICIES.map((p) => p.class)).toEqual([...DATA_CLASSES]);
  });

  it('keeps the field catalogue in step with migration 016', () => {
    const arr = (s: string) => [...s.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const rows = [...SQL.matchAll(/\('([a-z][\w.]+)', '([^']+)', '([^']+)', '(\w+)', (true|false), '(\w+)', ARRAY\[([^\]]*)\]::text\[\], (NULL|\d+), '([^']+)', ARRAY\[([^\]]*)\]::text\[\]\)/g)].map((m) => ({
      name: m[1], title: m[2], description: m[3], class: m[4], pii: m[5] === 'true', category: m[6], purposes: arr(m[7]), retentionDays: m[8] === 'NULL' ? null : Number(m[8]),
      ownerTeam: m[9], aliases: arr(m[10]), status: 'ACTIVE',
    }));
    expect(rows).toEqual(DEFAULT_TERMS);
    expect(DEFAULT_TERMS).toHaveLength(15);
  });

  it('every default term and policy is valid', () => {
    for (const t of DEFAULT_TERMS) expect(termProblems(t), t.name).toEqual([]);
    for (const p of DEFAULT_CLASS_POLICIES) expect(policyProblems(p), p.class).toEqual([]);
  });

  it('refuses policies that weaken RESTRICTED or CONFIDENTIAL data', () => {
    const r = DEFAULT_CLASS_POLICIES.find((p) => p.class === 'RESTRICTED')!;
    expect(policyProblems({ ...r, dataReview: false })).toContain('RESTRICTED data always needs the DATA review');
    expect(policyProblems({ ...r, cache: 'PRIVATE' })).toContain('RESTRICTED data is never cached');
    const c = DEFAULT_CLASS_POLICIES.find((p) => p.class === 'CONFIDENTIAL')!;
    expect(policyProblems({ ...c, cache: 'ALLOWED' })).toHaveLength(1);
    expect(policyProblems({ ...c, logRetentionDays: 0 })).toHaveLength(1);
  });

  it('refuses personal data terms below CONFIDENTIAL and bad names', () => {
    const t = DEFAULT_TERMS.find((x) => x.name === 'customer.email')!;
    expect(termProblems({ ...t, class: 'INTERNAL' })).toContain('personal data (pii) is at least CONFIDENTIAL');
    expect(termProblems({ ...t, name: 'Customer.Email' })).toHaveLength(1);
    expect(termProblems({ ...t, aliases: ['e mail'] })).toHaveLength(1);
  });

  it('orders classes', () => {
    expect(maxClass('INTERNAL', 'RESTRICTED', null, 'PUBLIC')).toBe('RESTRICTED');
    expect(maxClass()).toBe('PUBLIC');
  });

  it('recognises personal names but not geo coordinates', () => {
    for (const n of ['email', 'e_mail', 'phoneNumber', 'dateOfBirth', 'iban', 'cardNumber', 'postal-code', 'lastName']) expect(looksPersonal(n), n).toBe(true);
    for (const n of ['latitude', 'longitude', 'status', 'amount', 'emailVerified', 'name']) expect(looksPersonal(n), n).toBe(false);
  });

  it('requires the DATA review per class policy or for restricted fields', () => {
    expect(dataReviewRequired('INTERNAL', 'INTERNAL', DEFAULT_CLASS_POLICIES)).toBe(false);
    expect(dataReviewRequired('CONFIDENTIAL', 'CONFIDENTIAL', DEFAULT_CLASS_POLICIES)).toBe(true);
    expect(dataReviewRequired('INTERNAL', 'RESTRICTED', DEFAULT_CLASS_POLICIES)).toBe(true);
    expect(dataReviewRequired('CONFIDENTIAL', 'CONFIDENTIAL', DEFAULT_CLASS_POLICIES.map((p) => ({ ...p, dataReview: false })))).toBe(false);
  });
});

describe('F3 lint rules DATA-001…004', () => {
  const ids = async (doc: any) => (await lintSpec(doc)).violations.filter((v) => v.ruleId.startsWith('DATA-')).map((v) => `${v.ruleId}:${v.severity}`);

  it('accepts the reference specification (its e-mail fields are marked)', async () => {
    expect(await ids(sample())).toEqual([]);
  });

  it('DATA-001: invalid class values and term names', async () => {
    const doc = customerApi();
    doc.components.schemas.Customer.properties.nickname['x-data-classification'] = 'SECRET';
    doc.components.schemas.Customer.properties.id['x-data-term'] = 'Customer Id';
    expect((await ids(doc)).filter((x) => x.startsWith('DATA-001'))).toEqual(['DATA-001:error', 'DATA-001:error']);
  });

  it('DATA-002: no field above the API', async () => {
    const doc = customerApi('CONFIDENTIAL');
    doc.components.schemas.Customer.properties.nickname['x-data-classification'] = 'RESTRICTED';
    expect(await ids(doc)).toContain('DATA-002:error');
  });

  it('DATA-003: personal data at least CONFIDENTIAL', async () => {
    const doc = customerApi('INTERNAL');
    expect(await ids(doc)).toContain('DATA-003:error');
    doc.components.schemas.Customer.properties.email['x-data-classification'] = 'CONFIDENTIAL';
    // explicit CONFIDENTIAL above the INTERNAL API is now DATA-002 – the API class must be raised
    const after = await ids(doc);
    expect(after).toContain('DATA-002:error');
  });

  it('DATA-004: unmarked personal-looking fields are a warning', async () => {
    const doc = customerApi();
    doc.components.schemas.Customer.properties.phoneNumber = { type: 'string' };
    expect(await ids(doc)).toEqual(['DATA-004:warn']);
  });

  it('ignores examples, defaults and enums', async () => {
    const doc = customerApi();
    doc.components.schemas.Customer.example = { phoneNumber: '+31 6 1234 5678', email: 'x' };
    doc.components.schemas.Customer.properties.nickname.default = { email: 'x' };
    expect(await ids(doc)).toEqual([]);
  });
});

describe('F3 fields and masks', () => {
  it('markedNodes lists every property and parameter once, including a field called "properties"', () => {
    const names = markedNodes(customerApi()).map((n) => `${n.kind}:${n.name}`);
    expect(names).toEqual(expect.arrayContaining(['parameter:email', 'parameter:X-Request-Id', 'property:email', 'property:home-address', 'property:properties', 'property:theme', 'property:example']));
    expect(names.filter((n) => n === 'property:email')).toHaveLength(1);
  });

  it('jsonSeg quotes names that are not identifiers', () => {
    expect(jsonSeg('email')).toBe('.email');
    expect(jsonSeg('home-address')).toBe("['home-address']");
    expect(jsonSeg("o'brien")).toBe("['o\\'brien']");
  });

  it('operationFields resolves $ref and builds JSON paths per direction', () => {
    const f = operationFields(customerApi());
    const paths = f.filter((x) => x.location === 'body').map((x) => `${x.operationId}:${x.direction}:${x.jsonPath}`);
    expect(paths).toEqual(expect.arrayContaining([
      'listCustomers:response:$.items[*].email',
      "createCustomer:request:$['home-address']",
      'createCustomer:response:$.email',
      'createCustomer:request:$.properties.theme',
    ]));
    expect(f.find((x) => x.location === 'header' && x.direction === 'response')?.name).toBe('X-Customer-Ref');
  });

  it('survives recursive schemas', () => {
    const doc = customerApi();
    doc.components.schemas.Customer.properties.referrer = { $ref: '#/components/schemas/Customer' };
    expect(() => operationFields(doc)).not.toThrow();
  });

  it('effective class: explicit > term > personal > API; masking only for explicit sensitive data', () => {
    expect(effectiveClass({ explicitClass: 'RESTRICTED', term: 'customer.email', pii: true }, 'INTERNAL', TERMS)).toBe('RESTRICTED');
    expect(effectiveClass({ explicitClass: null, term: 'customer.email', pii: false }, 'INTERNAL', TERMS)).toBe('CONFIDENTIAL');
    expect(effectiveClass({ explicitClass: null, term: null, pii: true }, 'INTERNAL', TERMS)).toBe('CONFIDENTIAL');
    expect(effectiveClass({ explicitClass: null, term: null, pii: false }, 'CONFIDENTIAL', TERMS)).toBe('CONFIDENTIAL');
    expect(isMaskedField({ explicitClass: null, term: null, pii: false }, TERMS)).toBe(false);
    expect(isMaskedField({ explicitClass: null, term: 'customer.id', pii: false }, TERMS)).toBe(false);
    expect(isMaskedField({ explicitClass: null, term: 'account.balance', pii: false }, TERMS)).toBe(true);
  });

  it('maskSetOf: body paths, header and query variables of sensitive fields only', () => {
    const m = maskSetOf(customerApi(), TERMS);
    expect(m.requestJSONPaths).toEqual(['$.email', "$['home-address']"]);
    expect(m.responseJSONPaths).toEqual(['$.email', '$.items[*].email', "$.items[*]['home-address']", "$['home-address']"]);
    expect(m.variables).toEqual(['request.queryparam.email', 'response.header.x-customer-ref']);
    expect(m.requestJSONPaths.some((p) => p.includes('nickname') || p.endsWith('.id'))).toBe(false);
  });

  it('classifyApi: counts, suspects and unknown terms', () => {
    const doc = customerApi();
    doc.components.schemas.Customer.properties.phone = { type: 'string' };
    doc.components.schemas.Customer.properties.vat = { type: 'string', 'x-data-term': 'company.vatNumber' };
    const c = classifyApi(doc, TERMS);
    expect(c.apiClass).toBe('CONFIDENTIAL');
    expect(c.restrictedFields).toBe(0);
    expect(c.fields.filter((f) => f.suspect).map((f) => f.name)).toContain('phone');
    expect(c.fields.filter((f) => f.unknownTerm).map((f) => f.name)).toContain('vat');
    expect(classifyApi({ openapi: '3.0.3', info: {}, paths: {} }).apiClass).toBe('INTERNAL');
  });

  it('raiseForPersonalData raises the API to CONFIDENTIAL only when personal data is marked', () => {
    const doc = customerApi('INTERNAL');
    expect(raiseForPersonalData(doc)).toBe(true);
    expect(doc.info['x-api-metadata'].dataClassification).toBe('CONFIDENTIAL');
    const r = customerApi('RESTRICTED');
    expect(raiseForPersonalData(r)).toBe(false);
    const plain = customerApi('PUBLIC');
    delete plain.components.schemas.Customer.properties.email['x-pii'];
    delete plain.paths['/customers'].get.responses['200'].headers['X-Customer-Ref']['x-pii'];
    expect(raiseForPersonalData(plain)).toBe(false);
  });

  it('merges masks sorted and without duplicates; maskMissing lists what is not live', () => {
    const m = mergeMasks(BASELINE_MASK, { requestJSONPaths: ['$.password', '$.a'], responseJSONPaths: [], faultJSONPaths: [], variables: [] });
    expect(m.requestJSONPaths).toEqual(['$.a', '$.client_secret', '$.code_verifier', '$.password', '$.refresh_token']);
    expect(maskSize(maskMissing(m, { requestJSONPaths: ['$.a'] }))).toBe(maskSize(m) - 1);
    expect(maskSize(maskMissing(m, null))).toBe(maskSize(m));
  });

  it('the baseline always masks credentials and tokens', () => {
    expect(BASELINE_MASK.variables).toEqual(expect.arrayContaining(['request.header.authorization', 'request.header.x-api-key', 'request.formparam.client_secret']));
    expect(BASELINE_MASK.responseJSONPaths).toEqual(expect.arrayContaining(['$.access_token', '$.refresh_token', '$.id_token']));
  });
});

describe('F3 files', () => {
  const api = (proxyName: string, apiClass: any, mask = maskSetOf(customerApi(), TERMS)): RegisteredApi => ({ proxyName, designId: `d-${proxyName}`, title: proxyName, version: '1.0.0', apiClass, mask });

  it('environment file: baseline + every API, A.<proxy> entries, prune', () => {
    const f = environmentFile({ folder: 'eval', apis: [api('orders-v1', 'INTERNAL', BASELINE_MASK), api('customers-v1', 'CONFIDENTIAL'), api('customers-v1', 'CONFIDENTIAL')], policies: DEFAULT_CLASS_POLICIES, meta: { generatedBy: 'test' } });
    expect(f.path).toBe(envFilePath('eval'));
    expect(f.path).toBe('data/environments/eval.json');
    expect(f.content.prune).toBe(true);
    expect(f.content.kvm).toBe(DATA_KVM);
    expect(f.apis).toEqual(['customers-v1', 'orders-v1']);
    expect(f.content.entries.map((e) => e.key)).toEqual([apiKey('customers-v1'), apiKey('orders-v1')]);
    expect(f.content.entries[0].value).toMatchObject({ class: 'CONFIDENTIAL', retentionDays: 30, version: '1.0.0' });
    expect(f.content.entries[1].value).toMatchObject({ class: 'INTERNAL', retentionDays: 90 });
    expect(f.content.debugMask.variables).toEqual(expect.arrayContaining([...BASELINE_MASK.variables, 'request.queryparam.email']));
    expect(f.masked).toBe(maskSize(f.content.debugMask));
  });

  it('registration file: one API, added to the live mask (no prune)', () => {
    const f = registrationFile('dev', api('customers-v1', 'CONFIDENTIAL'), DEFAULT_CLASS_POLICIES, { generatedBy: 'test' });
    expect(f.path).toBe(registrationPath('dev', 'customers-v1'));
    expect(f.path).toBe('data/registrations/dev/customers-v1.json');
    expect(f.content.prune).toBe(false);
    expect(f.content.entries).toHaveLength(1);
  });

  it('files hold no secret values – names, classes and paths only', () => {
    const f = environmentFile({ folder: 'eval', apis: [api('customers-v1', 'CONFIDENTIAL')], policies: DEFAULT_CLASS_POLICIES, meta: { generatedBy: 'test' } });
    expect(JSON.stringify(f.content)).not.toMatch(/jane@example\.com|Bearer |secret-/i);
  });

  it('retention file: one bucket and filter per class', () => {
    const r = retentionFile(DEFAULT_CLASS_POLICIES);
    expect(r.classes.map((c) => `${c.class}:${c.retentionDays}:${c.bucket}`)).toEqual([
      'CONFIDENTIAL:30:apim-logs-confidential', 'INTERNAL:90:apim-logs-internal', 'PUBLIC:365:apim-logs-public', 'RESTRICTED:30:apim-logs-restricted',
    ]);
    expect(r.classes[0].filter).toContain('jsonPayload.dataClass="CONFIDENTIAL"');
  });

  it('entryDiff: missing, outdated and extra A.* keys (other keys ignored)', () => {
    const expected = [{ key: 'A.orders-v1', value: { schema: 'apim-data v1', class: 'INTERNAL', retentionDays: 90, masked: 14, version: '1.0.0' } }, { key: 'A.pay-v1', value: { class: 'RESTRICTED' } }];
    const live = [
      { name: 'A.orders-v1', value: JSON.stringify({ version: '1.0.0', masked: 14, retentionDays: 90, class: 'INTERNAL', schema: 'apim-data v1' }) },
      { name: 'A.old-v1', value: '{}' },
      { name: 'OTHER', value: 'x' },
    ];
    expect(entryDiff(expected, live)).toEqual({ missing: ['A.pay-v1'], stale: [], extra: ['A.old-v1'] });
    expect(entryDiff(expected, [{ name: 'A.orders-v1', value: '{"class":"PUBLIC"}' }, { name: 'A.pay-v1', value: 'not json' }]).stale).toEqual(['A.orders-v1', 'A.pay-v1']);
  });
});

describe('F3 cache rule (development request)', () => {
  it('refuses response-cache shared flows for RESTRICTED data only', () => {
    expect(cacheIssues('RESTRICTED', DEFAULT_CLASS_POLICIES, flows({ postFlow: ['sf-response-cache-v1'] }))).toHaveLength(1);
    expect(cacheIssues('RESTRICTED', DEFAULT_CLASS_POLICIES, flows({ preFlow: ['sf-logging-v1'] }))).toEqual([]);
    expect(cacheIssues('CONFIDENTIAL', DEFAULT_CLASS_POLICIES, flows({ postFlow: ['sf-response-cache-v1'] }))).toEqual([]);
  });
});

describe('F3 journey', () => {
  const p = (name: string): Person => ({ id: name, name });
  const at = (h: number) => `2026-12-01T${String(h).padStart(2, '0')}:00:00.000Z`;
  const facts = (over: Partial<JourneyFacts> = {}, design: Partial<JourneyFacts['design']> = {}): JourneyFacts => ({
    design: {
      id: 'd1', name: 'customers', title: 'Customers API', version: '1.0.0', status: 'SUBMITTED', consumer_type: 'INTERNAL', data_classification: 'CONFIDENTIAL',
      owner: p('Dana'), productOwner: p('Olga'), created_at: at(1), submitted_at: at(2), approved_at: null, deprecated_at: null, deprecated_by: null,
      deprecation_reason: null, sunset_date: null, retired_at: null, retired_by: null, data_review_required: true, ...design,
    },
    submissions: [{ at: at(2), actor: p('Dana') }], confluencePublished: [], designReviews: [], devRequests: [], publications: [], onboardings: [],
    roleHolders: { APPROVER: [p('Gita')], SECURITY: [p('Sam')], DATA: [p('Dara')] } as any,
    now: new Date('2026-12-15T00:00:00Z'),
    ...over,
  });
  const nodes = (f: JourneyFacts) => buildJourney(f).nodes;

  it('waits on DATA when the review is required', () => {
    const n = nodes(facts()).find((x) => x.title === 'Data review');
    expect(n?.state).toBe('current');
    expect(n?.waitingOn?.map((x: Person) => x.name)).toEqual(['Dara']);
  });

  it('shows the review as done after DATA_OK and has no data step when not required', () => {
    const done = nodes(facts({ designReviews: [{ decision: 'DATA_OK', reviewer: p('Dara'), comments: null, at: at(3) }] }));
    expect(done.find((x) => x.title === 'Data review: cleared')?.state).toBe('done');
    const none = nodes(facts({}, { data_review_required: false }));
    expect(none.find((x) => x.title === 'Data review')).toBeUndefined();
  });
});

describe('F3 runtime: sf-logging-v1 and the datagov kind', () => {
  const SF = path.join(APIM, 'sharedflows/sf-logging-v1/sharedflowbundle');
  it('reads the data class from KVM data-governance before the log is built, never failing the call', () => {
    const flow = fs.readFileSync(path.join(SF, 'sharedflows/default.xml'), 'utf8');
    const idx = (s: string) => flow.indexOf(`<Name>${s}</Name>`);
    expect(idx('AM-DataKey')).toBeGreaterThan(-1);
    expect(idx('AM-DataKey')).toBeLessThan(idx('KVM-DataGetClass'));
    expect(idx('KVM-DataGetClass')).toBeLessThan(idx('JS-ObsBuildLog'));
    for (const p of ['AM-DataKey', 'KVM-DataGetClass']) expect(fs.readFileSync(path.join(SF, 'policies', `${p}.xml`), 'utf8')).toContain('continueOnError="true"');
    const kvm = fs.readFileSync(path.join(SF, 'policies/KVM-DataGetClass.xml'), 'utf8');
    expect(kvm).toContain(`mapIdentifier="${DATA_KVM}"`);
    expect(kvm).toContain('data.kvm.api');
  });

  it('Jenkinsfile.datagov refuses production and passes DATA_FILE to the deploy script', () => {
    const jf = fs.readFileSync(path.join(APIM, 'ci/Jenkinsfile.datagov'), 'utf8');
    expect(jf).toContain('KIND=datagov');
    expect(jf).toContain('DATA_FILE');
    expect(jf).toMatch(/prod/i);
  });

  it('the deploy script validates paths, merges or replaces the mask and prunes only A.* keys', () => {
    const sh = fs.readFileSync(path.join(APIM, 'ci/scripts/apigee-deploy.sh'), 'utf8');
    expect(sh).toContain('deploy_datagov');
    expect(sh).toMatch(/\n\s*datagov\)\s+deploy_datagov ;;/);
    expect(sh).toContain('debugmask?replaceRepeatedFields=true');
    expect(sh).toContain('^data/(environments/[a-z0-9-]+|registrations/[a-z0-9-]+/[a-z][a-z0-9-]+)\\.json$');
    expect(sh).toContain('^A\\.[a-z][a-z0-9-]{2,62}$');
  });

  it('the release jobs accept the datagov kind', () => {
    for (const f of ['Jenkinsfile.release-prod', 'Jenkinsfile.release-branch']) expect(fs.readFileSync(path.join(APIM, 'ci', f), 'utf8'), f).toContain('datagov');
  });
});
