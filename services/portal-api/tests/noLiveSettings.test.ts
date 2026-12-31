/** Tests must never reach the real systems, whatever `.env` says. */
import { describe, expect, it } from 'vitest';
import { config, isMock } from '../src/config';

describe('test settings', () => {
  it('simulates every integration and reads nothing from .env', () => {
    for (const name of ['apigee', 'github', 'jenkins', 'confluence', 'secrets', 'mail'] as const) expect(isMock(name), name).toBe(true);
    expect(config.databaseUrl).toContain('127.0.0.1:9/');
    expect(config.confluence.token).toBeFalsy();
    expect(config.jenkins.token).toBeFalsy();
  });
});
