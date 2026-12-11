import {
  ReportSheet,
  formatDateVi,
  newWorkbook,
  toBuffer,
  type CellValue,
} from './report-sheet';
import type { DebtKind } from '../debt-summary';
import type { DebtDetailRow, DebtSummaryResult } from '../debt-report.service';

const ENTRY_LABELS: Record<string, string> = {
  CHARGE: 'Phát sinh nợ',
  PAYMENT: 'Thanh toán',
  RETURN: 'Trả hàng',
  OPENING: 'Số dư đầu',
  ADJUST: 'Điều chỉnh',
};

/** Dựng file công nợ: sheet "Tổng hợp công nợ" và sheet "Chi tiết". */
export async function debtWorkbook(
  kind: DebtKind,
  summary: DebtSummaryResult,
  detail: DebtDetailRow[],
): Promise<Buffer> {
  const customer = kind === 'CUSTOMER';
  const { period } = summary;
  const periodText = `Từ ngày ${formatDateVi(period.fromDate)} đến ngày ${formatDateVi(period.toDate)}`;
  const workbook = newWorkbook();

  const head = customer
    ? ['Mã khách', 'Tên khách', 'Điện thoại']
    : ['Tên NCC', 'Điện thoại'];
  const lead = head.length;
  const numeric = [lead, lead + 1, lead + 2, lead + 3];
  const sheet = new ReportSheet(workbook.addWorksheet('Tổng hợp công nợ'), [
    ...head.map((_, i) => (i === (customer ? 1 : 0) ? 34 : 16)),
    16,
    16,
    16,
    16,
  ]);
  sheet.title(customer ? 'Công nợ khách hàng' : 'Công nợ nhà cung cấp', [
    periodText,
  ]);
  sheet.tableHeader(
    [...head, 'Nợ đầu kỳ', 'Tăng trong kỳ', 'Giảm trong kỳ', 'Nợ cuối kỳ'],
    numeric,
  );
  for (const r of summary.data) {
    const figures: CellValue[] = [r.opening, r.increase, r.decrease, r.closing];
    sheet.dataRow([
      ...(customer
        ? [r.code ?? '-', r.name, r.phone ?? '-']
        : [r.name, r.phone ?? '-']),
      ...figures,
    ]);
  }
  if (summary.data.length === 0) sheet.emptyRow('Không có số liệu');
  const t = summary.totals;
  sheet.dataRow(
    [
      'Tổng cộng',
      ...Array<CellValue>(lead - 1).fill(null),
      t.opening,
      t.increase,
      t.decrease,
      t.closing,
    ],
    { strong: true },
  );

  const sheet2 = new ReportSheet(
    workbook.addWorksheet('Chi tiết'),
    [18, 34, 16, 22, 16, 16],
  );
  sheet2.title('Chi tiết phát sinh công nợ', [periodText]);
  sheet2.tableHeader(
    [
      'Ngày',
      customer ? 'Khách hàng' : 'Nhà cung cấp',
      'Loại',
      'Chứng từ / mã đơn',
      'Số tiền',
      'Dư sau',
    ],
    [4, 5],
  );
  for (const d of detail) {
    sheet2.dataRow([
      d.at,
      d.subject,
      ENTRY_LABELS[d.entryType] ?? d.entryType,
      d.reference ?? '-',
      d.amount,
      d.balanceAfter,
    ]);
  }
  if (detail.length === 0) sheet2.emptyRow('Không có phát sinh trong kỳ');
  return toBuffer(workbook);
}
