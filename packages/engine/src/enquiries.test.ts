import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './rules.js';
import { enquiries, groupRateShopping } from './enquiries.js';
import type { EnquiryInput } from './types.js';

const AS_OF = '2026-12-21';
const rules = DEFAULT_RULES;

const enq = (
  id: string,
  requestedOn: string,
  purpose: EnquiryInput['purpose'] = 'CREDIT_CARD',
): EnquiryInput => ({ id, requestedOn, purpose });

describe('groupRateShopping (blueprint rev 3, §3)', () => {
  it('collapses home-loan pulls within 14 days into one shopping event', () => {
    const { events, groupedAway } = groupRateShopping(
      [enq('h1', '2026-12-01', 'HOME_LOAN'), enq('h2', '2026-12-10', 'HOME_LOAN')],
      rules.rateShoppingWindowDays,
    );
    expect(events).toHaveLength(1);
    expect(groupedAway).toBe(1);
    expect(events[0]?.members.map((member) => member.id)).toEqual(['h1', 'h2']);
  });

  it('groups a chain of pulls 10 days apart as ONE event', () => {
    const { events } = groupRateShopping(
      [
        enq('h1', '2026-11-01', 'HOME_LOAN'),
        enq('h2', '2026-11-11', 'AUTO_LOAN'),
        enq('h3', '2026-11-21', 'HOME_LOAN'),
      ],
      20, // chain window: each pull is 10 days from the previous one
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.members).toHaveLength(3);
  });

  it('splits a chain when the gap from the cluster head exceeds the window', () => {
    const { events, groupedAway } = groupRateShopping(
      [
        enq('h1', '2026-11-01', 'HOME_LOAN'),
        enq('h2', '2026-11-11', 'AUTO_LOAN'),
        enq('h3', '2026-11-21', 'HOME_LOAN'),
      ],
      rules.rateShoppingWindowDays, // 14: h3 is 20 days from h1 → new event
    );
    expect(events).toHaveLength(2);
    expect(groupedAway).toBe(1);
  });

  it('splits pulls beyond the 14-day window into separate events', () => {
    const { events, groupedAway } = groupRateShopping(
      [enq('h1', '2026-10-01', 'HOME_LOAN'), enq('h2', '2026-10-20', 'HOME_LOAN')],
      rules.rateShoppingWindowDays,
    );
    expect(events).toHaveLength(2);
    expect(groupedAway).toBe(0);
  });

  it('treats the 14-day boundary as inclusive', () => {
    const { events } = groupRateShopping(
      [enq('h1', '2026-12-01', 'AUTO_LOAN'), enq('h2', '2026-12-15', 'AUTO_LOAN')],
      rules.rateShoppingWindowDays,
    );
    expect(events).toHaveLength(1);
  });

  it('never groups card or personal-loan pulls', () => {
    const { events, groupedAway } = groupRateShopping(
      [enq('c1', '2026-12-01'), enq('c2', '2026-12-02'), enq('p1', '2026-12-03', 'PERSONAL_LOAN')],
      rules.rateShoppingWindowDays,
    );
    expect(events).toHaveLength(0);
    expect(groupedAway).toBe(0);
  });
});

describe('enquiries (blueprint rev 3, §3)', () => {
  it('scores 1.0 with no enquiries', () => {
    const result = enquiries([], AS_OF, rules);
    expect(result.score).toBe(1.0);
    expect(result.groupedCountInWindow).toBe(0);
  });

  it('applies the step function: 0.9 at 1, 0.7 at 2', () => {
    expect(enquiries([enq('c1', '2026-12-01')], AS_OF, rules).score).toBe(0.9);
    expect(
      enquiries([enq('c1', '2026-12-01'), enq('c2', '2026-11-01')], AS_OF, rules).score,
    ).toBe(0.7);
  });

  it('scores 0.55 at 3 grouped enquiries and 0.40 at 4', () => {
    const three = [enq('c1', '2026-12-01'), enq('c2', '2026-11-01'), enq('c3', '2026-10-01')];
    expect(enquiries(three, AS_OF, rules).score).toBeCloseTo(0.55, 5);
    const four = [...three, enq('c4', '2026-09-01')];
    expect(enquiries(four, AS_OF, rules).score).toBeCloseTo(0.4, 5);
  });

  it('floors at 0 for extreme bursts', () => {
    const burst = Array.from({ length: 10 }, (_, i) =>
      enq(`c${i}`, `2026-12-0${(i % 9) + 1}`),
    );
    expect(enquiries(burst, AS_OF, rules).score).toBe(0);
  });

  it('treats 5 home-loan pulls in 10 days as one shopping event, not a burst', () => {
    const pulls = Array.from({ length: 5 }, (_, i) =>
      enq(`h${i}`, `2026-12-0${i + 1}`, 'HOME_LOAN'),
    );
    const result = enquiries(pulls, AS_OF, rules);
    expect(result.rawCountInWindow).toBe(5);
    expect(result.groupedCountInWindow).toBe(1);
    expect(result.score).toBe(0.9);
  });

  it('flags a burst of 3 card pulls across 5 months (trailing 6-month window)', () => {
    const pulls = [enq('c1', '2026-08-01'), enq('c2', '2026-10-01'), enq('c3', '2026-12-01')];
    const result = enquiries(pulls, AS_OF, rules);
    expect(result.groupedCountInWindow).toBe(3);
    expect(result.score).toBeCloseTo(0.55, 5);
  });

  it('ignores enquiries older than the 6-month window', () => {
    const result = enquiries([enq('old', '2026-01-01')], AS_OF, rules);
    expect(result.rawCountInWindow).toBe(0);
    expect(result.score).toBe(1.0);
  });

  it('is deterministic: same input twice, deep-equal output', () => {
    const pulls = [enq('c1', '2026-12-01'), enq('h1', '2026-12-05', 'HOME_LOAN')];
    expect(enquiries(pulls, AS_OF, rules)).toStrictEqual(enquiries(pulls, AS_OF, rules));
  });
});
