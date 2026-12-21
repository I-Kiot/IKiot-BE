import {
  reconcileSession,
  signedAmount,
  summarizeVariance,
} from './cash-reconciliation';
import { businessDate, businessDayRange } from './business-date';

// Sheet Excel "CashDrawer" (UTC001-UTC016) - phần tính toán thuần.
const at = (hhmm: string) => new Date(`2026-01-15T${hhmm}:00Z`);
const inc = (time: string, amount: number) => ({
  at: at(time),
  flowType: 'INCOME',
  amount,
});
const exp = (time: string, amount: number) => ({
  at: at(time),
  flowType: 'EXPENSE',
  amount,
});
const log = (type: string, time: string, staffId = 'NV-01', amount = 0) => ({
  type,
  staffId,
  amount,
  loggedAt: at(time),
});

describe('Excel sheet CashDrawer', () => {
  describe('money (qua summarizeVariance)', () => {
    const rounded = (value: number) =>
      summarizeVariance({
        openingAmount: value,
        finalAmount: null,
        cashIn: 0,
        cashOut: 0,
        topUp: 0,
      }).openingAmount;

    it('UTC001: a float artefact is rounded to 1235', () => {
      expect(rounded(1234.9999999999998)).toBe(1235);
    });
    it('UTC002: negative zero becomes a real zero', () => {
      expect(Object.is(rounded(-0), 0)).toBe(true);
    });
  });

  describe('signedAmount', () => {
    it('UTC003: income is positive', () => {
      expect(signedAmount(inc('03:00', 500000))).toBe(500000);
    });
    it('UTC004: expense is negative', () => {
      expect(signedAmount(exp('03:00', 200000))).toBe(-200000);
    });
  });

  describe('reconcileSession', () => {
    it('UTC005: a short drawer gives a negative variance', () => {
      const r = reconcileSession({
        openingAmount: 500000,
        finalAmount: 780000,
        shiftLogs: [],
        movements: [inc('03:00', 300000)],
      });
      expect(r.expectedClosing).toBe(800000);
      expect(r.variance).toBe(-20000);
    });

    it('UTC006: an unclosed session has no variance', () => {
      const r = reconcileSession({
        openingAmount: 500000,
        finalAmount: null,
        shiftLogs: [log('START', '01:00', 'NV-01', 500000)],
        movements: [],
      });
      expect(r.variance).toBeNull();
      expect(r.countedClosing).toBeNull();
      expect(r.segments[r.segments.length - 1].variance).toBeNull();
    });

    it('UTC007: a movement at the END instant belongs to the later segment', () => {
      const r = reconcileSession({
        openingAmount: 0,
        finalAmount: 100000,
        shiftLogs: [log('START', '01:00'), log('END', '08:00')],
        movements: [inc('08:00', 100000)],
      });
      expect(r.segments.map((s) => s.movementCount)).toEqual([0, 0, 1]);
    });

    it('UTC008: a START to END segment is a SHIFT held by that cashier', () => {
      const r = reconcileSession({
        openingAmount: 0,
        finalAmount: 50000,
        shiftLogs: [
          log('START', '01:00', 'NV-01'),
          log('END', '08:00', 'NV-01', 50000),
        ],
        movements: [inc('03:00', 50000)],
      });
      const shift = r.segments.find((s) => s.kind === 'SHIFT');
      expect(shift?.staffId).toBe('NV-01');
      expect(shift?.cashIn).toBe(50000);
    });

    it('UTC009: the time between END and the next START is an unattended GAP', () => {
      const r = reconcileSession({
        openingAmount: 0,
        finalAmount: 20000,
        shiftLogs: [log('END', '08:00'), log('START', '13:00')],
        movements: [inc('10:00', 20000)],
      });
      const gap = r.segments.find((s) => s.kind === 'GAP');
      expect(gap?.staffId).toBeNull();
      expect(gap?.cashIn).toBe(20000);
    });

    it('UTC010: the segment after the last END is CLOSING with its own variance', () => {
      const r = reconcileSession({
        openingAmount: 500000,
        finalAmount: 1190000,
        shiftLogs: [
          log('START', '01:00', 'NV-01', 500000),
          log('END', '21:00', 'NV-01', 1200000),
        ],
        movements: [inc('10:00', 700000)],
      });
      const closing = r.segments[r.segments.length - 1];
      expect(closing.kind).toBe('CLOSING');
      expect(closing.variance).toBe(-10000);
    });

    it('UTC011: income and expense net out before comparing with the count', () => {
      const r = reconcileSession({
        openingAmount: 500000,
        finalAmount: 1440000,
        shiftLogs: [],
        movements: [inc('02:00', 1200000), exp('04:00', 300000)],
      });
      expect(r.expectedClosing).toBe(1400000);
      expect(r.variance).toBe(40000);
    });
  });

  describe('summarizeVariance', () => {
    const base = {
      openingAmount: 1000000,
      cashIn: 500000,
      cashOut: 100000,
      topUp: 0,
    };
    it('UTC012: no final count means no variance', () => {
      expect(
        summarizeVariance({ ...base, finalAmount: null }).variance,
      ).toBeNull();
    });
    it('UTC013: a matching count gives zero variance', () => {
      expect(
        summarizeVariance({ ...base, finalAmount: 1400000 }).variance,
      ).toBe(0);
    });
  });

  describe('businessDate', () => {
    it('UTC014: 00:30 Vietnam time already belongs to the next day', () => {
      expect(
        businessDate(new Date('2026-01-14T17:30:00Z'), 'Asia/Ho_Chi_Minh')
          .toISOString()
          .slice(0, 10),
      ).toBe('2026-01-15');
    });
    it('UTC015: 23:59 Vietnam time still belongs to the same day', () => {
      expect(
        businessDate(new Date('2026-01-14T16:59:00Z'), 'Asia/Ho_Chi_Minh')
          .toISOString()
          .slice(0, 10),
      ).toBe('2026-01-14');
    });
  });

  describe('businessDayRange', () => {
    it('UTC016: a Vietnam day spans 17:00Z to 17:00Z', () => {
      const r = businessDayRange(
        new Date('2026-01-15T00:00:00Z'),
        'Asia/Ho_Chi_Minh',
      );
      expect(r.start.toISOString()).toBe('2026-01-14T17:00:00.000Z');
      expect(r.end.toISOString()).toBe('2026-01-15T17:00:00.000Z');
    });
  });
});
