import { ProductType } from '../../../common/constants/product-status';
import type { CreateProductDto } from '../dto/create-product.dto';
import type { CreateProductItemDto } from '../dto/product-item.dto';
import {
  MANUFACTURER_SERIAL_MAX_LENGTH,
  normalizeSerial,
} from '../../stock-units/serial-code';
import {
  IMPORT_ATTRIBUTE_SLOTS,
  IMPORT_COLUMNS,
  NO,
  PRODUCT_TYPE_LABELS,
  SERIAL_SHEET,
  SERIAL_SHEET_HEADERS,
  STATUS_LABELS,
  YES,
} from './product-import.columns';
import type { ImportColumn, ImportColumnKey } from './product-import.columns';

// Đọc các dòng file nhập thành CreateProductDto, gom mọi lỗi theo dòng.

import {
  buildNameIndex,
  hasMoreThanTwoDecimals,
  normalizeName,
  numberOf,
  textOf,
} from '../../../common/excel/import-cells';
import type { CellValue, NameIndex } from '../../../common/excel/import-cells';
// Dùng chung với import đơn hàng; giữ export ở đây cho các chỗ đang import từ file này.
export { buildNameIndex, normalizeName, numberOf, textOf };
export type { CellValue, NameIndex };

export interface ImportRow {
  /** Số dòng trong Excel (1-based, tính cả dòng tiêu đề) - con số người dùng nhìn thấy. */
  rowNumber: number;
  cells: Partial<Record<ImportColumnKey, CellValue>>;
  /** Ô của các cột "Tồn kho - <địa điểm>", đã nối với địa điểm khi đọc tiêu đề. */
  stock?: StockCell[];
}

export interface StockCell {
  /** Tiêu đề cột như trong file - để báo lỗi đúng cột. */
  header: string;
  locationId: string;
  value: CellValue;
}

/** Tồn kho đầu kỳ của một SKU tại một địa điểm. */
export interface OpeningStock {
  locationId: string;
  quantity: number;
  /** Serial hãng của các chiếc đầu (trang "Serial"); số còn lại tự sinh mã. Chỉ có khi SKU theo dõi serial. */
  serials?: string[];
}

/** Một dòng của trang "Serial": một chiếc của một SKU trong file, tại một địa điểm. */
export interface SerialRow {
  rowNumber: number;
  sku: string;
  location: string;
  serial: string;
}

export interface ImportError {
  /** `null` cho lỗi của cả file (thiếu cột, quá nhiều dòng...). */
  row: number | null;
  /** Tiêu đề cột như trên template, `null` khi lỗi không thuộc một cột. */
  column: string | null;
  message: string;
}

export interface ImportLookups {
  categories: NameIndex;
  brands: NameIndex;
  suppliers: NameIndex;
  /** Tên hàng hoá (chuẩn hoá) đã có trong cửa hàng, trừ hàng đã ngừng sản xuất. */
  takenProductNames: ReadonlySet<string>;
  /** SKU đã có trong cửa hàng (so nguyên văn, như `@@unique([tenantId, sku])`). */
  takenSkus: ReadonlySet<string>;
  /** Mã hàng đã có trong cửa hàng (so nguyên văn, như `@@unique([tenantId, productCode])`). */
  takenProductCodes: ReadonlySet<string>;
  /** Mã vạch đã có trong cửa hàng (so nguyên văn, như `@@unique([tenantId, barcode])`). */
  takenBarcodes: ReadonlySet<string>;
  /** Địa điểm của cửa hàng theo tên - cho cột "Kho" của trang Serial. */
  locations: NameIndex;
  /** Serial đã có trên chiếc khác trong cửa hàng, viết thường (duy nhất không phân biệt hoa/thường). */
  takenSerials: ReadonlySet<string>;
}

export interface ParsedProduct {
  /** Các dòng Excel tạo nên hàng hoá này, theo thứ tự. */
  rows: number[];
  dto: CreateProductDto;
  /** Tồn kho đầu kỳ, song song với `dto.items` (phần tử i là tồn của SKU thứ i). */
  itemStock: OpeningStock[][];
  /** Song song với `dto.items`: SKU nào theo dõi từng chiếc (serial). */
  itemTracked: boolean[];
}

export interface ParseResult {
  products: ParsedProduct[];
  errors: ImportError[];
}

const COLUMN_BY_KEY = new Map(IMPORT_COLUMNS.map((c) => [c.key, c]));

/** Danh sách cách nhau bởi `;` hoặc xuống dòng. Dấu phẩy không tách - tên NCC hay URL có thể chứa nó. */
function listOf(value: CellValue): string[] {
  return textOf(value)
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

const STATUS_BY_TEXT = new Map<string, string>(
  Object.entries(STATUS_LABELS).flatMap(([status, label]) => [
    [normalizeName(label), status],
    [normalizeName(status), status],
  ]),
);

const PRODUCT_TYPE_BY_TEXT = new Map<string, string>(
  Object.entries(PRODUCT_TYPE_LABELS).flatMap(([type, label]) => [
    [normalizeName(label), type],
    [normalizeName(type), type],
  ]),
);

const YES_TEXTS = new Set(['có', 'co', 'yes', 'y', 'x', 'true', '1']);
const NO_TEXTS = new Set(['không', 'khong', 'no', 'n', 'false', '0']);

/** Thông tin cấp hàng hoá đọc từ một dòng - so giữa các dòng của cùng hàng hoá. */
interface ProductFields {
  productType?: ProductType;
  categoryId?: string;
  brandId?: string;
  status?: string;
  isManufacturable?: boolean;
}

interface ItemDraft {
  row: number;
  item: CreateProductItemDto;
  /** Tên mặt hàng có điền tay không - không thì sinh từ tên hàng hoá + giá trị thuộc tính. */
  explicitName: boolean;
  attributes: { name: string; unit: string; value: string; column: string }[];
  stock: (OpeningStock & { header: string })[];
  trackSerial: boolean;
}

interface ProductDraft {
  name: string;
  rows: number[];
  fields: ProductFields;
  /** Dòng nào đặt từng trường cấp hàng hoá - để báo "khác với dòng X". */
  fieldRows: Partial<Record<keyof ProductFields, number>>;
  items: ItemDraft[];
}

export function parseImportRows(
  rows: ImportRow[],
  lookups: ImportLookups,
  serialRows: SerialRow[] = [],
): ParseResult {
  const errors: ImportError[] = [];
  const fail = (row: number, key: ImportColumnKey | null, message: string) =>
    errors.push({
      row,
      column: key ? (COLUMN_BY_KEY.get(key)?.header ?? null) : null,
      message,
    });
  const failAt: FailAt = (row, column, message) =>
    errors.push({ row, column, message });

  const drafts = new Map<string, ProductDraft>();
  const skuRows = new Map<string, number>();
  const codeRows = new Map<string, number>();
  const barcodeRows = new Map<string, number>();

  for (const { rowNumber, cells, stock = [] } of rows) {
    const text = (key: ImportColumnKey) => textOf(cells[key]);

    const name = text('name');
    if (!name) {
      fail(rowNumber, 'name', 'Tên hàng hóa không được để trống');
      continue;
    }
    const nameKey = normalizeName(name);
    let draft = drafts.get(nameKey);
    if (!draft) {
      if (lookups.takenProductNames.has(nameKey)) {
        fail(
          rowNumber,
          'name',
          `Hàng hóa "${name}" đã có trong cửa hàng - file import chỉ tạo hàng hóa mới`,
        );
      }
      draft = { name, rows: [], fields: {}, fieldRows: {}, items: [] };
      drafts.set(nameKey, draft);
    }
    draft.rows.push(rowNumber);

    // ── Cấp hàng hoá: điền ở dòng đầu là đủ; dòng sau điền thì phải khớp. ──
    const fields = readProductFields(rowNumber, cells, lookups, fail);
    for (const key of Object.keys(fields) as (keyof ProductFields)[]) {
      const value = fields[key];
      if (value === undefined) continue;
      const previous = draft.fields[key];
      if (previous === undefined) {
        (draft.fields as Record<string, unknown>)[key] = value;
        draft.fieldRows[key] = rowNumber;
      } else if (JSON.stringify(previous) !== JSON.stringify(value)) {
        const column = PRODUCT_FIELD_COLUMN[key];
        fail(
          rowNumber,
          column,
          `Khác với dòng ${draft.fieldRows[key]} của cùng hàng hóa "${draft.name}" - chỉ cần điền ở dòng đầu tiên`,
        );
      }
    }

    // ── Cấp mặt hàng (SKU) ──
    const itemDraft = readItem(rowNumber, cells, stock, lookups, fail, failAt);
    if (!itemDraft) continue;
    const sku = itemDraft.item.sku;
    if (sku) {
      const earlier = skuRows.get(sku);
      if (earlier !== undefined) {
        fail(rowNumber, 'sku', `SKU "${sku}" trùng với dòng ${earlier}`);
      } else if (lookups.takenSkus.has(sku)) {
        fail(rowNumber, 'sku', `SKU "${sku}" đã có trong cửa hàng`);
      }
      skuRows.set(sku, rowNumber);
    }
    const productCode = itemDraft.item.productCode;
    if (productCode) {
      const earlier = codeRows.get(productCode);
      if (earlier !== undefined) {
        fail(
          rowNumber,
          'productCode',
          `Mã hàng "${productCode}" trùng với dòng ${earlier}`,
        );
      } else if (lookups.takenProductCodes.has(productCode)) {
        fail(
          rowNumber,
          'productCode',
          `Mã hàng "${productCode}" đã có trong cửa hàng`,
        );
      }
      codeRows.set(productCode, rowNumber);
    }
    const barcode = itemDraft.item.barcode;
    if (barcode) {
      const earlier = barcodeRows.get(barcode);
      if (earlier !== undefined) {
        fail(
          rowNumber,
          'barcode',
          `Mã vạch "${barcode}" trùng với dòng ${earlier}`,
        );
      } else if (lookups.takenBarcodes.has(barcode)) {
        fail(rowNumber, 'barcode', `Mã vạch "${barcode}" đã có trong cửa hàng`);
      }
      barcodeRows.set(barcode, rowNumber);
    }
    draft.items.push(itemDraft);
  }

  const products: ParsedProduct[] = [];
  const assembled = new Map<
    ItemDraft,
    { product: ParsedProduct; index: number }
  >();
  for (const draft of drafts.values()) {
    const product = assembleProduct(draft, fail, failAt);
    if (!product) continue;
    products.push(product);
    draft.items.forEach((item, index) =>
      assembled.set(item, { product, index }),
    );
  }

  errors.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  const serialErrors = applySerialRows(
    serialRows,
    [...drafts.values()].flatMap((d) => d.items),
    assembled,
    lookups,
  );
  return { products, errors: [...errors, ...serialErrors] };
}

/** Cột báo lỗi của trang Serial - ghi rõ trang để người dùng không tìm nhầm ở trang Hàng hóa. */
function serialColumn(key: keyof typeof SERIAL_SHEET_HEADERS): string {
  return `${SERIAL_SHEET_HEADERS[key]} (trang ${SERIAL_SHEET})`;
}

/**
 * Gắn serial hãng vào tồn đầu kỳ của từng SKU. Chỉ nhìn các SKU của chính file này: serial của hàng đã có
 * trong cửa hàng thì nhập qua màn nhận hàng. Hàng hoá đã lỗi ở trang Hàng hóa thì bỏ qua, tránh báo lỗi dây chuyền.
 */
function applySerialRows(
  serialRows: SerialRow[],
  items: ItemDraft[],
  assembled: Map<ItemDraft, { product: ParsedProduct; index: number }>,
  lookups: ImportLookups,
): ImportError[] {
  const errors: ImportError[] = [];
  const fail = (
    row: number,
    key: keyof typeof SERIAL_SHEET_HEADERS,
    message: string,
  ) => errors.push({ row, column: serialColumn(key), message });

  // SKU nhận theo SKU, hoặc theo mã hàng khi SKU để trống (mã hàng cũng là tiền tố serial tự sinh).
  const bySku = new Map<string, ItemDraft>();
  const byCode = new Map<string, ItemDraft>();
  for (const item of items) {
    if (item.item.sku) bySku.set(item.item.sku, item);
    if (item.item.productCode) byCode.set(item.item.productCode, item);
  }

  interface Group {
    item: ItemDraft;
    locationId: string;
    locationName: string;
    entries: { row: number; serial: string }[];
  }
  const groups = new Map<string, Group>();
  const seenSerials = new Map<string, number>();

  for (const { rowNumber, sku, location, serial: rawSerial } of serialRows) {
    if (!sku) {
      fail(rowNumber, 'sku', 'SKU không được để trống');
      continue;
    }
    const item = bySku.get(sku) ?? byCode.get(sku);
    if (!item) {
      fail(
        rowNumber,
        'sku',
        lookups.takenSkus.has(sku)
          ? `SKU "${sku}" đã có trong cửa hàng - trang ${SERIAL_SHEET} chỉ dành cho mặt hàng nhập trong file này (hàng đã có thì nhập serial ở màn nhận hàng)`
          : `SKU "${sku}" không có ở trang Hàng hóa. Mặt hàng để trống SKU thì điền mã hàng`,
      );
      continue;
    }
    const entry = assembled.get(item);
    if (!entry) continue; // hàng hoá đã báo lỗi ở trang Hàng hóa

    if (!location) {
      fail(rowNumber, 'location', 'Chưa điền kho/chi nhánh');
      continue;
    }
    const ids = lookups.locations.get(normalizeName(location)) ?? [];
    if (ids.length !== 1) {
      fail(
        rowNumber,
        'location',
        ids.length === 0
          ? `Không có kho/chi nhánh "${location}" trong cửa hàng`
          : `Có ${ids.length} địa điểm cùng tên "${location}" - đổi tên cho khác nhau rồi tải lại file mẫu`,
      );
      continue;
    }
    if (!item.trackSerial) {
      fail(
        rowNumber,
        'sku',
        `SKU "${sku}" chưa bật "Theo dõi serial" ở trang Hàng hóa`,
      );
      continue;
    }
    const serial = normalizeSerial(rawSerial);
    if (!serial) {
      fail(rowNumber, 'serial', 'Serial không được để trống');
      continue;
    }
    if (serial.length > MANUFACTURER_SERIAL_MAX_LENGTH) {
      fail(
        rowNumber,
        'serial',
        `Serial dài quá ${MANUFACTURER_SERIAL_MAX_LENGTH} ký tự`,
      );
      continue;
    }
    const key = serial.toLowerCase();
    const earlier = seenSerials.get(key);
    if (earlier !== undefined) {
      fail(rowNumber, 'serial', `Serial "${serial}" trùng với dòng ${earlier}`);
      continue;
    }
    seenSerials.set(key, rowNumber);
    if (lookups.takenSerials.has(key)) {
      fail(
        rowNumber,
        'serial',
        `Serial "${serial}" đã có trên một chiếc hàng khác`,
      );
      continue;
    }
    const groupKey = `${item.row}|${ids[0]}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        item,
        locationId: ids[0],
        locationName: location,
        entries: [],
      };
      groups.set(groupKey, group);
    }
    group.entries.push({ row: rowNumber, serial });
  }

  for (const { item, locationId, locationName, entries } of groups.values()) {
    const target = assembled.get(item)!;
    const stock = target.product.itemStock[target.index].find(
      (s) => s.locationId === locationId,
    );
    const have = stock?.quantity ?? 0;
    if (entries.length > have) {
      fail(
        entries[have].row,
        'serial',
        have === 0
          ? `"${item.item.sku ?? item.item.productCode}" chưa có tồn kho tại "${locationName}" ở trang Hàng hóa - điền số lượng ở cột "Tồn kho - ${locationName}"`
          : `Có ${entries.length} serial nhưng tồn kho tại "${locationName}" chỉ ${have}`,
      );
      continue;
    }
    stock!.serials = entries.map((e) => e.serial);
  }

  return errors.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
}

const PRODUCT_FIELD_COLUMN: Record<keyof ProductFields, ImportColumnKey> = {
  productType: 'productType',
  categoryId: 'category',
  brandId: 'brand',
  status: 'status',
  isManufacturable: 'isManufacturable',
};

type Fail = (row: number, key: ImportColumnKey | null, message: string) => void;
/** Như `Fail` nhưng nhận thẳng tiêu đề cột - cho các cột tồn kho, không có khoá cố định. */
type FailAt = (row: number, column: string, message: string) => void;

function resolveName(
  index: NameIndex,
  raw: string,
  what: string,
  row: number,
  key: ImportColumnKey,
  fail: Fail,
): string | undefined {
  const ids = index.get(normalizeName(raw));
  if (!ids?.length) {
    fail(row, key, `${what} "${raw}" không có trong cửa hàng`);
    return undefined;
  }
  if (ids.length > 1) {
    fail(
      row,
      key,
      `Có ${ids.length} ${what.toLocaleLowerCase('vi')} cùng tên "${raw}" - đổi tên cho khác nhau rồi thử lại`,
    );
    return undefined;
  }
  return ids[0];
}

function readProductFields(
  row: number,
  cells: ImportRow['cells'],
  lookups: ImportLookups,
  fail: Fail,
): ProductFields {
  const fields: ProductFields = {};

  const typeText = textOf(cells.productType);
  if (typeText) {
    if (normalizeName(typeText) === normalizeName(ProductType.COMBO)) {
      fail(
        row,
        'productType',
        'Combo không nhập được bằng file - hãy tạo combo ở màn hình Combo',
      );
    } else {
      fields.productType = PRODUCT_TYPE_BY_TEXT.get(normalizeName(typeText)) as
        ProductType | undefined;
      if (!fields.productType) {
        fail(
          row,
          'productType',
          `Loại hàng hóa phải là "${Object.values(PRODUCT_TYPE_LABELS).join('" hoặc "')}"`,
        );
      }
    }
  }

  const category = textOf(cells.category);
  if (category) {
    fields.categoryId = resolveName(
      lookups.categories,
      category,
      'Danh mục',
      row,
      'category',
      fail,
    );
  }
  const brand = textOf(cells.brand);
  if (brand) {
    fields.brandId = resolveName(
      lookups.brands,
      brand,
      'Thương hiệu',
      row,
      'brand',
      fail,
    );
  }
  const status = textOf(cells.status);
  if (status) {
    fields.status = STATUS_BY_TEXT.get(normalizeName(status));
    if (!fields.status) {
      fail(
        row,
        'status',
        `Trạng thái phải là "${Object.values(STATUS_LABELS).join('" hoặc "')}"`,
      );
    }
  }
  const manufacturable = normalizeName(textOf(cells.isManufacturable));
  if (manufacturable) {
    if (YES_TEXTS.has(manufacturable)) fields.isManufacturable = true;
    else if (NO_TEXTS.has(manufacturable)) fields.isManufacturable = false;
    else fail(row, 'isManufacturable', `Chỉ nhận "${YES}" hoặc "${NO}"`);
  }
  return fields;
}

function readMoney(
  cells: ImportRow['cells'],
  key: ImportColumnKey,
  row: number,
  fail: Fail,
): number | undefined {
  const column = COLUMN_BY_KEY.get(key) as ImportColumn;
  const raw = cells[key];
  if (!textOf(raw)) {
    fail(row, key, `${column.header} không được để trống`);
    return undefined;
  }
  const value = numberOf(raw);
  if (value === null) {
    fail(row, key, `${column.header} phải là số (đang là "${textOf(raw)}")`);
    return undefined;
  }
  if (value < 0) {
    fail(row, key, `${column.header} không được âm`);
    return undefined;
  }
  if (hasMoreThanTwoDecimals(value)) {
    fail(row, key, `${column.header} có tối đa 2 chữ số thập phân`);
    return undefined;
  }
  return value;
}

function readItem(
  row: number,
  cells: ImportRow['cells'],
  stockCells: StockCell[],
  lookups: ImportLookups,
  fail: Fail,
  failAt: FailAt,
): ItemDraft | undefined {
  let ok = true;
  const failHere: Fail = (r, k, m) => {
    ok = false;
    fail(r, k, m);
  };

  const retailPrice = readMoney(cells, 'retailPrice', row, failHere);
  const costPrice = readMoney(cells, 'costPrice', row, failHere);

  let vat: number | undefined;
  if (textOf(cells.vat)) {
    const value = numberOf(cells.vat);
    if (value === null || value < 0 || value > 100) {
      failHere(row, 'vat', 'VAT phải là số từ 0 đến 100');
    } else if (hasMoreThanTwoDecimals(value)) {
      failHere(row, 'vat', 'VAT có tối đa 2 chữ số thập phân');
    } else {
      vat = value;
    }
  }

  let trackSerial = false;
  const trackText = normalizeName(textOf(cells.trackSerial));
  if (trackText) {
    if (YES_TEXTS.has(trackText)) trackSerial = true;
    else if (!NO_TEXTS.has(trackText)) {
      failHere(row, 'trackSerial', `Chỉ nhận "${YES}" hoặc "${NO}"`);
    }
  }

  const supplierIds: string[] = [];
  for (const supplier of listOf(cells.suppliers)) {
    const id = resolveName(
      lookups.suppliers,
      supplier,
      'Nhà cung cấp',
      row,
      'suppliers',
      failHere,
    );
    if (id && !supplierIds.includes(id)) supplierIds.push(id);
  }

  const attributes: ItemDraft['attributes'] = [];
  const seenAttributes = new Set<string>();
  for (let n = 1; n <= IMPORT_ATTRIBUTE_SLOTS; n++) {
    const name = textOf(cells[`attrName${n}`]);
    const unit = textOf(cells[`attrUnit${n}`]);
    const value = textOf(cells[`attrValue${n}`]);
    if (!name && !unit && !value) continue;
    if (!name) {
      failHere(
        row,
        `attrName${n}`,
        `Có giá trị/đơn vị nhưng chưa điền "Thuộc tính ${n}"`,
      );
      continue;
    }
    if (!value) {
      failHere(row, `attrValue${n}`, `Thuộc tính "${name}" chưa có giá trị`);
      continue;
    }
    const key = normalizeName(name);
    if (seenAttributes.has(key)) {
      failHere(
        row,
        `attrName${n}`,
        `Thuộc tính "${name}" bị lặp lại trên cùng một dòng`,
      );
      continue;
    }
    seenAttributes.add(key);
    attributes.push({ name, unit, value, column: `attrName${n}` });
  }

  const stock: ItemDraft['stock'] = [];
  for (const { header, locationId, value } of stockCells) {
    if (!textOf(value)) continue;
    const quantity = numberOf(value);
    if (quantity === null || !Number.isInteger(quantity) || quantity < 0) {
      ok = false;
      failAt(
        row,
        header,
        `Tồn kho phải là số nguyên không âm (đang là "${textOf(value)}")`,
      );
      continue;
    }
    if (quantity > 0) stock.push({ locationId, quantity, header });
  }

  if (!ok || retailPrice === undefined || costPrice === undefined) {
    return undefined;
  }

  const itemName = textOf(cells.itemName);
  const optional = (key: ImportColumnKey) => textOf(cells[key]) || undefined;
  return {
    row,
    explicitName: Boolean(itemName),
    attributes,
    stock,
    trackSerial,
    item: {
      productName: itemName,
      productCode: optional('productCode'),
      sku: optional('sku'),
      barcode: optional('barcode'),
      retailPrice,
      costPrice,
      vat,
      warrantyPeriod: optional('warrantyPeriod'),
      description: optional('description'),
      supplierIds: supplierIds.length ? supplierIds : undefined,
      productDetails: attributes.map(({ name, value }) => ({ name, value })),
    },
  };
}

/** Ghép các dòng của một hàng hoá; kiểm tra các luật chỉ thấy được khi nhìn cả nhóm. */
function assembleProduct(
  draft: ProductDraft,
  fail: Fail,
  failAt: FailAt,
): ParsedProduct | undefined {
  // Cùng một thuộc tính phải cùng đơn vị - đơn vị thuộc về thuộc tính của hàng hoá, không phải của SKU.
  const units = new Map<string, { unit: string; row: number; name: string }>();
  let ok = true;
  for (const item of draft.items) {
    for (const attr of item.attributes) {
      const key = normalizeName(attr.name);
      const seen = units.get(key);
      if (!seen) {
        units.set(key, { unit: attr.unit, row: item.row, name: attr.name });
      } else if (normalizeName(seen.unit) !== normalizeName(attr.unit)) {
        ok = false;
        fail(
          item.row,
          attr.column.replace('Name', 'Unit') as ImportColumnKey,
          `Đơn vị của "${attr.name}" khác với dòng ${seen.row} ("${seen.unit || 'không có'}")`,
        );
      }
    }
  }

  // Hai dòng giống hệt nhau về thuộc tính và tên là cùng một phiên bản nhập hai lần.
  const signatures = new Map<string, number>();
  for (const item of draft.items) {
    const signature = JSON.stringify([
      normalizeName(item.item.productName),
      item.attributes
        .map((a) => [normalizeName(a.name), normalizeName(a.value)])
        .sort(),
    ]);
    const earlier = signatures.get(signature);
    if (earlier !== undefined && draft.items.length > 1) {
      ok = false;
      fail(
        item.row,
        null,
        `Trùng phiên bản với dòng ${earlier} (cùng tên mặt hàng và giá trị thuộc tính) - các phiên bản phải khác nhau ở ít nhất một thuộc tính`,
      );
    }
    signatures.set(signature, item.row);
  }

  // Dịch vụ không giữ tồn kho (`assertHoldsStock`) - báo ở từng ô thay vì bỏ qua số đã điền.
  if (draft.fields.productType === ProductType.SERVICE) {
    for (const item of draft.items) {
      for (const { header } of item.stock) {
        ok = false;
        failAt(item.row, header, 'Dịch vụ không có tồn kho - để trống ô này');
      }
    }
  }

  // Theo dõi serial chỉ có ở hàng hoá: dịch vụ không có chiếc nào để theo dõi (`STOCK_UNIT_TRACKING_UNSUPPORTED`).
  if (draft.fields.productType === ProductType.SERVICE) {
    for (const item of draft.items) {
      if (item.trackSerial) {
        ok = false;
        fail(
          item.row,
          'trackSerial',
          'Dịch vụ không theo dõi serial được - để trống ô này',
        );
      }
    }
  }

  // Dòng lỗi thì không tạo hàng hoá.
  if (!ok || draft.items.length !== draft.rows.length) return undefined;

  const items = draft.items.map(({ item, explicitName, attributes }) => ({
    ...item,
    productName: explicitName
      ? item.productName
      : [draft.name, ...attributes.map((a) => a.value)].join(' - '),
  }));

  const { fields } = draft;
  return {
    rows: draft.rows,
    dto: {
      name: draft.name,
      ...fields,
      // `itemType` của từng SKU không gửi đi: server suy ra từ `productType` (`itemTypeFor`).
      productType: fields.productType ?? ProductType.PRODUCT,
      attributes: [...units.values()].map(({ name, unit }) => ({
        name,
        unit: unit || undefined,
      })),
      items,
    },
    itemStock: draft.items.map(({ stock }) =>
      stock.map(({ locationId, quantity }) => ({ locationId, quantity })),
    ),
    itemTracked: draft.items.map(({ trackSerial }) => trackSerial),
  };
}
