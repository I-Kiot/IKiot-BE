import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';
import {
  allocateInvoiceSerials,
  currentLineSerials,
  type LineUnitEvent,
} from './line-serials';

const ev = (
  unitId: string,
  type: string,
  orderItemId = 'L1',
): LineUnitEvent => ({
  unitId,
  orderItemId,
  type,
  serialCode: `TV-${unitId}`,
  serialSource: 'MANUFACTURER',
});
const codes = (list: { serialCode: string }[]) => list.map((s) => s.serialCode);

describe('currentLineSerials', () => {
  it('lấy trạng thái theo sự kiện cuối của từng chiếc trên dòng', () => {
    const map = currentLineSerials([
      ev('1', UnitEventType.PACK),
      ev('2', UnitEventType.PACK),
      ev('1', UnitEventType.SHIP),
      ev('2', UnitEventType.SHIP),
      ev('2', UnitEventType.RETURN),
    ]);
    expect(map.get('L1')).toEqual([
      {
        serialCode: 'TV-1',
        serialSource: 'MANUFACTURER',
        status: UnitStatus.SOLD,
      },
      {
        serialCode: 'TV-2',
        serialSource: 'MANUFACTURER',
        status: UnitStatus.RETURNED,
      },
    ]);
  });

  it('bỏ chiếc đã huỷ đóng gói', () => {
    const map = currentLineSerials([
      ev('1', UnitEventType.PACK),
      ev('1', UnitEventType.UNPACK),
      ev('2', UnitEventType.PACK),
    ]);
    expect(codes(map.get('L1')!)).toEqual(['TV-2']);
  });

  it('tách theo dòng đơn', () => {
    const map = currentLineSerials([
      ev('1', UnitEventType.SHIP, 'L1'),
      ev('2', UnitEventType.SHIP, 'L2'),
    ]);
    expect(codes(map.get('L1')!)).toEqual(['TV-1']);
    expect(codes(map.get('L2')!)).toEqual(['TV-2']);
  });
});

describe('allocateInvoiceSerials', () => {
  it('hoá đơn bán giữ chiếc đã trả sau khi phát hành; điều chỉnh nhận chiếc trả', () => {
    const events = [
      ev('1', UnitEventType.SHIP),
      ev('2', UnitEventType.SHIP),
      ev('2', UnitEventType.RETURN),
    ];
    const result = allocateInvoiceSerials(events, 2, [1]);
    expect(codes(result.sale)).toEqual(['TV-1', 'TV-2']);
    expect(codes(result.adjustments[0])).toEqual(['TV-2']);
  });

  it('chiếc trả trước khi phát hành không vào hoá đơn bán', () => {
    const events = [
      ev('1', UnitEventType.SHIP),
      ev('2', UnitEventType.SHIP),
      ev('2', UnitEventType.RETURN),
    ];
    const result = allocateInvoiceSerials(events, 1, []);
    expect(codes(result.sale)).toEqual(['TV-1']);
  });

  it('trả trước và sau phát hành: điều chỉnh chỉ lấy phần trả sau', () => {
    const events = [
      ev('1', UnitEventType.SHIP),
      ev('2', UnitEventType.SHIP),
      ev('3', UnitEventType.SHIP),
      ev('3', UnitEventType.RETURN),
      ev('1', UnitEventType.RETURN),
    ];
    const result = allocateInvoiceSerials(events, 2, [1]);
    expect(codes(result.sale)).toEqual(['TV-1', 'TV-2']);
    expect(codes(result.adjustments[0])).toEqual(['TV-1']);
  });

  it('nhiều điều chỉnh lấy lần lượt theo thứ tự trả', () => {
    const events = [
      ev('1', UnitEventType.SHIP),
      ev('2', UnitEventType.SHIP),
      ev('1', UnitEventType.RETURN),
      ev('2', UnitEventType.SALE_REVERSAL),
    ];
    const result = allocateInvoiceSerials(events, 2, [1, 1]);
    expect(codes(result.adjustments[0])).toEqual(['TV-1']);
    expect(codes(result.adjustments[1])).toEqual(['TV-2']);
  });
});
