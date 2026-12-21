import { BadRequestException } from '@nestjs/common';
import {
  allocatePerItemDiscount,
  evaluateEligibility,
  isWithinDateRange,
  rawDiscount,
  resolveSelectedPromotions,
  ruleMatchesItem,
} from './pricing-engine';
import type { CartContext, CartItem, PricingPromotion } from './pricing-engine';

// Sheet Excel "Promotions" - UTC001-UTC045.
const NOW = new Date('2026-01-15T09:00:00Z');

const promo = (over: Partial<PricingPromotion> = {}): PricingPromotion => ({
  id: 'PROMO-01',
  promoName: 'Giam 10%',
  description: null,
  status: 'ACTIVE',
  startDate: new Date('2026-01-01T00:00:00Z'),
  endDate: new Date('2026-01-31T23:59:59Z'),
  discountType: 'PERCENT',
  discountValue: 10,
  maxDiscountAmount: null,
  minOrderValue: 0,
  stackable: false,
  usageLimit: null,
  usageLimitPerCustomer: null,
  usedCount: 0,
  branchIds: [],
  applicableRuleType: 'all',
  ruleCategoryIds: [],
  ruleProductItemIds: [],
  ...over,
});

const item = (over: Partial<CartItem> = {}): CartItem => ({
  lineId: 1,
  productItemId: 'PI-001',
  categoryId: 'CAT-001',
  quantity: 1,
  unitPrice: 300000,
  lineTotal: 300000,
  ...over,
});

const cart = (over: Partial<CartContext> = {}): CartContext => ({
  branchId: 'BR-01',
  customerId: 'CUS-001',
  subtotal: 300000,
  items: [item()],
  ...over,
});

const verdict = (
  p: PricingPromotion,
  c: CartContext,
  now = NOW,
  usage: Record<string, number> = {},
) => evaluateEligibility(p, c, now, usage);

describe('Excel sheet Promotions - ruleMatchesItem', () => {
  it('UTC001: rule type all matches every item', () => {
    expect(
      ruleMatchesItem(
        promo({ applicableRuleType: 'all' }),
        item({ productItemId: 'PI-001', categoryId: 'CAT-001' }),
      ),
    ).toBe(true);
  });
  it('UTC002: a category rule does not match an item without a category', () => {
    expect(
      ruleMatchesItem(
        promo({ applicableRuleType: 'category', ruleCategoryIds: ['CAT-002'] }),
        item({ productItemId: 'PI-002', categoryId: null }),
      ),
    ).toBe(false);
  });
  it('UTC003: a category rule matches an item of that category', () => {
    expect(
      ruleMatchesItem(
        promo({ applicableRuleType: 'category', ruleCategoryIds: ['CAT-002'] }),
        item({ productItemId: 'PI-003', categoryId: 'CAT-002' }),
      ),
    ).toBe(true);
  });
  it('UTC004: a category rule does not match another category', () => {
    expect(
      ruleMatchesItem(
        promo({ applicableRuleType: 'category', ruleCategoryIds: ['CAT-002'] }),
        item({ productItemId: 'PI-004', categoryId: 'CAT-009' }),
      ),
    ).toBe(false);
  });
  it('UTC005: a product rule matches the listed product', () => {
    expect(
      ruleMatchesItem(
        promo({
          applicableRuleType: 'product',
          ruleProductItemIds: ['PI-005'],
        }),
        item({ productItemId: 'PI-005' }),
      ),
    ).toBe(true);
  });
  it('UTC006: a product rule does not match another product', () => {
    expect(
      ruleMatchesItem(
        promo({
          applicableRuleType: 'product',
          ruleProductItemIds: ['PI-005'],
        }),
        item({ productItemId: 'PI-999' }),
      ),
    ).toBe(false);
  });
  it('UTC007: an unknown rule type matches nothing', () => {
    expect(
      ruleMatchesItem(promo({ applicableRuleType: 'UNKNOWN_TYPE' }), item()),
    ).toBe(false);
  });
});

describe('Excel sheet Promotions - isWithinDateRange', () => {
  const p = promo();
  it('UTC008: one second before the start is outside', () => {
    expect(isWithinDateRange(p, new Date('2025-12-31T23:59:58Z'))).toBe(false);
  });
  it('UTC009: the start instant is inside', () => {
    expect(isWithinDateRange(p, new Date('2026-01-01T00:00:00Z'))).toBe(true);
  });
  it('UTC010: the end instant is inside', () => {
    expect(isWithinDateRange(p, new Date('2026-01-31T23:59:59Z'))).toBe(true);
  });
  it('UTC011: after the end is outside', () => {
    expect(isWithinDateRange(p, new Date('2026-02-01T00:00:00Z'))).toBe(false);
  });
});

describe('Excel sheet Promotions - rawDiscount', () => {
  const lines = (total: number): CartItem[] => [item({ lineTotal: total })];
  it('UTC012: 10 percent of 500000 is 50000', () => {
    expect(
      rawDiscount(
        promo({ discountType: 'PERCENT', discountValue: 10 }),
        lines(500000),
      ),
    ).toBe(50000);
  });
  it('UTC013: a percent discount is capped by maxDiscountAmount', () => {
    expect(
      rawDiscount(
        promo({
          discountType: 'PERCENT',
          discountValue: 50,
          maxDiscountAmount: 100000,
        }),
        lines(500000),
      ),
    ).toBe(100000);
  });
  it('UTC014: a percent discount equal to the cap returns the cap', () => {
    expect(
      rawDiscount(
        promo({
          discountType: 'PERCENT',
          discountValue: 20,
          maxDiscountAmount: 100000,
        }),
        lines(500000),
      ),
    ).toBe(100000);
  });
  it('UTC015: a fixed amount below the matched total is applied as is', () => {
    expect(
      rawDiscount(
        promo({ discountType: 'FIXED_AMOUNT', discountValue: 30000 }),
        lines(100000),
      ),
    ).toBe(30000);
  });
  it('UTC016: a fixed amount above the matched total is clamped to it', () => {
    expect(
      rawDiscount(
        promo({ discountType: 'FIXED_AMOUNT', discountValue: 100000 }),
        lines(40000),
      ),
    ).toBe(40000);
  });
  it('UTC017: a fixed amount equal to the matched total is applied', () => {
    expect(
      rawDiscount(
        promo({ discountType: 'FIXED_AMOUNT', discountValue: 50000 }),
        lines(50000),
      ),
    ).toBe(50000);
  });
});

describe('Excel sheet Promotions - evaluateEligibility', () => {
  it('UTC018: an inactive promotion is refused', () => {
    expect(verdict(promo({ status: 'INACTIVE' }), cart())).toEqual({
      eligible: false,
      reason: 'Khuyến mãi không hoạt động',
    });
  });
  it('UTC019: a promotion outside its dates is refused', () => {
    expect(
      verdict(
        promo({
          startDate: new Date('2026-01-01'),
          endDate: new Date('2026-01-10'),
        }),
        cart(),
        new Date('2026-01-11T00:00:00Z'),
      ),
    ).toEqual({
      eligible: false,
      reason: 'Khuyến mãi chưa bắt đầu hoặc đã kết thúc',
    });
  });
  it('UTC020: a promotion of another branch is refused', () => {
    expect(
      verdict(promo({ branchIds: ['BR-01'] }), cart({ branchId: 'BR-02' })),
    ).toEqual({ eligible: false, reason: 'Không áp dụng cho chi nhánh này' });
  });
  it('UTC021: a branch-restricted promotion needs a branch on the cart', () => {
    expect(
      verdict(promo({ branchIds: ['BR-01'] }), cart({ branchId: null })),
    ).toEqual({ eligible: false, reason: 'Không áp dụng cho chi nhánh này' });
  });
  it('UTC022: an empty branch list applies to the whole chain', () => {
    const res = verdict(promo({ branchIds: [] }), cart({ branchId: 'BR-05' }));
    expect(res.reason).not.toBe('Không áp dụng cho chi nhánh này');
    expect(res.eligible).toBe(true);
  });
  it('UTC023: a subtotal below minOrderValue is refused', () => {
    const res = verdict(
      promo({ minOrderValue: 200000 }),
      cart({ subtotal: 199999 }),
    );
    expect(res.eligible).toBe(false);
    expect(res.reason).toMatch(/^Đơn hàng chưa đạt giá trị tối thiểu 200.000đ$/);
  });
  it('UTC024: a subtotal equal to minOrderValue passes', () => {
    expect(
      verdict(promo({ minOrderValue: 200000 }), cart({ subtotal: 200000 }))
        .eligible,
    ).toBe(true);
  });
  it('UTC025: a promotion whose usage limit is reached is refused', () => {
    expect(verdict(promo({ usageLimit: 100, usedCount: 100 }), cart())).toEqual(
      { eligible: false, reason: 'Khuyến mãi đã hết lượt sử dụng' },
    );
  });
  it('UTC026: one use left still passes the usage limit', () => {
    expect(
      verdict(promo({ usageLimit: 100, usedCount: 99 }), cart()).eligible,
    ).toBe(true);
  });
  it('UTC027: a per-customer limit needs a customer on the cart', () => {
    const res = verdict(
      promo({ usageLimitPerCustomer: 1 }),
      cart({ customerId: null }),
    );
    expect(res.eligible).toBe(false);
    expect(res.reason).toContain('Khách vãng lai');
  });
  it('UTC028: a customer who used up the promotion is refused', () => {
    expect(
      verdict(
        promo({ id: 'PROMO-01', usageLimitPerCustomer: 1 }),
        cart({ customerId: 'CUS-001' }),
        NOW,
        { 'PROMO-01': 1 },
      ),
    ).toEqual({
      eligible: false,
      reason: 'Khách hàng đã hết lượt sử dụng khuyến mãi này',
    });
  });
  it('UTC029: a customer with no use yet passes the per-customer limit', () => {
    expect(
      verdict(
        promo({ id: 'PROMO-01', usageLimitPerCustomer: 1 }),
        cart({ customerId: 'CUS-002' }),
        NOW,
        {},
      ).eligible,
    ).toBe(true);
  });
  it('UTC030: a promotion for other products does not apply to the cart', () => {
    expect(
      verdict(
        promo({
          applicableRuleType: 'product',
          ruleProductItemIds: ['PI-999'],
        }),
        cart({ items: [item({ productItemId: 'PI-001' })] }),
      ),
    ).toEqual({
      eligible: false,
      reason: 'Không áp dụng cho sản phẩm trong giỏ hàng',
    });
  });
  it('UTC031: a promotion meeting every rule is eligible', () => {
    expect(
      verdict(
        promo({
          branchIds: [],
          minOrderValue: 0,
          usageLimit: null,
          applicableRuleType: 'all',
        }),
        cart(),
      ),
    ).toEqual({ eligible: true, reason: null });
  });
});

describe('Excel sheet Promotions - allocatePerItemDiscount', () => {
  const line = (lineId: number, lineTotal: number) =>
    item({ lineId, lineTotal });
  it('UTC032: the discount is shared in proportion to line totals', () => {
    const result = allocatePerItemDiscount([
      { matchedItems: [line(1, 300000), line(2, 200000)], discount: 100000 },
    ]);
    expect(result).toEqual(
      new Map([
        [1, 60000],
        [2, 40000],
      ]),
    );
  });
  it('UTC033: stacked discounts on one line are clamped to the line total', () => {
    const result = allocatePerItemDiscount([
      { matchedItems: [line(1, 50000)], discount: 40000 },
      { matchedItems: [line(1, 50000)], discount: 30000 },
    ]);
    expect(result).toEqual(new Map([[1, 50000]]));
  });
  it('UTC034: no matched items gives an empty map', () => {
    expect(
      allocatePerItemDiscount([{ matchedItems: [], discount: 50000 }]),
    ).toEqual(new Map());
  });
  it('UTC035: a zero discount is skipped', () => {
    expect(
      allocatePerItemDiscount([
        { matchedItems: [line(1, 100000)], discount: 0 },
      ]),
    ).toEqual(new Map());
  });
  it('UTC036: two lines of the same product are allocated separately', () => {
    const result = allocatePerItemDiscount([
      {
        matchedItems: [
          line(1, 60000),
          item({ lineId: 2, productItemId: 'PI-001', lineTotal: 40000 }),
        ],
        discount: 20000,
      },
    ]);
    expect(result).toEqual(
      new Map([
        [1, 12000],
        [2, 8000],
      ]),
    );
  });
});

describe('Excel sheet Promotions - resolveSelectedPromotions', () => {
  const resolve = (
    promotions: PricingPromotion[],
    ids: string[],
    c: CartContext = cart(),
    now = NOW,
  ) => resolveSelectedPromotions(promotions, ids, c, now);
  const stackable = (id: string, over: Partial<PricingPromotion> = {}) =>
    promo({ id, promoName: id, stackable: true, ...over });

  const body = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      return (error as BadRequestException).getResponse() as {
        code: string;
        message: string;
      };
    }
    throw new Error('expected a BadRequestException');
  };

  it('UTC037: nothing selected leaves the total untouched', () => {
    const res = resolve([], []);
    expect(res.appliedPromotions).toEqual([]);
    expect(res.totalDiscount).toBe(0);
    expect(res.grandTotal).toBe(300000);
  });
  it('UTC038: a duplicated id is applied once', () => {
    const res = resolve([stackable('PROMO-01')], ['PROMO-01', 'PROMO-01']);
    expect(res.appliedPromotions).toHaveLength(1);
    expect(res.appliedPromotions[0].promotionId).toBe('PROMO-01');
  });
  it('UTC039: more than two promotions cannot be combined', () => {
    const response = body(() =>
      resolve(
        [stackable('PROMO-01'), stackable('PROMO-02'), stackable('PROMO-03')],
        ['PROMO-01', 'PROMO-02', 'PROMO-03'],
      ),
    );
    expect(response.message).toBe('At most 2 promotions can be combined');
  });
  it('UTC040: two stackable promotions are both applied', () => {
    const res = resolve(
      [stackable('PROMO-01'), stackable('PROMO-02')],
      ['PROMO-01', 'PROMO-02'],
    );
    expect(res.appliedPromotions.map((a) => a.promotionId)).toEqual([
      'PROMO-01',
      'PROMO-02',
    ]);
    expect(res.totalDiscount).toBe(60000);
  });
  it('UTC041: an id that is not in the list is refused', () => {
    const response = body(() => resolve([], ['PROMO-NOTEXIST']));
    expect(response.message).toBe(
      'One of the selected promotions no longer exists or does not apply to this order',
    );
  });
  it('UTC042: a promotion past its end date is refused with the reason', () => {
    const response = body(() =>
      resolve(
        [
          promo({
            id: 'PROMO-01',
            promoName: 'Giam 10%',
            endDate: new Date('2026-01-10'),
          }),
        ],
        ['PROMO-01'],
        cart(),
        new Date('2026-01-20T00:00:00Z'),
      ),
    );
    expect(response.message).toBe(
      'Promotion "Giam 10%" is not eligible: Khuyến mãi chưa bắt đầu hoặc đã kết thúc',
    );
  });
  it('UTC043: a non-stackable promotion cannot be combined', () => {
    const response = body(() =>
      resolve(
        [stackable('PROMO-01'), promo({ id: 'PROMO-02', stackable: false })],
        ['PROMO-01', 'PROMO-02'],
      ),
    );
    expect(response.message).toBe('Only stackable promotions can be added on top');
  });
  it('UTC044: a single non-stackable promotion is applied normally', () => {
    const res = resolve(
      [promo({ id: 'PROMO-01', stackable: false })],
      ['PROMO-01'],
    );
    expect(res.appliedPromotions).toHaveLength(1);
    expect(res.totalDiscount).toBe(30000);
    expect(res.grandTotal).toBe(270000);
  });
  it('UTC045: the total discount never exceeds the order subtotal', () => {
    const res = resolve(
      [
        stackable('PROMO-01', {
          discountType: 'FIXED_AMOUNT',
          discountValue: 400000,
        }),
        stackable('PROMO-02', {
          discountType: 'FIXED_AMOUNT',
          discountValue: 200000,
        }),
      ],
      ['PROMO-01', 'PROMO-02'],
      cart({
        subtotal: 500000,
        items: [item({ lineTotal: 500000, unitPrice: 500000 })],
      }),
    );
    expect(res.totalDiscount).toBe(500000);
    expect(res.grandTotal).toBe(0);
  });
});
