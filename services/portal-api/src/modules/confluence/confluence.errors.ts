import { AppError, BadRequest } from '../../common/errors';
import { config } from '../../config';
import { logger } from '../../common/logger';

/**
 * Single source of Confluence failure messages. Any raw axios/Confluence error from a publish is turned into a clear,
 * actionable message for the person (naming what to fix) instead of a bare "Request failed with status code 404".
 * AppErrors raised on purpose (a page that belongs to another API, a page changed under us) pass through unchanged.
 * Used by the manual publish paths (designs.service) and by provisioning's CONFLUENCE_UPDATE step.
 */
const UNREACHABLE = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET'];

export async function withConfluenceErrors<T>(write: () => Promise<T>, logCtx: Record<string, unknown> = {}): Promise<T> {
  try {
    return await write();
  } catch (e: any) {
    if (e instanceof AppError) throw e;
    const status: number | undefined = e?.response?.status;
    const body = e?.response?.data;
    const detail: string =
      (typeof body === 'string' ? body : body?.message || body?.errors?.[0]?.title || body?.errors?.[0]?.detail || '') || '';
    const baseUrl = config.confluence.baseUrl;
    logger.error({ err: e?.message, status, detail, code: e?.code, ...logCtx }, 'confluence request failed');

    // Confluence unreachable (wrong base URL, server down, DNS/timeout)
    if (!status && (UNREACHABLE.includes(e?.code) || /timeout/i.test(e?.message ?? ''))) {
      throw BadRequest(`Could not reach Confluence at ${baseUrl}. Check that the server is online and CONFLUENCE_BASE_URL is correct, then try again.`);
    }
    // Token / access problems. On Confluence Cloud an expired or wrong token comes back as 401, a 403
    // ("caller cannot access Confluence"), or a 404 on the v2 API — all mean the same thing in practice.
    if (status === 401 || status === 403 || status === 404 || /cannot access Confluence/i.test(detail)) {
      throw BadRequest(
        `Confluence rejected the request (HTTP ${status ?? '?'}). This is almost always an expired or invalid Confluence API token, ` +
          `or the token's account cannot access Confluence or the space "${config.confluence.spaceKey}". ` +
          `Create a new API token for the Confluence account and set CONFLUENCE_API_TOKEN in the portal's .env (and confirm CONFLUENCE_SPACE_KEY), then try again.`,
      );
    }
    // Any other Confluence-side rejection
    throw BadRequest(`Confluence publish failed (HTTP ${status ?? '?'})${detail ? `: ${detail}` : `: ${e.message}`}. Check the portal's Confluence settings and try again.`);
  }
}
