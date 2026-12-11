import {
  ReportSheet,
  formatDateVi,
  newWorkbook,
  toBuffer,
  type CellValue,
} from './report-sheet';
import type { InventoryMovementResult } from '../inventory-movement.service';
import { MovementPool } from '../inventory-movement';

/** Tên cột nhập / xuất trên file, khớp nhãn trang Nhập - Xuất - Tồn. */
export const MOVEMENT_COLUMN_LABELS: Record<string, string> = {
  supplier: 'Nhập NCC',
  workshop: 'Nhập xưởng',
  transferIn: 'Chuyển đến',
  customerReturn: 'Khách trả / huỷ xuất',
  adjustSurplus: 'Kiểm kê thừa / tồn đầu',
  defect: 'Hàng lỗi xưởng',
  returnDamaged: 'Khách trả hỏng',
  markedDamaged: 'Chuyển từ hàng tốt',
  other: 'Khác',
  sale: 'Bán',
  transferOut: 'Chuyển đi',
  adjustShortage: 'Kiểm kê thiếu',
  toDamaged: 'Chuyển sang hàng hỏng',
  repaired: 'Sửa xong',
  writeOff: 'Huỷ / thanh lý',
};

const label = (key: string) => MOVEMENT_COLUMN_LABELS[key] ?? key;

/** Dựng file "Nhập xuất tồn" với tiêu đề hai tầng; không có kỳ thì chỉ cột tồn cuối. */
export async function inventoryMovementWorkbook(
  report: InventoryMovementResult,
  placeName: string,
): Promise<Buffer> {
  const { period } = report;
  const atDate = period.mode === 'AT_DATE';
  const byLocation = period.groupBy === 'ITEM_LOCATION';
  const damaged = period.pool === MovementPool.DAMAGED;
  const lead = byLocation ? 4 : 3;

  const inCols = Object.keys(report.totals.inbound?.columns ?? {});
  const outCols = Object.keys(report.totals.outbound?.columns ?? {});

  // Tầng 1: tên nhóm; tầng 2: tên cột con.
  const groups: { name: string; span: number }[] = [
    { name: 'Hàng hoá', span: lead },
  ];
  const sub: string[] = byLocation
    ? ['Mã hàng', 'Tên hàng', 'SKU', 'Nơi lưu']
    : ['Mã hàng', 'Tên hàng', 'SKU'];
  if (!atDate) {
    groups.push({ name: 'Tồn đầu kỳ', span: 2 });
    sub.push('SL', 'Giá trị');
    groups.push({ name: 'Nhập trong kỳ', span: inCols.length + 2 });
    sub.push(...inCols.map(label), 'Tổng nhập (SL)', 'Giá trị nhập');
    groups.push({ name: 'Xuất trong kỳ', span: outCols.length + 2 });
    sub.push(...outCols.map(label), 'Tổng xuất (SL)', 'Giá trị xuất');
  }
  groups.push({ name: atDate ? 'Tồn tại ngày' : 'Tồn cuối kỳ', span: 2 });
  sub.push('SL', 'Giá trị');

  const numericFrom = lead;
  const numeric = sub.map((_, i) => i).filter((i) => i >= numericFrom);
  const workbook = newWorkbook();
  const sheet = new ReportSheet(
    workbook.addWorksheet('Nhập xuất tồn'),
    sub.map((_, i) => (i === 1 ? 36 : i < lead ? 18 : 14)),
  );
  const poolText = damaged ? 'Hàng hỏng' : 'Hàng bán được';
  const periodText = atDate
    ? `Tồn tại ngày ${formatDateVi(period.toDate)}`
    : `Từ ngày ${formatDateVi(period.fromDate!)} đến ngày ${formatDateVi(period.toDate)}`;
  sheet.title(atDate ? 'Tồn kho tại ngày' : 'Nhập - Xuất - Tồn', [
    `${periodText} - ${placeName} - ${poolText}`,
  ]);

  // Tầng 1 rồi tầng 2; gộp ô tầng 1 theo nhóm.
  const tierOne: string[] = [];
  for (const g of groups) {
    tierOne.push(g.name);
    for (let i = 1; i < g.span; i++) tierOne.push('');
  }
  const topRow = sheet.row;
  sheet.tableHeader(tierOne, numeric);
  sheet.tableHeader(sub, numeric);
  let col = 1;
  for (const g of groups) {
    if (g.span > 1)
      sheet.sheet.mergeCells(topRow, col, topRow, col + g.span - 1);
    sheet.sheet.getCell(topRow, col).alignment = {
      horizontal: 'center',
      vertical: 'middle',
    };
    col += g.span;
  }
  // Cố định cả hai tầng đầu bảng khi cuộn.
  sheet.sheet.views = [{ state: 'frozen', ySplit: sheet.row - 1 }];
  sheet.sheet.pageSetup.printTitlesRow = `${topRow}:${sheet.row - 1}`;

  const figuresRow = (f: InventoryMovementResult['totals']): CellValue[] => {
    const cells: CellValue[] = [];
    if (!atDate) {
      cells.push(f.opening?.quantity ?? 0, f.opening?.value ?? 0);
      for (const c of inCols) cells.push(f.inbound?.columns[c]?.quantity ?? 0);
      cells.push(f.inbound?.quantity ?? 0, f.inbound?.value ?? 0);
      for (const c of outCols)
        cells.push(f.outbound?.columns[c]?.quantity ?? 0);
      cells.push(f.outbound?.quantity ?? 0, f.outbound?.value ?? 0);
    }
    cells.push(f.closing.quantity, f.closing.value);
    return cells;
  };

  for (const row of report.data) {
    sheet.dataRow([
      row.productCode,
      row.productName,
      row.sku ?? '-',
      ...(byLocation ? [row.locationName ?? '-'] : []),
      ...figuresRow(row),
    ]);
  }
  if (report.data.length === 0) sheet.emptyRow('Không có số liệu');
  sheet.dataRow(
    [
      'Tổng cộng',
      ...Array<CellValue>(lead - 1).fill(null),
      ...figuresRow(report.totals),
    ],
    { strong: true },
  );
  sheet.blank();
  if (report.inTransit && report.inTransit.quantity > 0) {
    sheet.note(
      `Đang chuyển (đã xuất, chưa nhận): ${report.inTransit.quantity} sản phẩm, giá trị ${report.inTransit.value.toLocaleString('vi-VN')}. Không nằm trong cột tồn.`,
    );
  }
  if (report.ledgerIncomplete) {
    sheet.note(
      'Sổ kho theo lô chỉ đủ từ ngày bắt đầu ghi sổ; số liệu trước đó có thể thiếu.',
    );
  }
  return toBuffer(workbook);
}
