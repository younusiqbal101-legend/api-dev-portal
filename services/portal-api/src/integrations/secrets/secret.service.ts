/**
 * Stores secrets (client secrets, secret KVM values) in Google Secret Manager.
 * The portal DB and git only ever hold the *reference* (projects/<p>/secrets/<id>/versions/<v>).
 */
import axios from 'axios';
import { GoogleAuth } from 'google-auth-library';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const mockStore = new Map<string, string>();
const BASE = 'https://secretmanager.googleapis.com/v1';

const sanitize = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 255);

async function headers() {
  return { Authorization: `Bearer ${await auth.getAccessToken()}` };
}

export const secretService = {
  /** Lists one secret to prove the credentials can reach Secret Manager in the configured project. */
  async health() {
    await axios.get(`${BASE}/projects/${config.secrets.project}/secrets`, { headers: await headers(), params: { pageSize: 1 } });
    return { project: config.secrets.project };
  },

  /** Creates the secret if needed and adds a new version. Returns the version resource name. */
  async put(secretId: string, value: string, labels: Record<string, string> = {}): Promise<string> {
    const id = sanitize(secretId);
    const project = config.secrets.project; // defaults to the Apigee org (= GCP project id)
    if (isMock('secrets')) {
      const ref = `projects/${project}/secrets/${id}/versions/1`;
      mockStore.set(ref, value);
      logger.info({ ref }, '[secrets:mock] stored');
      return ref;
    }
    const h = await headers();
    try {
      await axios.post(`${BASE}/projects/${project}/secrets`, { replication: { automatic: {} }, labels }, { headers: h, params: { secretId: id } });
    } catch (e: any) {
      if (e.response?.status !== 409) throw e; // already exists
    }
    const { data } = await axios.post(
      `${BASE}/projects/${project}/secrets/${id}:addVersion`,
      { payload: { data: Buffer.from(value, 'utf8').toString('base64') } },
      { headers: h },
    );
    return data.name as string;
  },

  /** Reads a secret version (used only for one-time credential reveal to the owner). */
  async get(ref: string): Promise<string> {
    if (isMock('secrets')) return mockStore.get(ref) ?? '(mock secret unavailable after restart)';
    const { data } = await axios.get(`${BASE}/${ref}:access`, { headers: await headers() });
    return Buffer.from(data.payload.data, 'base64').toString('utf8');
  },
};
