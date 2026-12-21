import { paidTermFor } from './subscription-term';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const plan = { id: 'plan-basic', billingCycle: 'MONTHLY' };
const paidAt = day('2026-12-21');

describe('paidTermFor', () => {
  it('gia hạn đúng gói còn 10 ngày thì cộng nối vào ngày hết hạn cũ', () => {
    const term = paidTermFor(
      {
        planId: plan.id,
        status: 'ACTIVE',
        startDate: day('2026-12-01'),
        endDate: day('2026-12-31'),
      },
      plan,
      paidAt,
    );
    expect(term).toEqual({
      startDate: day('2026-12-01'),
      periodStart: day('2026-12-31'),
      endDate: day('2027-01-30'),
      extended: true,
    });
  });

  it('gói đã hết hạn thì tính từ hôm trả tiền', () => {
    const term = paidTermFor(
      {
        planId: plan.id,
        status: 'PAST_DUE',
        startDate: day('2026-11-01'),
        endDate: day('2026-12-01'),
      },
      plan,
      paidAt,
    );
    expect(term.extended).toBe(false);
    expect(term.startDate).toEqual(paidAt);
    expect(term.endDate).toEqual(day('2027-01-20'));
  });

  it('status còn ghi ACTIVE nhưng endDate đã qua thì không cộng nối', () => {
    const term = paidTermFor(
      {
        planId: plan.id,
        status: 'ACTIVE',
        startDate: day('2026-11-01'),
        endDate: day('2026-12-20'),
      },
      plan,
      paidAt,
    );
    expect(term.extended).toBe(false);
    expect(term.endDate).toEqual(day('2027-01-20'));
  });

  it('đổi sang gói khác thì bắt đầu từ hôm trả tiền dù gói cũ còn hạn', () => {
    const term = paidTermFor(
      {
        planId: 'plan-trial',
        status: 'TRIAL',
        startDate: day('2026-12-15'),
        endDate: day('2026-12-29'),
      },
      plan,
      paidAt,
    );
    expect(term.extended).toBe(false);
    expect(term.startDate).toEqual(paidAt);
  });

  it('gói năm cộng 365 ngày', () => {
    const term = paidTermFor(
      {
        planId: 'plan-year',
        status: 'ACTIVE',
        startDate: day('2026-01-01'),
        endDate: day('2027-01-01'),
      },
      { id: 'plan-year', billingCycle: 'YEARLY' },
      paidAt,
    );
    expect(term.endDate).toEqual(day('2028-01-01'));
  });
});
