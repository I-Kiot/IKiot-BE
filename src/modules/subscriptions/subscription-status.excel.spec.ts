import { nextSubscriptionStatus } from './subscription-status';

// Sheet Excel "Subscriptions" - nextSubscriptionStatus (UTC001-UTC010).
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const term = (
  status: string,
  over: { endDate?: string; trialEndDate?: string | null } = {},
) => ({
  status,
  endDate: d(over.endDate ?? '2030-01-01'),
  trialEndDate:
    over.trialEndDate === undefined || over.trialEndDate === null
      ? null
      : d(over.trialEndDate),
});

describe('Excel sheet Subscriptions - nextSubscriptionStatus', () => {
  const cases: [string, ReturnType<typeof term>, string, string][] = [
    [
      'UTC001',
      term('TRIAL', { trialEndDate: '2026-02-01' }),
      '2026-01-15',
      'TRIAL',
    ],
    [
      'UTC002',
      term('TRIAL', { trialEndDate: '2026-02-01' }),
      '2026-02-01',
      'TRIAL',
    ],
    [
      'UTC003',
      term('TRIAL', { trialEndDate: '2026-02-01' }),
      '2026-02-02',
      'EXPIRED',
    ],
    ['UTC004', term('TRIAL', { trialEndDate: null }), '2027-01-01', 'TRIAL'],
    [
      'UTC005',
      term('EXPIRED', { endDate: '2025-01-01' }),
      '2026-10-25',
      'EXPIRED',
    ],
    [
      'UTC006',
      term('CANCELLED', { endDate: '2025-01-01' }),
      '2026-10-25',
      'CANCELLED',
    ],
    [
      'UTC007',
      term('ACTIVE', { endDate: '2026-01-01' }),
      '2026-01-05',
      'EXPIRED',
    ],
    [
      'UTC008',
      term('ACTIVE', { endDate: '2026-01-01' }),
      '2026-01-04',
      'PAST_DUE',
    ],
    [
      'UTC009',
      term('ACTIVE', { endDate: '2026-01-10' }),
      '2026-01-10',
      'ACTIVE',
    ],
    [
      'UTC010',
      term('PAST_DUE', { endDate: '2026-01-01' }),
      '2026-01-02',
      'PAST_DUE',
    ],
  ];

  it.each(cases)('%s: gives the expected status', (_id, sub, now, expected) => {
    expect(nextSubscriptionStatus(sub, d(now))).toBe(expected);
  });
});
