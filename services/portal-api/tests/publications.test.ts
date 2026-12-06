import { describe, expect, it } from 'vitest';
import { isInternal, majorOf, visibleAudiences } from '../src/modules/publications/publication.rules';

describe('who sees published API specs', () => {
  it('public developers (consumers) see only PUBLIC and BOTH', () => {
    expect(visibleAudiences(['CONSUMER'])).toEqual(['PUBLIC', 'BOTH']);
    expect(isInternal(['CONSUMER'])).toBe(false);
  });
  it('internal developers and other staff see everything published', () => {
    for (const role of ['DEVELOPER', 'DESIGNER', 'PUBLISHER', 'APPROVER', 'ADMIN'] as const)
      expect(visibleAudiences([role])).toEqual(['INTERNAL', 'PUBLIC', 'BOTH']);
    expect(visibleAudiences(['CONSUMER', 'DEVELOPER'])).toContain('INTERNAL');
  });
  it('a newer spec of the same major version replaces the published one', () => {
    expect(majorOf('1.0.0')).toBe('v1');
    expect(majorOf('1.4.2')).toBe('v1');
    expect(majorOf('2.0.0')).toBe('v2');
  });
});
