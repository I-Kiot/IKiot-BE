import {
  averageOrderValue,
  changePct,
  countByKey,
  parseBoundary,
  previousPeriod,
  ratioPct,
  resolveRange,
} from './stats-math';
import { DEFAULT_RANGE_DAYS, MS_PER_DAY } from './stats.constants';

// Sheet Excel "Stats" - phần tính toán thuần (UTC001-UTC019).
describe('Excel sheet Stats - stats-math', () => {
  describe('parseBoundary', () => {
    it('UTC001: a date-only start is 00:00 Vietnam time', () => {
      expect(parseBoundary('2026-03-05', false)).toEqual(
        new Date('2026-03-04T17:00:00.000Z'),
      );
    });
    it('UTC002: a date-only end is 23:59:59.999 Vietnam time', () => {
      expect(parseBoundary('2026-03-05', true)).toEqual(
        new Date('2026-03-05T16:59:59.999Z'),
      );
    });
    it('UTC003: a full timestamp is kept as given', () => {
      expect(parseBoundary('2026-03-05T09:30:00Z', true)).toEqual(
        new Date('2026-03-05T09:30:00.000Z'),
      );
    });
  });

  describe('resolveRange', () => {
    it('UTC004: with no bounds the range ends now and spans the default days', () => {
      const before = Date.now();
      const { fromDate, toDate } = resolveRange();
      expect(toDate.getTime()).toBeGreaterThanOrEqual(before);
      expect(toDate.getTime() - fromDate.getTime()).toBe(
        DEFAULT_RANGE_DAYS * MS_PER_DAY,
      );
    });
    it('UTC005: only "to" given ends at the end of that Vietnam day', () => {
      const { toDate, fromDate } = resolveRange(undefined, '2026-03-05');
      expect(toDate).toEqual(new Date('2026-03-05T16:59:59.999Z'));
      expect(toDate.getTime() - fromDate.getTime()).toBe(
        DEFAULT_RANGE_DAYS * MS_PER_DAY,
      );
    });
    it('UTC006: the default start is anchored to "to", not to now', () => {
      const { fromDate } = resolveRange(undefined, '2026-03-05');
      expect(fromDate).toEqual(
        new Date(
          new Date('2026-03-05T16:59:59.999Z').getTime() -
            DEFAULT_RANGE_DAYS * MS_PER_DAY,
        ),
      );
    });
  });

  describe('previousPeriod', () => {
    it('UTC007: a month maps to the equal span right before it', () => {
      expect(
        previousPeriod({
          fromDate: new Date('2026-03-01T17:00:00.000Z'),
          toDate: new Date('2026-03-31T16:59:59.999Z'),
        }),
      ).toEqual({
        fromDate: new Date('2026-01-30T17:00:00.000Z'),
        toDate: new Date('2026-03-01T16:59:59.999Z'),
      });
    });
    it('UTC008: a week maps to the previous week', () => {
      expect(
        previousPeriod({
          fromDate: new Date('2026-03-01T17:00:00.000Z'),
          toDate: new Date('2026-03-08T16:59:59.999Z'),
        }),
      ).toEqual({
        fromDate: new Date('2026-02-22T17:00:00.000Z'),
        toDate: new Date('2026-03-01T16:59:59.999Z'),
      });
    });
  });

  describe('changePct', () => {
    it('UTC009: growth is rounded to one decimal', () => {
      expect(changePct(1234567, 1000000)).toBe(23.5);
    });
    it('UTC010: a drop is negative', () => {
      expect(changePct(50, 200)).toBe(-75);
    });
    it('UTC011: a zero previous period gives null', () => {
      expect(changePct(5000000, 0)).toBeNull();
    });
    it('UTC012: zero over zero gives null', () => {
      expect(changePct(0, 0)).toBeNull();
    });
    it('UTC013: no change gives 0', () => {
      expect(changePct(400, 400)).toBe(0);
    });
  });

  describe('averageOrderValue', () => {
    it('UTC014: the average is rounded to a whole dong', () => {
      expect(averageOrderValue(1000000, 3)).toBe(333333);
    });
    it('UTC015: no orders gives 0', () => {
      expect(averageOrderValue(0, 0)).toBe(0);
    });
  });

  describe('ratioPct', () => {
    it('UTC016: a ratio is rounded to one decimal', () => {
      expect(ratioPct(7, 9)).toBe(77.8);
    });
    it('UTC017: an empty sample gives null', () => {
      expect(ratioPct(0, 0)).toBeNull();
    });
  });

  describe('countByKey', () => {
    it('UTC018: rows become a key to count map', () => {
      expect(
        countByKey([
          { key: 'OPEN', count: 3 },
          { key: 'CLOSED', count: 5 },
        ]),
      ).toEqual({ OPEN: 3, CLOSED: 5 });
    });
    it('UTC019: rows with a null key are dropped', () => {
      expect(countByKey([{ key: null, count: 4 }])).toEqual({});
    });
  });
});
