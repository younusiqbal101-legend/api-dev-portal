/** A small API to try an edited Confluence template with before it is saved. */
import { DevRequestConfig } from '../devrequests/devRequest.schema';

const order = { type: 'object', required: ['orderId'], properties: { orderId: { type: 'string', maxLength: 36, 'x-target-name': 'order_id' }, note: { type: 'string', maxLength: 100, description: 'A & B' } } };
const json = (schema: any) => ({ content: { 'application/json': { schema } } });
export const SAMPLE_SPEC = {
  openapi: '3.0.3',
  info: { title: 'Sample Orders', version: '1.0.0', description: 'A sample', 'x-api-metadata': { apiName: 'sample-orders', domain: 'order', ownerTeam: 'team', consumerType: 'INTERNAL', dataClassification: 'INTERNAL' } },
  servers: [{ url: 'https://api.example.com/sample-orders/v1' }],
  'x-backend': { name: 'sample-backend', host: 'backend.example.com', port: 443, basePath: '/orders' },
  security: [{ apiKey: [] }],
  paths: {
    '/orders': {
      post: {
        operationId: 'createOrder', summary: 'Create an order', 'x-target-operation': { method: 'POST', path: '/orders' },
        parameters: [{ name: 'channel', in: 'query', required: false, schema: { type: 'string', maxLength: 10 } }],
        requestBody: { required: true, ...json(order) },
        responses: { '201': { description: 'Created', ...json(order) }, '400': { description: 'Invalid request' } },
      },
    },
  },
  components: { securitySchemes: { apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' } } },
};
export const sampleDevRequest = () =>
  DevRequestConfig.parse({
    proxyName: 'sample-orders-v1', basePath: '/sample-orders/v1', consumerType: 'INTERNAL',
    resources: [{ path: '/orders', verb: 'POST', operationId: 'createOrder', mediationNotes: 'A & B' }],
    security: { authType: 'API_KEY' }, traffic: { quota: { limit: 100, timeUnit: 'minute' } }, cors: {}, ipAllowlist: {}, threatProtection: {},
    target: { serverName: 'sample-backend', host: 'backend.example.com', basePath: '/orders' }, sharedFlows: {},
    consumers: [{ kind: 'DEVELOPER', consumerName: 'Sample', developerEmail: 'sample@example.com', appName: 'sample-app' }],
    product: { name: 'sample-orders-v1-product', displayName: 'Sample Orders' },
  });
