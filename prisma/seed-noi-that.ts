/**
 * Seed shop "Nội thất IGM" đầy đủ mọi màn, khớp docs/Seed-data-IGM.md. Chạy: `npx tsx prisma/seed-noi-that.ts`.
 *
 * Cách làm: mô phỏng từng sự kiện theo đúng thứ tự thời gian trong bộ nhớ (tồn, lô, serial, sổ), rồi chèn một lần
 * trong một transaction. Chèn một lần nên không đụng các trigger chặn UPDATE của sổ. Tiền doanh thu / hoá đơn / combo
 * dùng lại đúng hàm thuần của hệ thống.
 */
import 'dotenv/config';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../generated/prisma/client';
import { allocateProportional, sliceValue } from '../src/common/utils/money';
import {
  returnEntryAmounts,
  saleEntryAmounts,
} from '../src/modules/orders/sales-math';
import { saleLines, saleTotal } from '../src/modules/invoices/invoice-math';
import { generateRackChildren } from '../src/modules/warehouse-layouts/rack-generator';
import { seedBase } from './seed';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const PASSWORD = 'password123';
const OWNER_PHONE = '0981189856';
const BANK_ACCOUNT = '0981189856000';
const SEPAY_KEY = 'igm-demo-sepay-key-khong-chuyen-tien-that';

// ═══════════════════════ Dữ liệu shop (sửa số liệu ở đây) ═══════════════════════

/** [mã, tên, danh mục, hãng, tự sản xuất (1/0), [[hậu tố SKU, phiên bản, giá bán]]] */
const PRODUCTS: [
  string,
  string,
  string,
  string,
  number,
  [string, string, number][],
][] = [
  [
    'IGM101',
    'Tủ ngăn kéo IGM 101',
    'Tủ/Kệ',
    'IGM',
    1,
    [
      ['08-TRANG', '0,8m · Full trắng', 1250000],
      ['12-SOITR', '1m2 · Sồi - Trắng', 1650000],
      ['08-SOIDEN', '0,8m · Sồi - Đen', 1250000],
    ],
  ],
  [
    'IGM102',
    'Tủ lưu trữ IGM 102',
    'Tủ/Kệ',
    'IGM',
    1,
    [
      ['10-TRANG', '1m · Full trắng', 1850000],
      ['12-DENTR', '1m2 · Đen - Trắng', 2150000],
      ['16-NAUDEN', '1m6 · Nâu - Đen', 2750000],
      ['14-SOITR', '1m4 · Sồi - Trắng', 2450000],
    ],
  ],
  [
    'IGM103',
    'Kệ đứng phân tầng IGM 103',
    'Tủ/Kệ',
    'IGM',
    1,
    [
      ['12-TRANG', '1m2 · Full trắng', 1150000],
      ['16-SOIDEN', '1m6 · Sồi - Đen', 1450000],
      ['20-DEN', '2m · Full đen', 1800000],
      ['18-NAUTR', '1m8 · Nâu - Trắng', 1620000],
    ],
  ],
  [
    'IGM104',
    'Kệ trưng bày IGM 104',
    'Tủ/Kệ',
    'IGM',
    1,
    [
      ['10-TRANG', '1m · Full trắng', 990000],
      ['14-NAUTR', '1m4 · Nâu - Trắng', 1350000],
      ['18-TRDEN', '1m8 · Trắng - Đen', 1690000],
      ['20-SOIDEN', '2m · Sồi - Đen', 1890000],
    ],
  ],
  [
    'BILLY',
    'Tủ sách IKEA BILLY',
    'Tủ/Kệ',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 1790000],
      ['OCCHO', 'Vân óc chó', 1990000],
      ['DEN', 'Đen', 1790000],
    ],
  ],
  [
    'KLX77',
    'Kệ IKEA KALLAX 77x147',
    'Tủ/Kệ',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 1990000],
      ['NAUDEN', 'Nâu đen', 1990000],
      ['SOITR', 'Vân sồi trắng', 2190000],
    ],
  ],
  [
    'KLX147',
    'Kệ IKEA KALLAX 147x147',
    'Tủ/Kệ',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 3490000],
      ['NAUDEN', 'Nâu đen', 3490000],
      ['SOITR', 'Vân sồi trắng †', 3690000],
    ],
  ],
  [
    'ALEX',
    'Tủ ngăn kéo IKEA ALEX',
    'Tủ/Kệ',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 2290000],
      ['XAM', 'Xám đậm', 2390000],
      ['NAUDEN', 'Nâu đen', 2290000],
    ],
  ],
  [
    'HTH',
    'Bàn làm việc IGM HTH 2 hộc tủ',
    'Bàn',
    'IGM',
    1,
    [
      ['20-TRANG', '2m · Full trắng', 3200000],
      ['24-NAUDEN', '2m4 · Nâu - Đen', 3700000],
      ['28-SOITR', '2m8 · Sồi - Trắng', 4300000],
    ],
  ],
  [
    'THK',
    'Bàn làm việc IGM THK',
    'Bàn',
    'IGM',
    1,
    [
      ['14-TRANG', '1m4 · Full trắng', 1650000],
      ['16-DENTR', '1m6 · Đen - Trắng', 1850000],
      ['18-SOIDEN', '1m8 · Sồi - Đen', 2100000],
    ],
  ],
  [
    'BTK',
    'Bàn làm việc IGM BTK 1 hộc tủ 2 chỗ ngồi',
    'Bàn',
    'IGM',
    1,
    [
      ['18-TRANG', '1m8 · Full trắng', 2650000],
      ['20-NAUTR', '2m · Nâu - Trắng', 2850000],
      ['24-DEN', '2m4 · Full đen', 3350000],
    ],
  ],
  [
    'MHT',
    'Bàn làm việc IGM MHT 1 hộc tủ',
    'Bàn',
    'IGM',
    1,
    [
      ['12-TRANG', '1m2 · Full trắng', 1750000],
      ['16-SOITR', '1m6 · Sồi - Trắng', 2200000],
      ['20-NAUDEN', '2m · Nâu - Đen', 2700000],
      ['24-DENTR', '2m4 · Đen - Trắng', 3150000],
    ],
  ],
  [
    'MK73',
    'Bàn IKEA MICKE 73x50',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 1690000],
      ['NAUDEN', 'Nâu đen', 1690000],
      ['SOI', 'Vân sồi †', 1790000],
    ],
  ],
  [
    'MK105',
    'Bàn IKEA MICKE 105x50',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 2190000],
      ['NAUDEN', 'Nâu đen', 2190000],
      ['SOI', 'Vân sồi †', 2290000],
    ],
  ],
  [
    'MK142',
    'Bàn IKEA MICKE 142x50',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 2990000],
      ['DEN', 'Đen', 2990000],
      ['SOI', 'Vân sồi †', 3090000],
    ],
  ],
  [
    'MALM',
    'Bàn IKEA MALM có mặt kéo',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 3990000],
      ['NAUDEN', 'Nâu đen †', 3990000],
      ['SOI', 'Vân sồi †', 4190000],
    ],
  ],
  [
    'ADILS',
    'Bàn IKEA LAGKAPTEN / ADILS',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 1590000],
      ['NDDEN', 'Nâu đen - Đen', 1590000],
      ['TRDEN', 'Trắng - Đen', 1590000],
      ['XAMDEN', 'Vân gỗ xám - Đen', 1690000],
    ],
  ],
  [
    'OLOV',
    'Bàn IKEA LAGKAPTEN / OLOV',
    'Bàn',
    'IKEA',
    0,
    [
      ['TRANG', 'Trắng', 2290000],
      ['NAUDEN', 'Nâu đen †', 2290000],
      ['XAM', 'Xám đậm †', 2390000],
    ],
  ],
  [
    'C300',
    'Ghế Công Thái Học Sihoo Doro C300',
    'Ghế Công Thái Học',
    'Sihoo',
    0,
    [
      ['DEN', 'Đen', 7490000],
      ['TRANG', 'Trắng', 7690000],
      ['XAM', 'Xám †', 7690000],
    ],
  ],
  [
    'AERON',
    'Ghế Công Thái Học Herman Miller Aeron (size B)',
    'Ghế Công Thái Học',
    'Herman Miller',
    0,
    [
      ['GRAPHITE', 'Graphite', 36900000],
      ['MINERAL', 'Mineral', 37900000],
      ['ONYX', 'Onyx', 36900000],
      ['NIGHTFALL', 'Nightfall', 38500000],
    ],
  ],
];

/** mã combo → [tên, giá bán, [[SKU thành phần, số lượng]]] */
const COMBOS: Record<string, [string, number, [string, number][]]> = {
  'CB-GOCLV': [
    'Combo góc làm việc cơ bản',
    8990000,
    [
      ['MK105-TRANG', 1],
      ['C300-DEN', 1],
    ],
  ],
  'CB-HOCTAP': [
    'Combo góc học tập',
    3690000,
    [
      ['THK-14-TRANG', 1],
      ['ALEX-TRANG', 1],
    ],
  ],
  'CB-GIAMDOC': [
    'Combo phòng giám đốc',
    41500000,
    [
      ['HTH-24-NAUDEN', 1],
      ['AERON-GRAPHITE', 1],
      ['IGM103-16-SOIDEN', 1],
    ],
  ],
};

/** [khoá, họ tên, giới, ngày sinh, SĐT, vai trò, nơi làm, tỉnh cấp CCCD, ngày vào làm] */
const STAFF: string[][] = [
  // key, tên, giới, ngày sinh, SĐT, vai trò, nơi làm, tỉnh cấp, vào làm
  [
    'huy',
    'Vũ Văn Huy',
    'Nam',
    '14/03/1990',
    '0981189856',
    'Chủ shop',
    'Toàn shop',
    'HN',
    '—',
  ],
  [
    'qlHN',
    'Nguyễn Thị Thu Trang',
    'Nữ',
    '22/07/1993',
    '0912458736',
    'Quản lý',
    'Cơ sở 1',
    'HN',
    '05/03/2025',
  ],
  [
    'bhHN1',
    'Trần Đức Mạnh',
    'Nam',
    '09/11/1999',
    '0968214357',
    'Nhân viên bán hàng',
    'Cơ sở 1',
    'HN',
    '12/08/2025',
  ],
  [
    'bhHN2',
    'Lê Phương Anh',
    'Nữ',
    '17/02/2002',
    '0356891274',
    'Nhân viên bán hàng',
    'Cơ sở 1',
    'HN',
    '02/01/2026',
  ],
  [
    'cs',
    'Phạm Ngọc Hà',
    'Nữ',
    '30/05/1998',
    '0379462815',
    'Chăm sóc khách hàng',
    'Cơ sở 1',
    'HN',
    '15/09/2025',
  ],
  [
    'kt',
    'Đỗ Thị Minh Hằng',
    'Nữ',
    '03/10/1991',
    '0904673528',
    'Kế toán',
    'Cơ sở 1',
    'HN',
    '01/04/2025',
  ],
  [
    'qlHCM',
    'Huỳnh Quốc Bảo',
    'Nam',
    '25/01/1992',
    '0938571264',
    'Quản lý',
    'Cơ sở 2',
    'HCM',
    '10/03/2025',
  ],
  [
    'bhHCM1',
    'Võ Thị Kim Ngân',
    'Nữ',
    '12/06/2000',
    '0707429183',
    'Nhân viên bán hàng',
    'Cơ sở 2',
    'HCM',
    '20/10/2025',
  ],
  [
    'bhHCM2',
    'Lý Gia Huy',
    'Nam',
    '08/12/2001',
    '0782316549',
    'Nhân viên bán hàng',
    'Cơ sở 2',
    'HCM',
    '03/02/2026',
  ],
  [
    'khoHN',
    'Bùi Văn Thành',
    'Nam',
    '19/04/1988',
    '0975138462',
    'Thủ kho',
    'Kho Hà Nội',
    'HN',
    '01/03/2025',
  ],
  [
    'gxHN',
    'Ngô Xuân Trường',
    'Nam',
    '27/08/1996',
    '0862753194',
    'Nhân viên giao hàng',
    'Kho Hà Nội',
    'HN',
    '18/06/2025',
  ],
  [
    'khoBD',
    'Trương Minh Khôi',
    'Nam',
    '06/09/1989',
    '0913864275',
    'Thủ kho',
    'Kho Bình Dương',
    'BD',
    '15/03/2025',
  ],
  [
    'gxBD',
    'Phan Hoàng Nam',
    'Nam',
    '21/03/1997',
    '0896247531',
    'Nhân viên giao hàng',
    'Kho Bình Dương',
    'BD',
    '02/07/2025',
  ],
  [
    'xuong',
    'Đinh Công Sơn',
    'Nam',
    '11/11/1985',
    '0986342715',
    'Nhân viên xưởng',
    'Xưởng mộc',
    'HN',
    '01/03/2025',
  ],
];

/** "Họ tên|Giới|Năm sinh|Tỉnh|Quận" */
const CUSTOMERS_RAW: string[] = [
  'Nguyễn Văn Hùng|Nam|1987|HN|Cầu Giấy',
  'Trần Thị Lan|Nữ|1992|HN|Nghĩa Đô',
  'Lê Minh Quân|Nam|1995|HN|Đống Đa',
  'Phạm Thu Hương|Nữ|1989|HN|Ba Đình',
  'Hoàng Đức Anh|Nam|1998|HN|Thanh Xuân',
  'Vũ Thị Ngọc Ánh|Nữ|2001|HN|Nam Từ Liêm',
  'Đặng Quang Vinh|Nam|1983|HN|Tây Hồ',
  'Bùi Thanh Thảo|Nữ|1996|HN|Hà Đông',
  'Đỗ Mạnh Cường|Nam|1990|HN|Hai Bà Trưng',
  'Ngô Thị Bích Phượng|Nữ|1985|HN|Long Biên',
  'Dương Tuấn Kiệt|Nam|2000|HN|Bắc Từ Liêm',
  'Lý Thị Hồng Nhung|Nữ|1994|HN|Hoàng Mai',
  'Đinh Trọng Nghĩa|Nam|1979|HN|Cầu Giấy',
  'Mai Khánh Linh|Nữ|1999|HN|Đống Đa',
  'Tạ Văn Phúc|Nam|1986|HN|Gia Lâm',
  'Trịnh Thùy Dương|Nữ|1997|HN|Thanh Trì',
  'Cao Bá Long|Nam|1991|HN|Ba Đình',
  'Hà Thị Yến|Nữ|1988|HN|Nghĩa Đô',
  'Lương Gia Bảo|Nam|2003|HN|Hoài Đức',
  'Phùng Minh Châu|Nữ|1993|HN|Tây Hồ',
  'Nguyễn Hoàng Phúc|Nam|1994|HCM|Bình Thới',
  'Trần Ngọc Trâm|Nữ|1998|HCM|Tân Bình',
  'Lê Thành Đạt|Nam|1989|HCM|Phú Thọ',
  'Phạm Quỳnh Như|Nữ|2000|HCM|Gò Vấp',
  'Huỳnh Tấn Lộc|Nam|1984|HCM|Bình Thạnh',
  'Võ Mỹ Duyên|Nữ|1996|HCM|Quận 7',
  'Đặng Hữu Tài|Nam|1992|HCM|Thủ Đức',
  'Bùi Ngọc Diễm|Nữ|1987|HCM|Phú Nhuận',
  'Đỗ Anh Khoa|Nam|1999|HCM|Tân Phú',
  'Ngô Thanh Vy|Nữ|2002|HCM|Bình Tân',
  'Dương Văn Toàn|Nam|1981|BD|Thủ Dầu Một',
  'Châu Thị Mỹ Linh|Nữ|1990|BD|Dĩ An',
  'Lâm Chí Cường|Nam|1995|BD|Thuận An',
  'Tô Hoài An|Nữ|1997|HCM|Quận 1',
  'Quách Gia Minh|Nam|1993|HCM|Quận 3',
  'Trương Thị Cẩm Tú|Nữ|1986|HCM|Quận 10',
  'Nguyễn Đình Khang|Nam|1988|HCM|Bình Thới',
  'Hồ Thảo Nguyên|Nữ|2001|HCM|Quận 5',
  'Vương Quốc Việt|Nam|1982|BD|Bến Cát',
  'Thái Bảo Ngọc|Nữ|1994|HCM|Tân Sơn Nhì',
];

/** "ngày|chi nhánh (2 = Cơ sở 1, 3 = Cơ sở 2)|M tay, P quầy|khách (0 = vãng lai)|hàng|trạng thái|thanh toán|cọc %|ghi chú" */
const ORDERS: string[] = [
  '03/06|2|M|1|THK-16-DENTR*1,C300-DEN*1|HT|CK|30|',
  '12/06|3|M|21|BILLY-TRANG*2|HT|TM|0|',
  '24/06|2|P|0|MK73-TRANG*1|HT|TM|0|',
  '06/07|3|M|22|HTH-24-NAUDEN*1|HT|CK|50|',
  '15/07|2|M|2|KLX147-TRANG*1,ALEX-XAM*1|HT|TM|30|',
  '27/07|3|M|23|MHT-16-SOITR*4|HT|CN|20|Đơn công nợ, đã thu một phần',
  '11/08|3|P|23|ADILS-TRANG*1|HT|SP|0|',
  '19/08|2|M|4|AERON-GRAPHITE*1|HT|CK|50|',
  '28/08|3|M|24|IGM103-16-SOIDEN*3|HUY|CK|30|Khách đổi ý: hoàn hết cọc',
  '02/09|2|M|5|CB-GOCLV*1|HT|TM|30|KM 2/9 + voucher',
  '05/09|3|M|25|BTK-20-NAUTR*2,C300-TRANG*2|HT|CK|30|KM 2/9 + voucher',
  '09/09|2|P|6|MK105-TRANG*1|HT|SP|0|KM 2/9',
  '13/09|3|M|26|KLX77-NAUDEN*2|TRA|TM|0|KM 2/9; trả 1 chiếc nguyên vẹn, 1 chiếc hỏng',
  '18/09|2|M|7|HTH-28-SOITR*1,AERON-MINERAL*1|HT|CK|40|KM 2/9 + voucher',
  '23/09|3|P|0|IGM104-10-TRANG*2|HT|TM|0|KM 2/9',
  '29/09|2|M|8|IGM101-12-SOITR*2|HT|CK|20|KM 2/9',
  '03/10|3|M|27|CB-GIAMDOC*1|HT|CK|50|',
  '15/10|3|M|28|THK-18-SOIDEN*6|HT|CN|30|Công nợ công ty, đã thu đủ',
  '22/10|2|P|4|OLOV-TRANG*1|HT|CK|0|',
  '30/10|3|M|29|MHT-20-NAUDEN*1|HUY|TM|30|Giao trễ hẹn: giữ lại cọc (thu nhập khác)',
  '05/11|2|M|1|BILLY-OCCHO*3|HT|CK|30|',
  '12/11|3|P|22|KLX77-TRANG*1|HT|TM|0|',
  '22/11|3|M|25|C300-DEN*4|HT|CK|30|',
  '23/11|2|M|13|IGM102-16-NAUDEN*1,IGM104-18-TRDEN*1|HT|TM|20|',
  '25/11|2|P|0|ALEX-TRANG*1|HT|TM|0|',
  '27/11|3|M|31|BTK-24-DEN*3|HT|CN|0|Công nợ, còn nợ toàn bộ',
  '29/11|2|M|14|MK142-TRANG*1,C300-TRANG*1|TRA|CK|100|Khách trả cả đơn, hoàn tiền',
  '30/11|3|M|32|IGM103-20-DEN*2|HUY|CK|0|Trùng đơn, chưa thu tiền',
  '02/12|2|M|15|CB-HOCTAP*2|HT|CK|30|KM Noel + voucher',
  '03/12|3|P|34|AERON-GRAPHITE*1|HT|CK|0|KM Noel',
  '04/12|2|M|16|KLX147-NAUDEN*1|HT|TM|0|KM Noel',
  '05/12|3|M|33|THK-14-TRANG*5|TRA|TM|0|KM Noel; giao không được, hàng quay về',
  '06/12|2|P|2|MK73-NAUDEN*2|HT|TM|0|KM Noel',
  '07/12|3|M|35|HTH-24-NAUDEN*1,C300-DEN*1|HT|CK|30|KM Noel + voucher',
  '08/12|2|M|17|IGM102-10-TRANG*2|HUY|TM|30|Khách huỷ: hoàn cọc',
  '09/12|3|M|22|MHT-12-TRANG*4|HT|CK|30|KM Noel',
  '10/12|2|M|4|BTK-18-TRANG*2|NH|TM|30|Shipper đã thu, chưa nộp',
  '11/12|3|M|37|CB-GOCLV*2|NH|TM|0|Shipper đã thu, chưa nộp',
  '12/12|2|P|19|BILLY-TRANG*1|HT|SP|0|KM Noel',
  '13/12|3|M|21|IGM101-08-TRANG*3|VC|CK|30|KM Noel',
  '14/12|2|M|20|AERON-MINERAL*1|VC|CK|50|KM Noel + voucher',
  '15/12|3|M|26|ADILS-NDDEN*3|VC|TM|0|',
  '16/12|2|M|1|MK105-NAUDEN*2|DL|CK|30|',
  '17/12|3|M|40|THK-16-DENTR*2|DL|TM|20|',
  '18/12|2|M|3|HTH-28-SOITR*1|DG|CK|50|',
  '19/12|3|M|21|C300-TRANG*2,KLX77-TRANG*1|DG|CK|30|',
  '19/12|2|M|5|MHT-16-SOITR*2|XN|CK|30|Hàng tự SX đang chờ xưởng',
  '20/12|3|M|25|IGM103-12-TRANG*2|XN|TM|0|',
  '20/12|2|M|7|BTK-20-NAUTR*1|XN|CK|40|Đặt kích thước riêng (custom)',
  '20/12|3|M|27|HTH-20-TRANG*1|HUY|CK|0|Sai thông tin, lập lại',
];

/** Một kho: kích thước, khu, kệ [mã, x, y, xoay], khu để sàn [mã, tên, x, y, rộng, sâu, sức chứa]. */
interface WarehousePlan {
  name: string;
  w: number;
  d: number;
  areas: [string, string, number, number, number, number][];
  racks: [string, number, number, number][];
  floors: [string, string, number, number, number, number, number][];
}

const WAREHOUSE_PLANS: Record<'HN' | 'BD', WarehousePlan> = {
  HN: {
    name: 'Kho Hà Nội',
    w: 12,
    d: 8,
    areas: [
      ['A', 'Tủ / kệ & bàn', 0.2, 0.2, 7.6, 7.6],
      ['B', 'Ghế công thái học', 8.0, 0.2, 3.8, 7.6],
    ],
    racks: [
      ['A-01-R1', 0.5, 0.5, 0],
      ['A-01-R2', 4.3, 0.5, 0],
      ['A-02-R1', 0.5, 2.3, 0],
      ['A-02-R2', 4.3, 2.3, 0],
      ['A-03-R1', 0.5, 4.1, 0],
      ['A-03-R2', 4.3, 4.1, 0],
      ['B-01-R1', 8.4, 0.5, 0],
      ['B-01-R2', 8.4, 2.3, 0],
    ],
    floors: [
      ['A-SAN1', 'Khu để sàn hàng cồng kềnh', 0.5, 5.6, 6.8, 1.9, 20],
      ['B-SAN1', 'Khu để sàn ghế', 8.4, 4.1, 3.0, 3.4, 16],
    ],
  },
  BD: {
    name: 'Kho Bình Dương',
    w: 10,
    d: 9,
    areas: [
      ['A', 'Bàn', 0.2, 0.2, 4.6, 8.6],
      ['B', 'Tủ / kệ & ghế', 5.0, 0.2, 4.8, 8.6],
    ],
    racks: [
      ['A-01-R1', 0.4, 0.5, 90],
      ['A-01-R2', 0.4, 4.0, 90],
      ['A-02-R1', 2.9, 0.5, 90],
      ['B-01-R1', 5.3, 0.5, 90],
      ['B-01-R2', 5.3, 4.0, 90],
      ['B-02-R1', 7.9, 0.5, 90],
      ['B-02-R2', 7.9, 4.0, 90],
    ],
    floors: [
      ['A-SAN1', 'Khu để sàn gần cửa nhập', 1.8, 4.2, 2.8, 4.4, 20],
      ['B-SAN1', 'Khu chờ xuất', 5.3, 7.3, 4.2, 1.4, 12],
    ],
  },
};

// ─── Tiện ích ───

/** PRNG có hạt giống: chạy lại ra cùng bộ dữ liệu. */
let rngState = 20261220;
const rand = () => (rngState = (rngState * 48271) % 2147483647) / 2147483647;
const hex = (n: number) =>
  Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16))
    .join('')
    .toUpperCase();
const pickOne = <T>(list: T[]) => list[Math.floor(rand() * list.length)];
const uid = () => randomUUID();

const HOUR = 3600_000;
/** Thời điểm theo giờ Việt Nam trong năm 2026; `date` dạng "dd/mm". */
const vn = (date: string, hour: number, minute = 0, year = 2026) => {
  const [d, m] = date.split('/').map(Number);
  return new Date(Date.UTC(year, m - 1, d, hour - 7, minute));
};
const addDays = (date: Date, days: number, hour: number, minute = 0) => {
  const local = new Date(date.getTime() + 7 * HOUR);
  return new Date(
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate() + days,
      hour - 7,
      minute,
    ),
  );
};
const plus = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);
/** Ngày (cột @db.Date) theo giờ Việt Nam. */
const dateOnly = (at: Date) =>
  new Date(new Date(at.getTime() + 7 * HOUR).toISOString().slice(0, 10));
const dayKey = (at: Date) => dateOnly(at).toISOString().slice(0, 10);
const ddmmyyyy = (s: string) => {
  const [d, m, y] = s.split('/').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
const splitName = (full: string) => {
  const parts = full.split(' ');
  return { first: parts.pop()!, last: parts.join(' ') };
};
function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`Thiếu ${what}`);
  return value;
}

// ─── Kho dòng chờ chèn ───

/** Thứ tự chèn theo khoá ngoại; tên là delegate của Prisma. */
const INSERT_ORDER = [
  'brand',
  'category',
  'supplier',
  'product',
  'productAttribute',
  'productItem',
  'productItemDetail',
  'productItemSupplier',
  'comboComponent',
  'productItemPriceChange',
  'customer',
  'storageLayout',
  'rackTemplate',
  'storageNode',
  'skuPlacement',
  'promotion',
  'promotionBranch',
  'voucher',
  'order',
  'orderItem',
  'orderAppliedPromotion',
  'promotionLog',
  'voucherCode',
  'orderItemCustomization',
  'orderItemSpec',
  'productionRequest',
  'productionRequestItem',
  'stockMovementRequest',
  'stockMovementRequestItem',
  'productionDelivery',
  'productionDeliveryItem',
  'inventoryLot',
  'inventory',
  'fulfillment',
  'fulfillmentItem',
  'fulfillmentPackage',
  'shipment',
  'shipmentEvent',
  'orderReturn',
  'orderReturnItem',
  'payment',
  'sepayTransaction',
  'cashDrawerSession',
  'cashDrawerShiftLog',
  'cashFlow',
  'supplierDebtEntry',
  'customerDebtEntry',
  'salesJournalEntry',
  'salesJournalLine',
  'invoice',
  'invoiceLine',
  'inventoryTransaction',
  'stockUnit',
  'stockUnitEvent',
  'stockMovementItemUnit',
  'orderEvent',
  'shiftTemplate',
  'workingScheduleSeries',
  'workingScheduleSeriesUser',
  'workingSchedule',
  'workingScheduleUser',
  'holiday',
  'notification',
  'ticket',
  'ticketMessage',
  'aIChatHistory',
  'auditLog',
] as const;

type Row = Record<string, any>;
const rows: Record<string, Row[]> = {};
/** Ghi nhớ một dòng để chèn sau; trả lại chính object để còn sửa tiếp. */
function add<T extends Row>(table: (typeof INSERT_ORDER)[number], row: T): T {
  (rows[table] ??= []).push(row);
  return row;
}

/** Sự kiện theo thời gian; chạy tuần tự để số dư và FIFO đúng. */
const timeline: { at: Date; run: (at: Date) => void }[] = [];
const on = (at: Date, run: (at: Date) => void) => timeline.push({ at, run });

// ─── Trạng thái mô phỏng ───

interface Sku {
  key: string;
  id: string;
  code: string;
  name: string;
  label: string;
  price: number;
  cost: number;
  made: boolean;
  brand: string;
  productId: string;
  serial: boolean;
  unitSeq: number;
  /** Tên hiển thị của SKU. */
  title: string;
}
interface Person {
  key: string;
  id: string;
  name: string;
  role: string;
  place: string;
  systemRole: string;
  phone: string;
  email: string;
  hired: string;
}
interface Unit extends Row {
  id: string;
  lotId: string;
  locationId: string | null;
  status: string;
  isSellable: boolean;
  orderItemId: string | null;
  storageNodeId: string | null;
}
interface Lot extends Row {
  id: string;
  locationId: string;
  productItemId: string;
  unitCost: number;
  remainingQuantity: number;
  receivedAt: Date;
  isSellable: boolean;
}

let tenantId = '';
const people: Record<string, Person> = {};
const skus: Record<string, Sku> = {};
const skuById = new Map<string, Sku>();
/** 'HN' | 'BD' | 'CS1' | 'CS2' → id địa điểm */
const places: Record<string, string> = {};
const lots: Lot[] = [];
const units: Unit[] = [];
const inventories = new Map<string, Row>();
const suppliers: Record<string, { id: string; debt: number; name: string }> =
  {};

function inventoryOf(locationId: string, productItemId: string, at: Date) {
  const key = `${locationId}|${productItemId}`;
  let inv = inventories.get(key);
  if (!inv) {
    inv = add('inventory', {
      id: uid(),
      tenantId,
      locationId,
      productItemId,
      stock: 0,
      lockedStock: 0,
      minStock: 0,
      createdAt: at,
      updatedAt: at,
    });
    inventories.set(key, inv);
  }
  inv.updatedAt = at;
  return inv;
}

interface Ledger {
  type: string;
  refType: string;
  refId: string;
  by: string | null;
  orderItemId?: string | null;
  note?: string;
}

function writeLedger(
  lot: Lot,
  qty: number,
  balance: number,
  l: Ledger,
  at: Date,
) {
  add('inventoryTransaction', {
    id: uid(),
    tenantId,
    locationId: lot.locationId,
    productItemId: lot.productItemId,
    type: l.type,
    quantity: qty,
    balanceAfter: balance,
    unitCost: lot.unitCost,
    referenceType: l.refType,
    referenceId: l.refId,
    note: l.note ?? null,
    createdById: l.by,
    createdAt: at,
    lotId: lot.id,
    orderItemId: l.orderItemId ?? null,
  });
}

function unitEvent(
  unit: Unit,
  type: string,
  toStatus: string,
  at: Date,
  extra: Row = {},
) {
  add('stockUnitEvent', {
    id: uid(),
    tenantId,
    unitId: unit.id,
    type,
    fromStatus: extra.fromStatus ?? unit.status,
    toStatus,
    fromLocationId: extra.fromLocationId ?? unit.locationId,
    toLocationId: extra.toLocationId ?? null,
    fromStorageNodeId: extra.fromStorageNodeId ?? null,
    toStorageNodeId: extra.toStorageNodeId ?? null,
    referenceType: extra.refType ?? null,
    referenceId: extra.refId ?? null,
    orderItemId: extra.orderItemId ?? null,
    autoAssigned: extra.auto ?? true,
    actorId: extra.by ?? null,
    createdAt: at,
  });
}

/** Mở lô mới (nhập, tách, hoàn) và cộng tồn nếu lô bán được. */
function openLot(
  input: {
    locationId: string;
    sku: Sku;
    quantity: number;
    sourceType: string;
    supplierId?: string | null;
    importItemId?: string | null;
    prItemId?: string | null;
    orderItemId?: string | null;
    parent?: Lot;
    unitCost?: number;
    sellable?: boolean;
    ledger: Ledger;
  },
  at: Date,
): Lot {
  const sellable = input.sellable ?? true;
  const inv = inventoryOf(input.locationId, input.sku.id, at);
  if (sellable) inv.stock += input.quantity;
  const lot: Lot = add('inventoryLot', {
    id: uid(),
    tenantId,
    locationId: input.locationId,
    productItemId: input.sku.id,
    sourceType: input.parent?.sourceType ?? input.sourceType,
    supplierId: input.parent?.supplierId ?? input.supplierId ?? null,
    importItemId: input.parent?.importItemId ?? input.importItemId ?? null,
    productionRequestItemId:
      input.parent?.productionRequestItemId ?? input.prItemId ?? null,
    orderItemId: input.orderItemId ?? null,
    parentLotId: input.parent?.id ?? null,
    unitCost: input.unitCost ?? input.parent?.unitCost ?? input.sku.cost,
    receivedQuantity: input.quantity,
    remainingQuantity: input.quantity,
    receivedAt: input.parent?.receivedAt ?? at,
    isSellable: sellable,
    createdAt: at,
    updatedAt: at,
  });
  lots.push(lot);
  writeLedger(lot, input.quantity, inv.stock, input.ledger, at);
  return lot;
}

/** Sinh serial cho một lô vừa mở. */
function mint(
  sku: Sku,
  lot: Lot,
  quantity: number,
  type: string,
  ref: { refType: string; refId: string; by: string },
  at: Date,
) {
  for (let i = 0; i < quantity; i++) {
    const unitNo = ++sku.unitSeq;
    const unit: Unit = add('stockUnit', {
      id: uid(),
      tenantId,
      productItemId: sku.id,
      serialCode: `${sku.key}-U${unitNo}`,
      serialSource: 'GENERATED',
      unitNo,
      lotId: lot.id,
      locationId: lot.locationId,
      storageNodeId: null,
      status: 'IN_STOCK',
      isSellable: lot.isSellable,
      orderItemId: null,
      transferCount: 0,
      receivedAt: at,
      lastMovedAt: at,
      createdAt: at,
      updatedAt: at,
    });
    units.push(unit);
    unitEvent(unit, type, 'IN_STOCK', at, {
      ...ref,
      fromStatus: null,
      fromLocationId: null,
      toLocationId: lot.locationId,
    });
  }
}

/** Chọn chiếc đang trên kệ, cũ nhất trước. */
function takeUnits(
  sku: Sku,
  locationId: string,
  quantity: number,
  match: (u: Unit) => boolean = (u) => u.status === 'IN_STOCK' && u.isSellable,
): Unit[] {
  const found = units
    .filter(
      (u) =>
        u.productItemId === sku.id && u.locationId === locationId && match(u),
    )
    .slice(0, quantity);
  if (found.length < quantity) {
    throw new Error(
      `Hết serial ${sku.key}: cần ${quantity}, còn ${found.length}`,
    );
  }
  return found;
}

/** Rút hàng khỏi tồn theo FIFO (hoặc đúng lô của các chiếc đã chọn); trả các lát lô đã rút. */
function draw(
  sku: Sku,
  locationId: string,
  quantity: number,
  ledger: Ledger,
  at: Date,
  pinned?: Unit[],
): { lot: Lot; qty: number }[] {
  const inv = inventoryOf(locationId, sku.id, at);
  if (inv.stock < quantity) {
    throw new Error(`Hết tồn ${sku.key}: cần ${quantity}, còn ${inv.stock}`);
  }
  const slices: { lot: Lot; qty: number }[] = [];
  if (pinned) {
    for (const unit of pinned) {
      const lot = must(
        lots.find((l) => l.id === unit.lotId),
        'lô của serial',
      );
      const same = slices.find((s) => s.lot === lot);
      if (same) same.qty++;
      else slices.push({ lot, qty: 1 });
    }
  } else {
    let rest = quantity;
    const open = lots
      .filter(
        (l) =>
          l.locationId === locationId &&
          l.productItemId === sku.id &&
          l.isSellable &&
          l.remainingQuantity > 0,
      )
      .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    for (const lot of open) {
      if (rest === 0) break;
      const take = Math.min(rest, lot.remainingQuantity);
      slices.push({ lot, qty: take });
      rest -= take;
    }
    if (rest > 0) throw new Error(`Lô không đủ cho ${sku.key}`);
  }
  for (const s of slices) {
    s.lot.remainingQuantity -= s.qty;
    s.lot.updatedAt = at;
    inv.stock -= s.qty;
    writeLedger(s.lot, -s.qty, inv.stock, ledger, at);
  }
  return slices;
}

// ─── Sổ tiền ───

const cashFlows: Row[] = [];
function cashFlow(
  input: Row & { category: string; amount: number; createdAt: Date },
) {
  const income = [
    'ORDER_PAYMENT',
    'UNALLOCATED_RECEIPT',
    'FUND_TRANSFER_IN',
    'DRAWER_SURPLUS',
  ].includes(input.category);
  const row = add('cashFlow', {
    id: uid(),
    tenantId,
    flowType: income ? 'INCOME' : 'EXPENSE',
    updatedAt: input.createdAt,
    ...input,
  });
  cashFlows.push(row);
  return row;
}

function sepayRow(input: Row & { amount: number; createdAt: Date }): Row {
  const sepayId = `SP${hex(12)}`;
  return add('sepayTransaction', {
    id: uid(),
    tenantId,
    sepayTransactionId: sepayId,
    dedupeKey: `id:${sepayId}`,
    accountNumber: BANK_ACCOUNT,
    bankReferenceCode: `FT26${hex(10)}`,
    transactionDate: new Date(input.createdAt.getTime() + 7 * HOUR)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' '),
    excessAmount: 0,
    ...input,
  });
}

// ═══════════════════════ A. Nền shop ═══════════════════════

const ROLE_GRANTS: Record<string, Record<string, string>> = {
  'Chăm sóc khách hàng': {
    cash_drawers: 'finalize open read report',
    customers: 'update',
    holidays: 'read',
    inventory: 'read',
    orders: 'create pay_offline read view_all',
    promotions: 'apply calculate read',
    returns: 'cancel create inspect read',
    schedules: 'read',
  },
  'Kế toán': {
    cash_drawers: 'finalize open read report',
    cash_flows: 'read',
    holidays: 'read',
    inventory: 'read',
    orders: 'confirm_cash read view_all',
    reports:
      'cashflow dashboard debts inventory_movement sales_journal staff statistics summary unreconciled',
    schedules: 'read',
    suppliers: 'pay_debt read',
  },
  'Nhân viên bán hàng': {
    cash_drawers: 'finalize open read report',
    customers: 'update',
    holidays: 'read',
    inventory: 'read',
    orders: 'create read update',
    production: 'receive',
    production_requests: 'read',
    promotions: 'apply calculate read',
    returns: 'create read',
    schedules: 'read',
    shipments: 'deliver',
    tickets: 'create read',
  },
  'Nhân viên giao hàng': {
    holidays: 'read',
    inventory: 'read',
    schedules: 'read',
    shipments: 'deliver',
    tickets: 'create read',
  },
  'Nhân viên xưởng': {
    holidays: 'read',
    inventory: 'read',
    production_requests: 'read',
    schedules: 'read',
  },
  'Quản lý': {
    branches: 'assign_manager create delete read update',
    cash_drawers: 'finalize open read report',
    cash_flows: 'read',
    customers: 'update',
    holidays: 'read',
    inventory: 'manage_damaged read',
    orders: 'confirm_cash create pack pay_offline read ship update',
    production: 'receive',
    production_requests: 'create delete read update',
    promotions: 'apply calculate read',
    reports:
      'cashflow dashboard debts inventory_movement sales_journal staff statistics summary unreconciled',
    returns: 'cancel create inspect read',
    schedules: 'read read_all readBR readWH',
    shipments: 'create deliver read update',
    stock_movement: 'approve cancel create read receive update',
    stock_units: 'move read',
    suppliers: 'create delete read update',
    users: 'read',
    warehouse_layout: 'read',
    warehouses: 'assign_manager create delete read update',
  },
  'Thủ kho': {
    holidays: 'read',
    inventory: 'create delete read update',
    orders: 'pack read ship view_all',
    production: 'receive',
    production_requests: 'create delete read update',
    reports: 'debts inventory_movement',
    returns: 'cancel inspect read',
    schedules: 'read',
    shipments: 'create read update',
    stock_movement: 'approve cancel create read receive update',
    stock_units: 'move read',
    suppliers: 'create read update',
    warehouse_layout: 'read',
  },
};

const LOCATIONS = [
  {
    key: 'CS1',
    type: 'BRANCH',
    name: 'Cơ sở 1',
    address: '16B20 ngõ 1 phố Nghĩa Tân, phường Nghĩa Đô, TP Hà Nội',
    phone: '033.7481.666',
    manager: 'qlHN',
    source: 'HN',
  },
  {
    key: 'CS2',
    type: 'BRANCH',
    name: 'Cơ sở 2',
    address: 'Số 3B hẻm 152/54 Lạc Long Quân, phường Bình Thới, TP Hồ Chí Minh',
    phone: '0588.917.888',
    manager: 'qlHCM',
    source: 'BD',
  },
  {
    key: 'HN',
    type: 'WAREHOUSE',
    name: 'Kho Hà Nội',
    address: 'Lô B2, Cụm công nghiệp Lai Xá, xã Hoài Đức, TP Hà Nội',
    phone: '0243.765.2188',
    manager: 'khoHN',
    source: null,
  },
  {
    key: 'BD',
    type: 'WAREHOUSE',
    name: 'Kho Bình Dương',
    address: 'Số 27 đường DT743, phường Dĩ An, Bình Dương',
    phone: '0274.379.5566',
    manager: 'khoBD',
    source: null,
  },
];
const PLACE_OF_STAFF: Record<string, string> = {
  'Cơ sở 1': 'CS1',
  'Cơ sở 2': 'CS2',
  'Kho Hà Nội': 'HN',
  'Kho Bình Dương': 'BD',
};

/** Tenant, địa điểm, vai trò, nhân viên: chèn ngay vì có khoá ngoại vòng. */
async function setupShop(tx: Prisma.TransactionClient) {
  const opened = vn('20/05', 9, 0, 2026);
  tenantId = uid();
  await tx.tenant.create({
    data: {
      id: tenantId,
      name: 'Nội thất IGM',
      phoneNumber: OWNER_PHONE,
      mainAddress: LOCATIONS[0].address,
      taxNumber: '0109874521',
      bankingAccountNumber: BANK_ACCOUNT,
      bankingBankName: 'Vietcombank',
      bankingAccountName: 'VU VAN HUY',
      bankingSepayWebhookApiKey: SEPAY_KEY,
      bankingSepayLinkedAt: vn('26/05', 10),
      invoiceAutoIssueOn: null,
      createdAt: opened,
    },
  });

  for (const l of LOCATIONS) places[l.key] = uid();
  // Kho trước để chi nhánh trỏ được kho xuất mặc định.
  const ordered = [...LOCATIONS].sort((a) => (a.type === 'WAREHOUSE' ? -1 : 1));
  for (const l of ordered) {
    const id = places[l.key];
    await tx.location.create({
      data: {
        id,
        tenantId,
        name: l.name,
        type: l.type,
        address: l.address,
        phoneNumber: [l.phone],
        email: `${slug(l.name)}.igm@yopmail.com`,
        defaultFulfillmentLocationId: l.source ? places[l.source] : null,
        createdAt: opened,
      },
    });
    const data = { id, tenantId, locationId: id };
    if (l.type === 'BRANCH') await tx.branch.create({ data });
    else await tx.warehouse.create({ data });
  }

  const workshop = { id: uid(), debt: 0, name: 'Xưởng mộc IGM Hoài Đức' };
  suppliers.IGM = workshop;
  await tx.supplier.create({
    data: {
      id: workshop.id,
      tenantId,
      supplierName: workshop.name,
      type: 'WORKSHOP',
      contactName: 'Đinh Công Sơn',
      phoneNumber: '0986342715',
      email: 'xuongmocigm@yopmail.com',
      address: 'Thôn Yên Vĩnh, xã Hoài Đức, TP Hà Nội',
      createdAt: opened,
    },
  });

  const roleIds: Record<string, string> = {};
  for (const [name, grants] of Object.entries(ROLE_GRANTS)) {
    roleIds[name] = uid();
    await tx.role.create({
      data: {
        id: roleIds[name],
        tenantId,
        name,
        createdAt: opened,
        permissions: {
          create: Object.entries(grants).flatMap(([resource, actions]) =>
            actions.split(' ').map((action) => ({ resource, action })),
          ),
        },
      },
    });
  }

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  // Số CCCD sinh đúng công thức của tài liệu: mã tỉnh + giới/thế kỷ + năm sinh + 6 số.
  const province: Record<string, string> = { HN: '001', HCM: '079', BD: '074' };
  let cccdSeq = 1837;
  for (const [
    key,
    name,
    gender,
    dob,
    phone,
    role,
    place,
    prov,
    hired,
  ] of STAFF) {
    const year = Number(dob.slice(6));
    const g = (year < 2000 ? 0 : 2) + (gender === 'Nữ' ? 1 : 0);
    cccdSeq += 4729;
    const cccd =
      province[prov] +
      g +
      String(year).slice(2) +
      String(cccdSeq % 1000000).padStart(6, '0');
    const isOwner = key === 'huy';
    const person: Person = {
      key,
      id: uid(),
      name,
      role,
      place: PLACE_OF_STAFF[place] ?? '',
      systemRole: isOwner ? 'TENANT_OWNER' : 'STAFF',
      phone,
      email: `${slug(name)}@yopmail.com`,
      hired,
    };
    people[key] = person;
    const { first, last } = splitName(name);
    const created = isOwner ? opened : ddmmyyyy(hired);
    await tx.user.create({
      data: {
        id: person.id,
        tenantId,
        email: person.email,
        emailVerifiedAt: created,
        password: passwordHash,
        phoneNumber: phone,
        systemRole: person.systemRole,
        roleId: isOwner ? null : roleIds[role],
        createdById: isOwner ? null : people.huy.id,
        hireDate: isOwner ? null : ddmmyyyy(hired),
        locationId: person.place ? places[person.place] : null,
        workshopId: key === 'xuong' ? workshop.id : null,
        lastLogin: vn('20/12', 8, Math.floor(rand() * 59)),
        profileFirstName: first,
        profileLastName: last,
        profileDob: ddmmyyyy(dob),
        profileIdentificationId: cccd,
        profileTaxNumber: `8${cccd.slice(3)}`,
        profileAddress:
          prov === 'HN'
            ? 'Phường Nghĩa Đô, TP Hà Nội'
            : prov === 'HCM'
              ? 'Phường Bình Thới, TP Hồ Chí Minh'
              : 'Phường Dĩ An, Bình Dương',
        profileGender: gender === 'Nữ' ? 'FEMALE' : 'MALE',
        createdAt: created,
      },
    });
  }
  await tx.tenant.update({
    where: { id: tenantId },
    data: { tenantOwnerId: people.huy.id },
  });
  for (const l of LOCATIONS) {
    await tx.location.update({
      where: { id: places[l.key] },
      data: { managerId: people[l.manager].id },
    });
  }
  await seedSubscription(tx);
}

/** Trial → Pro Năm, hoá đơn gói đã trả và giao dịch SePay nền tảng (màn admin). */
async function seedSubscription(tx: Prisma.TransactionClient) {
  const trial = await tx.plan.findUniqueOrThrow({
    where: { planCode: 'TRIAL' },
  });
  const pro = await tx.plan.findUniqueOrThrow({
    where: { planCode: 'PRO_YEARLY' },
  });
  const trialAt = vn('20/05', 9, 10);
  const paidAt = vn('25/05', 14, 22);
  const endAt = vn('25/05', 14, 22, 2027);
  const subscription = await tx.subscription.create({
    data: {
      tenantId,
      planId: pro.id,
      status: 'ACTIVE',
      startDate: paidAt,
      endDate: endAt,
      trialEndDate: vn('27/05', 9, 10),
      autoRenew: true,
      quotaSnapshotMaxBranches: -1,
      quotaSnapshotMaxWarehouses: -1,
      quotaSnapshotMaxUsers: -1,
      quotaSnapshotMaxProducts: -1,
      createdAt: trialAt,
      historyLogs: {
        create: [
          {
            event: 'CREATED',
            toPlanId: trial.id,
            changedAt: trialAt,
            changedById: people.huy.id,
            note: 'Đăng ký dùng thử',
          },
          {
            event: 'UPGRADED',
            fromPlanId: trial.id,
            toPlanId: pro.id,
            changedAt: paidAt,
            note: 'Thanh toán qua SePay',
          },
        ],
      },
    },
  });
  const reference = `IKMS${hex(10)}`;
  const invoice = await tx.subscriptionInvoice.create({
    data: {
      subscriptionId: subscription.id,
      tenantId,
      planId: pro.id,
      amount: pro.price,
      status: 'PAID',
      billingPeriodStart: paidAt,
      billingPeriodEnd: endAt,
      paidAt,
      paymentReference: reference,
      paymentMethod: 'SEPAY',
      transactionRef: `FT26${hex(10)}`,
      amountReceived: pro.price,
      createdAt: plus(paidAt, -6),
    },
  });
  await tx.platformSepayTransaction.createMany({
    data: [
      {
        dedupeKey: `id:PF${hex(10)}`,
        accountNumber: 'IKIOT-PLATFORM',
        content: `${reference} thanh toan goi Pro nam`,
        amount: pro.price,
        outcome: 'ACTIVATED',
        paymentReference: reference,
        subscriptionInvoiceId: invoice.id,
        tenantId,
        createdAt: paidAt,
      },
      {
        dedupeKey: `id:PF${hex(10)}`,
        accountNumber: 'IKIOT-PLATFORM',
        content: 'chuyen tien goi dich vu',
        amount: 299000,
        outcome: 'NO_REFERENCE',
        createdAt: vn('02/12', 11, 5),
      },
    ],
  });
  await tx.tenantBankingChange.create({
    data: {
      tenantId,
      changedById: people.huy.id,
      source: 'OWNER',
      changes: {
        bankingAccountNumber: { from: null, to: BANK_ACCOUNT },
        bankingBankName: { from: null, to: 'Vietcombank' },
      },
      createdAt: vn('26/05', 10),
    },
  });
}

// ═══════════════════════ B. Danh mục ═══════════════════════

const SUPPLIER_DEFS = [
  [
    'IKEA',
    'IKEA Việt Nam (đại lý phân phối)',
    'Trần Thu Uyên',
    '0283.910.2468',
    'Số 45 Võ Văn Kiệt, TP Hồ Chí Minh',
  ],
  [
    'Sihoo',
    'Sihoo Việt Nam',
    'Lưu Quang Đại',
    '0243.556.7812',
    'Số 18 Tố Hữu, TP Hà Nội',
  ],
  [
    'Herman Miller',
    'Herman Miller - đại lý Workspace VN',
    'Ngô Bảo Trân',
    '0283.822.9631',
    'Số 72 Lê Thánh Tôn, TP Hồ Chí Minh',
  ],
];
const MATERIAL: Record<string, string> = {
  IGM: 'Gỗ MDF cốt Nâu/cốt Xanh phủ Melamine',
  IKEA: 'Ván dăm, ván sợi, sơn acrylic, viền nhựa',
  Sihoo: 'Lưng và đệm lưới, tay ghế bọc PU mềm',
  'Herman Miller': 'Khung nhôm đúc, lưới 8Z Pellicle',
};
const IKEA_SIZE: Record<string, string> = {
  BILLY: '80 x 28 x 202 cm',
  KLX77: '77 x 39 x 147 cm',
  KLX147: '147 x 39 x 147 cm',
  ALEX: '36 x 58 x 70 cm',
  MK73: '73 x 50 x 75 cm',
  MK105: '105 x 50 x 75 cm',
  MK142: '142 x 50 x 75 cm',
  MALM: '151 x 65 x 73 cm',
  ADILS: '140 x 60 x 73 cm',
  OLOV: '140 x 60 x 63-93 cm',
  C300: 'Tiêu chuẩn',
  AERON: 'Size B',
};

function seedCatalog() {
  const at = vn('22/05', 9);
  const owner = people.huy.id;
  const categories: Record<string, string> = {};
  const brands: Record<string, string> = {};
  const category = (name: string) =>
    (categories[name] ??= add('category', {
      id: uid(),
      tenantId,
      name,
      createdAt: at,
    }).id);
  const brand = (name: string) =>
    (brands[name] ??= add('brand', {
      id: uid(),
      tenantId,
      name,
      createdAt: at,
    }).id);

  for (const [key, name, contact, phone, address] of SUPPLIER_DEFS) {
    suppliers[key] = { id: uid(), debt: 0, name };
    add('supplier', {
      id: suppliers[key].id,
      tenantId,
      supplierName: name,
      type: 'GOODS',
      contactName: contact,
      phoneNumber: phone,
      email: `${slug(key)}.ncc@yopmail.com`,
      address,
      creditLimit: 0,
      createdAt: at,
    });
  }

  let codeSeq = 0;
  const priceChange = (id: string, field: string, value: number) =>
    add('productItemPriceChange', {
      id: uid(),
      tenantId,
      productItemId: id,
      field,
      fromValue: null,
      toValue: value,
      changedById: owner,
      createdAt: at,
    });
  const newItem = (row: Row) => {
    const productCode = `SP${String(++codeSeq).padStart(6, '0')}`;
    add('productItem', { tenantId, productCode, createdAt: at, ...row });
    priceChange(row.id, 'RETAIL_PRICE', row.retailPrice);
    priceChange(row.id, 'COST_PRICE', row.costPrice);
  };

  for (const [
    code,
    name,
    categoryName,
    brandName,
    made,
    variants,
  ] of PRODUCTS) {
    const productId = uid();
    add('product', {
      id: productId,
      tenantId,
      name,
      categoryId: category(categoryName),
      categoryName,
      brandId: brand(brandName),
      isManufacturable: made === 1,
      productType: 'PRODUCT',
      createdAt: at,
    });
    const attribute = (attrName: string, position: number) =>
      add('productAttribute', {
        id: uid(),
        tenantId,
        productId,
        name: attrName,
        position,
        createdAt: at,
      }).id;
    const attrs = [
      ['Kích thước', attribute('Kích thước', 0)],
      ['Màu sắc', attribute('Màu sắc', 1)],
      ['Chất liệu', attribute('Chất liệu', 2)],
    ];
    for (const [suffix, rawLabel, price] of variants) {
      const key = `${code}-${suffix}`;
      const label = rawLabel.replace(' †', '');
      const parts = label.split(' · ');
      const size = parts.length === 2 ? parts[0] : IKEA_SIZE[code];
      const color = parts.length === 2 ? parts[1] : label;
      const cost = Math.round((price * (made ? 0.6 : 0.72)) / 10000) * 10000;
      const sku: Sku = {
        key,
        id: uid(),
        code,
        name,
        label,
        price,
        cost,
        made: made === 1,
        brand: brandName,
        productId,
        serial: made !== 1,
        unitSeq: 0,
        title: `${name} - ${label}`,
      };
      skus[key] = sku;
      skuById.set(sku.id, sku);
      const length = Number(/(\d+)/.exec(IKEA_SIZE[code] ?? '')?.[1] ?? 120);
      newItem({
        id: sku.id,
        productId,
        productName: sku.title,
        sku: key,
        barcode: `893${String(1000000000 + codeSeq * 7919).slice(0, 10)}`,
        description: `${name}, ${label}. Chất liệu: ${MATERIAL[brandName]}.`,
        retailPrice: price,
        costPrice: cost,
        warrantyPeriod: made ? '12 tháng' : '24 tháng',
        itemType: 'PRODUCT',
        allowCustomization: made === 1,
        customLeadTimeDays: made ? 10 : null,
        lengthCm: length,
        widthCm: 60,
        heightCm: 75,
        weightKg: made ? 32 : 22,
        trackingMode: sku.serial ? 'SERIAL' : 'NONE',
      });
      [size, color, MATERIAL[brandName]].forEach((value, i) =>
        add('productItemDetail', {
          id: uid(),
          productItemId: sku.id,
          attributeId: attrs[i][1],
          name: attrs[i][0],
          value,
          position: i,
        }),
      );
      add('productItemSupplier', {
        productItemId: sku.id,
        supplierId: suppliers[made ? 'IGM' : brandName].id,
        leadTimeDays: made ? 10 : 7,
      });
    }
  }

  for (const [code, [name, price, parts]] of Object.entries(COMBOS)) {
    const productId = uid();
    const id = uid();
    const cost = parts.reduce((n, [k, q]) => n + skus[k].cost * q, 0);
    add('product', {
      id: productId,
      tenantId,
      name,
      categoryId: category('Combo'),
      categoryName: 'Combo',
      brandId: brand('IGM'),
      productType: 'COMBO',
      createdAt: at,
    });
    newItem({
      id,
      productId,
      productName: name,
      sku: code,
      retailPrice: price,
      costPrice: cost,
      itemType: 'COMBO',
    });
    skus[code] = {
      key: code,
      id,
      code,
      name,
      label: '',
      price,
      cost,
      made: false,
      brand: 'IGM',
      productId,
      serial: false,
      unitSeq: 0,
      title: name,
    };
    skuById.set(id, skus[code]);
    for (const [k, quantity] of parts) {
      add('comboComponent', {
        comboItemId: id,
        componentItemId: skus[k].id,
        quantity,
      });
    }
  }
}

interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  row: Row;
}
const customers: Customer[] = [];
let walkIn: Row;

function seedCustomers() {
  const prefixes = [
    '098',
    '097',
    '096',
    '086',
    '090',
    '093',
    '070',
    '077',
    '033',
    '035',
    '038',
    '039',
    '088',
    '091',
    '056',
  ];
  const streets = [
    'Trần Phú',
    'Lê Lợi',
    'Nguyễn Trãi',
    'Quang Trung',
    'Phan Chu Trinh',
  ];
  CUSTOMERS_RAW.forEach((raw, i) => {
    const [name, gender, year, prov, district] = raw.split('|');
    const dd = ((i * 7) % 27) + 1;
    const mm = ((i * 5) % 12) + 1;
    const phone =
      prefixes[i % prefixes.length] +
      String(1000000 + ((i * 739391 + 215473) % 8999999)).slice(0, 7);
    const city =
      prov === 'HN'
        ? 'Hà Nội'
        : prov === 'HCM'
          ? 'TP. Hồ Chí Minh'
          : 'Bình Dương';
    const address = `Số ${((i * 13) % 180) + 2} đường ${streets[i % 5]}, ${district}, ${city}`;
    const row = add('customer', {
      id: uid(),
      tenantId,
      customerCode: `KH${String(i + 1).padStart(6, '0')}`,
      name,
      phone,
      email: `${slug(name)}@yopmail.com`,
      gender: gender === 'Nữ' ? 'FEMALE' : 'MALE',
      address,
      region: city,
      dob: new Date(Date.UTC(Number(year), mm - 1, dd)),
      outstandingDebt: 0,
      creditLimit: 0,
      marketingConsentEmail: i % 2 === 0,
      marketingConsentZalo: i % 3 === 0,
      createdAt: vn(i < 30 ? '28/05' : '15/09', 10, i),
    });
    customers.push({ id: row.id, name, phone, address, row });
  });
  walkIn = add('customer', {
    id: uid(),
    tenantId,
    customerCode: 'KH_VANGLAI',
    name: 'Khách vãng lai',
    outstandingDebt: 0,
    createdAt: vn('28/05', 9),
  });
}

interface Promo {
  id: string;
  name: string;
  percent: number;
  cap: number;
  used: number;
  voucherId: string;
  prefix: string;
  row: Row;
}
const promos: Record<string, Promo> = {};

function seedPromotions() {
  const def = (
    key: string,
    name: string,
    from: string,
    to: string,
    type: string,
    value: number,
    cap: number | null,
    min: number,
    status: string,
    prefix: string | null,
  ) => {
    const row = add('promotion', {
      id: uid(),
      tenantId,
      promoName: name,
      description: `${name} áp dụng toàn hệ thống IGM`,
      discountType: type,
      discountValue: value,
      maxDiscountAmount: cap,
      minOrderValue: min,
      applicableRuleType: 'all',
      startDate: vn(from, 0),
      endDate: vn(to, 23, 59),
      stackable: false,
      usedCount: 0,
      status,
      createdAt: plus(vn(from, 0), -3 * 24 * 60),
    });
    let voucherId = '';
    if (prefix) {
      voucherId = add('voucher', {
        id: uid(),
        tenantId,
        promotionId: row.id,
        name: `Voucher ${name}`,
        codePrefix: prefix,
        status: 'ACTIVE',
        createdAt: row.createdAt,
      }).id;
    }
    promos[key] = {
      id: row.id,
      name,
      percent: value,
      cap: cap ?? 0,
      used: 0,
      voucherId,
      prefix: prefix ?? '',
      row,
    };
  };
  def(
    'KM 2/9',
    'Mừng Quốc khánh 2/9',
    '01/09',
    '30/09',
    'PERCENT',
    9,
    2000000,
    0,
    'ACTIVE',
    'QK29',
  );
  def(
    'KM Noel',
    'Giáng sinh - Noel',
    '01/12',
    '31/12',
    'PERCENT',
    10,
    3000000,
    0,
    'ACTIVE',
    'NOEL26',
  );
  def(
    'old',
    'Tri ân khách cũ',
    '01/07',
    '31/07',
    'FIXED_AMOUNT',
    200000,
    null,
    3000000,
    'INACTIVE',
    null,
  );
}

// ═══════════════════════ C. Đơn hàng (định nghĩa) ═══════════════════════

interface OrderDef {
  no: string;
  date: string;
  branch: 'CS1' | 'CS2';
  wh: 'HN' | 'BD';
  type: 'M' | 'P';
  customer: number;
  lines: { key: string; qty: number }[];
  status: string;
  pay: string;
  deposit: number;
  note: string;
}

function parseOrders(): OrderDef[] {
  const key = (d: string) => d.slice(3, 5) + d.slice(0, 2);
  return ORDERS.map((raw) => {
    const [date, cs, type, cust, items, status, pay, dep, note] =
      raw.split('|');
    return {
      no: '',
      date,
      branch: cs === '2' ? ('CS1' as const) : ('CS2' as const),
      wh: cs === '2' ? ('HN' as const) : ('BD' as const),
      type: type as 'M' | 'P',
      customer: Number(cust),
      lines: items.split(',').map((x) => {
        const [k, q] = x.split('*');
        return { key: k, qty: Number(q) };
      }),
      status,
      pay,
      deposit: Number(dep),
      note,
    };
  })
    .sort((a, b) => key(a.date).localeCompare(key(b.date)))
    .map((o, i) => ({ ...o, no: `DH${String(i + 1).padStart(2, '0')}` }));
}

/** SKU lá (hàng thật) và số lượng mà một dòng đơn tiêu thụ. */
const leavesOf = (line: { key: string; qty: number }): [string, number][] =>
  COMBOS[line.key]
    ? COMBOS[line.key][2].map(([k, q]) => [k, q * line.qty])
    : [[line.key, line.qty]];

// ═══════════════════════ D. Kế hoạch nhập hàng ═══════════════════════

type Place = 'HN' | 'BD' | 'CS1' | 'CS2';
interface Plan {
  sku: Sku;
  /** Tồn còn trên kệ ở mỗi kho theo tài liệu. */
  shelf: Record<'HN' | 'BD', number>;
  /** Số nhập vào mỗi kho (gồm phần sẽ chuyển cho chi nhánh). */
  intake: Record<'HN' | 'BD', number>;
  /** Số chuyển cho chi nhánh của kho đó. */
  toBranch: Record<'HN' | 'BD', number>;
}

/** Biến động tồn ngoài đơn hàng, đã biết trước, để số nhập bù cho đúng tồn cuối. */
const EXTRA = {
  adjust: [
    { sku: 'KLX77-TRANG', wh: 'HN', delta: -1 },
    { sku: 'BILLY-TRANG', wh: 'HN', delta: 1 },
  ],
  damaged: { sku: 'MK73-TRANG', wh: 'HN', mark: 2, repair: 1 },
  transit: { sku: 'MK105-TRANG', wh: 'HN', qty: 2 },
  partialReceipt: { sku: 'THK-14-TRANG', wh: 'BD', qty: 2 },
} as const;

function buildPlans(orders: OrderDef[]): Plan[] {
  const demand: Record<string, Partial<Record<Place, number>>> = {};
  const need = (sku: string, place: Place, qty: number) => {
    demand[sku] ??= {};
    demand[sku][place] = (demand[sku][place] ?? 0) + qty;
  };
  for (const o of orders) {
    if (o.status === 'HUY') continue;
    const place = o.type === 'P' ? o.branch : o.wh;
    for (const line of o.lines) {
      for (const [k, q] of leavesOf(line)) need(k, place, q);
    }
  }
  const keys = PRODUCTS.flatMap(([code, , , , , vs]) =>
    vs.map(([suffix]) => `${code}-${suffix}`),
  );
  return keys.map((key, i) => {
    const d = demand[key] ?? {};
    const buffer = { HN: 10 + ((i * 3) % 5), BD: 10 + ((i * 2 + 1) % 5) };
    const plan: Plan = {
      sku: skus[key],
      shelf: { ...buffer },
      intake: { HN: 0, BD: 0 },
      toBranch: { HN: (d.CS1 ?? 0) + 2, BD: (d.CS2 ?? 0) + 2 },
    };
    for (const wh of ['HN', 'BD'] as const) {
      let intake = buffer[wh] + (d[wh] ?? 0) + plan.toBranch[wh];
      // Đơn chưa đóng gói vẫn còn hàng trên kệ, hàng hoàn tốt quay lại kệ: nhập bớt đúng số đó.
      for (const o of orders) {
        if (o.wh !== wh || o.type !== 'M') continue;
        let back = 0;
        for (const line of o.lines) {
          for (const [k, q] of leavesOf(line)) if (k === key) back += q;
        }
        if (back === 0) continue;
        if (o.status === 'XN') intake -= back;
        if (o.status === 'TRA') {
          // Đơn DH 13/09 chỉ một chiếc còn tốt, một chiếc hỏng.
          intake -= o.note.includes('1 chiếc hỏng') ? 1 : back;
        }
      }
      for (const a of EXTRA.adjust) {
        if (a.sku === key && a.wh === wh) intake -= a.delta;
      }
      if (EXTRA.damaged.sku === key && EXTRA.damaged.wh === wh) {
        intake += EXTRA.damaged.mark - EXTRA.damaged.repair;
      }
      if (EXTRA.transit.sku === key && EXTRA.transit.wh === wh) {
        intake += EXTRA.transit.qty;
      }
      if (EXTRA.partialReceipt.sku === key && EXTRA.partialReceipt.wh === wh) {
        intake -= EXTRA.partialReceipt.qty;
      }
      plan.intake[wh] = intake;
    }
    return plan;
  });
}

// ═══════════════════════ E. Nhập, sản xuất, chuyển kho ═══════════════════════

let prSeq = 0;
let pgxSeq = 0;
const prCode = () => `YCSX${String(++prSeq).padStart(6, '0')}`;
const pgxCode = () => `PGX${String(++pgxSeq).padStart(6, '0')}`;

/** Ghi công nợ phát sinh khi nhận hàng của NCC / xưởng. */
function chargeSupplier(
  key: string,
  amount: number,
  ref: { type: string; id: string; code: string },
  by: string,
  at: Date,
) {
  const s = suppliers[key];
  s.debt += amount;
  add('supplierDebtEntry', {
    id: uid(),
    tenantId,
    supplierId: s.id,
    entryType: 'CHARGE',
    amount,
    balanceAfter: s.debt,
    referenceType: ref.type,
    referenceId: ref.id,
    referenceCode: ref.code,
    createdById: by,
    createdAt: at,
  });
}

/** Trả nợ NCC bằng chuyển khoản. */
function paySupplier(key: string, ratio: number, at: Date) {
  const s = suppliers[key];
  const amount =
    ratio === 1 ? s.debt : Math.floor((s.debt * ratio) / 100000) * 100000;
  if (amount <= 0) return;
  s.debt -= amount;
  const flow = cashFlow({
    category: 'SUPPLIER_PAYMENT',
    amount,
    paymentMethod: 'BANK_TRANSFER',
    fund: 'BANK',
    locationId: null,
    supplierId: s.id,
    createdById: people.kt.id,
    description: `Trả nợ ${s.name}`,
    createdAt: at,
  });
  add('supplierDebtEntry', {
    id: uid(),
    tenantId,
    supplierId: s.id,
    entryType: 'PAYMENT',
    amount: -amount,
    balanceAfter: s.debt,
    referenceType: 'CASH_FLOW',
    referenceId: flow.id,
    cashFlowId: flow.id,
    createdById: people.kt.id,
    createdAt: at,
  });
}

function movement(row: Row, at: Date) {
  return add('stockMovementRequest', {
    id: uid(),
    tenantId,
    totalPrice: 0,
    createdAt: at,
    updatedAt: at,
    ...row,
  });
}

const keeperOf = (wh: 'HN' | 'BD') => people[wh === 'HN' ? 'khoHN' : 'khoBD'];

/** Phiếu nhập NCC đã nhận: mỗi dòng một lô, hàng serial sinh mã; dòng có `defect` tách lô hỏng. */
function supplierImport(
  brandName: string,
  wh: 'HN' | 'BD',
  lines: { sku: Sku; qty: number; defect?: number }[],
  at: Date,
) {
  if (lines.length === 0) return;
  const by = keeperOf(wh).id;
  const total = lines.reduce(
    (n, l) => n + l.sku.cost * (l.qty + (l.defect ?? 0)),
    0,
  );
  const request = movement(
    {
      movementType: 'IMPORT',
      importSource: 'SUPPLIER',
      status: 'RECEIVED',
      fromSupplierId: suppliers[brandName].id,
      toLocationId: places[wh],
      createdById: by,
      receivedById: by,
      receivedAt: at,
      totalPrice: total,
      note: `Nhập hàng ${suppliers[brandName].name}`,
    },
    plus(at, -2 * 24 * 60),
  );
  for (const l of lines) {
    const item = add('stockMovementRequestItem', {
      id: uid(),
      requestId: request.id,
      productItemId: l.sku.id,
      quantity: l.qty + (l.defect ?? 0),
      receivedQuantity: l.qty + (l.defect ?? 0),
      defectQuantity: l.defect ?? 0,
      defectLocationId: l.defect ? places[wh] : null,
      importPrice: l.sku.cost,
    });
    const ref = { refType: 'STOCK_MOVEMENT', refId: request.id, by };
    for (const [qty, sellable] of [
      [l.qty, true],
      [l.defect ?? 0, false],
    ] as [number, boolean][]) {
      if (qty === 0) continue;
      const lot = openLot(
        {
          locationId: places[wh],
          sku: l.sku,
          quantity: qty,
          sourceType: 'SUPPLIER',
          supplierId: suppliers[brandName].id,
          importItemId: item.id,
          sellable,
          ledger: { ...ref, type: sellable ? 'IMPORT' : 'DEFECT' },
        },
        at,
      );
      if (l.sku.serial) mint(l.sku, lot, qty, 'RECEIVE', ref, at);
    }
  }
  chargeSupplier(
    brandName,
    total,
    { type: 'STOCK_MOVEMENT', id: request.id, code: `PN ${brandName}` },
    by,
    at,
  );
}

/** Một đợt sản xuất hoàn chỉnh: YCSX → xưởng nhận → phiếu giao → kho nhận. */
function workshopBatch(
  wh: 'HN' | 'BD',
  lines: { sku: Sku; qty: number }[],
  at: Date,
) {
  if (lines.length === 0) return;
  const by = keeperOf(wh).id;
  const sent = plus(at, -5 * 24 * 60);
  const request = add('productionRequest', {
    id: uid(),
    tenantId,
    code: prCode(),
    supplierId: suppliers.IGM.id,
    locationId: places[wh],
    status: 'COMPLETED',
    expectedReadyDate: dateOnly(at),
    sentAt: sent,
    createdById: by,
    statusUpdatedById: by,
    statusUpdatedAt: at,
    acceptedAt: plus(sent, 180),
    acceptedById: people.xuong.id,
    createdAt: plus(sent, -60),
    updatedAt: at,
  });
  const total = lines.reduce((n, l) => n + l.sku.cost * l.qty, 0);
  const receipt = movement(
    {
      movementType: 'IMPORT',
      importSource: 'WORKSHOP',
      status: 'RECEIVED',
      fromSupplierId: suppliers.IGM.id,
      toLocationId: places[wh],
      createdById: by,
      receivedById: by,
      receivedAt: at,
      totalPrice: total,
      note: `Nhận hàng xưởng theo ${request.code}`,
    },
    at,
  );
  const delivery = add('productionDelivery', {
    id: uid(),
    tenantId,
    code: pgxCode(),
    productionRequestId: request.id,
    status: 'RECEIVED',
    createdById: people.xuong.id,
    receivedById: by,
    receivedAt: at,
    stockMovementId: receipt.id,
    createdAt: plus(at, -24 * 60),
  });
  for (const l of lines) {
    const prItem = add('productionRequestItem', {
      id: uid(),
      productionRequestId: request.id,
      productItemId: l.sku.id,
      quantity: l.qty,
      receivedQuantity: l.qty,
    });
    add('productionDeliveryItem', {
      id: uid(),
      deliveryId: delivery.id,
      productionRequestItemId: prItem.id,
      quantity: l.qty,
      receivedQuantity: l.qty,
      defectQuantity: 0,
    });
    const item = add('stockMovementRequestItem', {
      id: uid(),
      requestId: receipt.id,
      productItemId: l.sku.id,
      quantity: l.qty,
      receivedQuantity: l.qty,
      productionRequestItemId: prItem.id,
      importPrice: l.sku.cost,
    });
    openLot(
      {
        locationId: places[wh],
        sku: l.sku,
        quantity: l.qty,
        sourceType: 'WORKSHOP',
        supplierId: suppliers.IGM.id,
        importItemId: item.id,
        prItemId: prItem.id,
        ledger: {
          type: 'IMPORT',
          refType: 'STOCK_MOVEMENT',
          refId: receipt.id,
          by,
        },
      },
      at,
    );
  }
  chargeSupplier(
    'IGM',
    total,
    { type: 'STOCK_MOVEMENT', id: receipt.id, code: request.code },
    by,
    at,
  );
}

/** Chuyển kho: xuất lúc `shipAt`; có `receiveAt` thì nơi nhận xác nhận, không thì đang đi đường. */
function transfer(
  from: Place,
  to: Place,
  lines: { sku: Sku; qty: number }[],
  shipAt: Date,
  receiveAt: Date | null,
  note: string,
) {
  const sender = keeperOf(from as 'HN' | 'BD').id;
  const receiver = people[to === 'CS1' ? 'qlHN' : 'qlHCM'].id;
  const request = movement(
    {
      movementType: 'EXPORT',
      status: receiveAt ? 'RECEIVED' : 'IN_TRANSIT',
      fromLocationId: places[from],
      toLocationId: places[to],
      createdById: sender,
      shippedById: sender,
      shippedAt: shipAt,
      receivedById: receiveAt ? receiver : null,
      receivedAt: receiveAt,
      totalPrice: lines.reduce((n, l) => n + l.sku.cost * l.qty, 0),
      note,
    },
    plus(shipAt, -24 * 60),
  );
  const moving = lines.map((l) => {
    const item = add('stockMovementRequestItem', {
      id: uid(),
      requestId: request.id,
      productItemId: l.sku.id,
      quantity: l.qty,
      receivedQuantity: receiveAt ? l.qty : null,
    });
    const picked = l.sku.serial ? takeUnits(l.sku, places[from], l.qty) : [];
    const ref = { refType: 'STOCK_MOVEMENT', refId: request.id };
    const slices = draw(
      l.sku,
      places[from],
      l.qty,
      { ...ref, type: 'TRANSFER_OUT', by: sender },
      shipAt,
      l.sku.serial ? picked : undefined,
    );
    for (const unit of picked) {
      unitEvent(unit, 'TRANSFER_OUT', 'IN_TRANSIT', shipAt, {
        ...ref,
        by: sender,
      });
      Object.assign(unit, {
        status: 'IN_TRANSIT',
        locationId: null,
        lastMovedAt: shipAt,
      });
      add('stockMovementItemUnit', {
        id: uid(),
        itemId: item.id,
        unitId: unit.id,
        scanned: false,
        shippedAt: shipAt,
        receivedAt: receiveAt,
      });
    }
    return { ...l, slices, picked };
  });
  if (!receiveAt) return;
  on(receiveAt, (at) => {
    for (const l of moving) {
      for (const slice of l.slices) {
        const lot = openLot(
          {
            locationId: places[to],
            sku: l.sku,
            quantity: slice.qty,
            sourceType: 'SUPPLIER',
            parent: slice.lot,
            ledger: {
              type: 'TRANSFER_IN',
              refType: 'STOCK_MOVEMENT',
              refId: request.id,
              by: receiver,
            },
          },
          at,
        );
        for (const unit of l.picked.filter(
          (u) => u.lotId === slice.lot.id && u.status === 'IN_TRANSIT',
        )) {
          unitEvent(unit, 'TRANSFER_IN', 'IN_STOCK', at, {
            toLocationId: places[to],
            refType: 'STOCK_MOVEMENT',
            refId: request.id,
            by: receiver,
          });
          Object.assign(unit, {
            status: 'IN_STOCK',
            locationId: places[to],
            lotId: lot.id,
            transferCount: 1,
            lastMovedAt: at,
          });
        }
      }
    }
  });
}

/** Lịch nhập: 60% đầu kỳ, phần còn lại chia ba đợt tháng 8, 10, 11. */
function scheduleSupply(plans: Plan[]) {
  const batches = [
    { at: vn('28/05', 9), share: 0.6 },
    { at: vn('05/08', 9), share: 0.14 },
    { at: vn('05/10', 9), share: 0.13 },
    { at: vn('05/11', 9), share: 0.13 },
  ];
  for (const wh of ['HN', 'BD'] as const) {
    const given = new Map<Plan, number>();
    batches.forEach((batch, index) => {
      const lines = plans.map((p) => {
        const before = given.get(p) ?? 0;
        const qty =
          index === batches.length - 1
            ? p.intake[wh] - before
            : Math.ceil(p.intake[wh] * batch.share);
        const capped = Math.max(0, Math.min(qty, p.intake[wh] - before));
        given.set(p, before + capped);
        return { sku: p.sku, qty: capped };
      });
      const at = plus(batch.at, wh === 'HN' ? 0 : 90);
      for (const brandName of ['IKEA', 'Sihoo', 'Herman Miller']) {
        const own = lines.filter(
          (l) => l.qty > 0 && !l.sku.made && l.sku.brand === brandName,
        );
        on(plus(at, brandName.length), (t) =>
          supplierImport(
            brandName,
            wh,
            // Đợt tháng 11 của IKEA Hà Nội có 1 chiếc lỗi khi nhận.
            own.map((l, i) => ({
              ...l,
              defect:
                index === 3 && wh === 'HN' && brandName === 'IKEA' && i === 0
                  ? 1
                  : 0,
            })),
            t,
          ),
        );
      }
      on(plus(at, 240), (t) =>
        workshopBatch(
          wh,
          lines.filter((l) => l.qty > 0 && l.sku.made),
          t,
        ),
      );
    });
    const branch: Place = wh === 'HN' ? 'CS1' : 'CS2';
    on(vn('30/05', wh === 'HN' ? 9 : 10), (at) =>
      transfer(
        wh,
        branch,
        plans.map((p) => ({ sku: p.sku, qty: p.toBranch[wh] })),
        at,
        plus(at, wh === 'HN' ? 240 : 180),
        'Chuyển hàng trưng bày và bán quầy',
      ),
    );
  }
}

/** Kiểm kê, hàng hỏng, phiếu đang dở và các YCSX ở nhiều trạng thái. */
function scheduleExtras() {
  const owner = people.huy.id;
  const khoHN = people.khoHN.id;

  on(vn('15/10', 16), (at) => {
    const request = movement(
      {
        movementType: 'ADJUST',
        status: 'COMPLETED',
        fromLocationId: places.HN,
        createdById: khoHN,
        approvedById: owner,
        approvedAt: at,
        note: 'Kiểm kê giữa tháng 10',
      },
      plus(at, -120),
    );
    for (const a of EXTRA.adjust) {
      const sku = skus[a.sku];
      const system = inventoryOf(places.HN, sku.id, at).stock;
      add('stockMovementRequestItem', {
        id: uid(),
        requestId: request.id,
        productItemId: sku.id,
        quantity: system,
        receivedQuantity: system + a.delta,
      });
      const ref = { refType: 'STOCK_MOVEMENT', refId: request.id, by: owner };
      if (a.delta > 0) {
        const lot = openLot(
          {
            locationId: places.HN,
            sku,
            quantity: a.delta,
            sourceType: 'ADJUSTMENT',
            ledger: { ...ref, type: 'ADJUST' },
          },
          at,
        );
        if (sku.serial) mint(sku, lot, a.delta, 'COUNT_FOUND', ref, at);
      } else {
        const picked = takeUnits(sku, places.HN, -a.delta);
        draw(sku, places.HN, -a.delta, { ...ref, type: 'ADJUST' }, at, picked);
        for (const unit of picked) {
          unitEvent(unit, 'COUNT_MISSING', 'LOST', at, ref);
          Object.assign(unit, {
            status: 'LOST',
            locationId: null,
            lastMovedAt: at,
          });
        }
      }
    }
  });

  const damaged = skus[EXTRA.damaged.sku];
  let brokenLot: Lot;
  let brokenUnits: Unit[] = [];
  on(vn('08/11', 10), (at) => {
    const inv = inventoryOf(places.HN, damaged.id, at);
    const ref = { refType: 'INVENTORY', refId: inv.id, by: people.qlHN.id };
    brokenUnits = takeUnits(damaged, places.HN, EXTRA.damaged.mark);
    const [first] = draw(
      damaged,
      places.HN,
      EXTRA.damaged.mark,
      { ...ref, type: 'MARK_DAMAGED', note: 'Móp cạnh khi bốc dỡ' },
      at,
      brokenUnits,
    );
    brokenLot = openLot(
      {
        locationId: places.HN,
        sku: damaged,
        quantity: EXTRA.damaged.mark,
        sourceType: 'SUPPLIER',
        parent: first.lot,
        sellable: false,
        ledger: { ...ref, type: 'MARK_DAMAGED' },
      },
      at,
    );
    for (const unit of brokenUnits) {
      unitEvent(unit, 'MARK_DAMAGED', 'IN_STOCK', at, ref);
      Object.assign(unit, {
        isSellable: false,
        lotId: brokenLot.id,
        lastMovedAt: at,
      });
    }
  });
  on(vn('12/11', 15), (at) => {
    const inv = inventoryOf(places.HN, damaged.id, at);
    const ref = { refType: 'INVENTORY', refId: inv.id, by: people.qlHN.id };
    brokenLot.remainingQuantity -= EXTRA.damaged.repair;
    writeLedger(
      brokenLot,
      -EXTRA.damaged.repair,
      inv.stock,
      { ...ref, type: 'REPAIRED' },
      at,
    );
    const lot = openLot(
      {
        locationId: places.HN,
        sku: damaged,
        quantity: EXTRA.damaged.repair,
        sourceType: 'SUPPLIER',
        parent: brokenLot,
        ledger: { ...ref, type: 'REPAIRED' },
      },
      at,
    );
    const unit = brokenUnits[0];
    unitEvent(unit, 'REPAIR', 'IN_STOCK', at, ref);
    Object.assign(unit, { isSellable: true, lotId: lot.id, lastMovedAt: at });
  });

  on(vn('18/12', 14), (at) =>
    transfer(
      'HN',
      'CS1',
      [{ sku: skus[EXTRA.transit.sku], qty: EXTRA.transit.qty }],
      at,
      null,
      'Bổ sung hàng trưng bày Cơ sở 1',
    ),
  );

  // Phiếu chưa đụng tồn: chờ nhận, nháp, đã huỷ.
  on(vn('19/12', 10), (at) => {
    const pending = movement(
      {
        movementType: 'IMPORT',
        importSource: 'SUPPLIER',
        status: 'PENDING',
        fromSupplierId: suppliers.IKEA.id,
        toLocationId: places.HN,
        createdById: khoHN,
        totalPrice: skus['BILLY-DEN'].cost * 10,
        note: 'Hàng về dự kiến 23/12',
      },
      at,
    );
    add('stockMovementRequestItem', {
      id: uid(),
      requestId: pending.id,
      productItemId: skus['BILLY-DEN'].id,
      quantity: 10,
      importPrice: skus['BILLY-DEN'].cost,
    });
    const draft = movement(
      {
        movementType: 'EXPORT',
        status: 'DRAFT',
        fromLocationId: places.BD,
        toLocationId: places.CS2,
        createdById: people.khoBD.id,
        note: 'Soạn hàng cho đợt sau Noel',
      },
      plus(at, 60),
    );
    add('stockMovementRequestItem', {
      id: uid(),
      requestId: draft.id,
      productItemId: skus['ALEX-XAM'].id,
      quantity: 2,
    });
    const cancelled = movement(
      {
        movementType: 'EXPORT',
        status: 'CANCELLED',
        fromLocationId: places.HN,
        toLocationId: places.CS1,
        createdById: khoHN,
        cancelledById: owner,
        cancelledAt: plus(at, 180),
        note: 'Huỷ do trùng phiếu',
      },
      plus(at, 90),
    );
    add('stockMovementRequestItem', {
      id: uid(),
      requestId: cancelled.id,
      productItemId: skus['OLOV-TRANG'].id,
      quantity: 1,
    });
  });

  const openRequest = (
    wh: 'HN' | 'BD',
    status: string,
    key: string,
    qty: number,
    at: Date,
    extra: Row = {},
  ) => {
    const request = add('productionRequest', {
      id: uid(),
      tenantId,
      code: prCode(),
      supplierId: suppliers.IGM.id,
      locationId: places[wh],
      status,
      expectedReadyDate: dateOnly(plus(at, 10 * 24 * 60)),
      sentAt: status === 'DRAFT' ? null : plus(at, 30),
      createdById: keeperOf(wh).id,
      createdAt: at,
      updatedAt: at,
      ...extra,
    });
    const item = add('productionRequestItem', {
      id: uid(),
      productionRequestId: request.id,
      productItemId: skus[key].id,
      quantity: qty,
      receivedQuantity: 0,
    });
    return { request, item };
  };
  on(vn('08/12', 9), (at) => {
    openRequest('BD', 'CANCELLED', 'MHT-12-TRANG', 3, at, {
      sentAt: null,
      note: 'Đổi kế hoạch',
      statusUpdatedById: owner,
      statusUpdatedAt: plus(at, 60),
    });
  });
  const partial = EXTRA.partialReceipt;
  on(vn('12/12', 15), (at) => {
    const { request, item } = openRequest(
      'BD',
      'PARTIALLY_RECEIVED',
      partial.sku,
      5,
      plus(at, -8 * 24 * 60),
      {
        acceptedAt: plus(at, -7 * 24 * 60),
        acceptedById: people.xuong.id,
      },
    );
    item.receivedQuantity = partial.qty;
    const by = people.khoBD.id;
    const sku = skus[partial.sku];
    const receipt = movement(
      {
        movementType: 'IMPORT',
        importSource: 'WORKSHOP',
        status: 'RECEIVED',
        fromSupplierId: suppliers.IGM.id,
        toLocationId: places.BD,
        createdById: by,
        receivedById: by,
        receivedAt: at,
        totalPrice: sku.cost * partial.qty,
        note: `Nhận một phần ${request.code}`,
      },
      at,
    );
    const line = add('stockMovementRequestItem', {
      id: uid(),
      requestId: receipt.id,
      productItemId: sku.id,
      quantity: partial.qty,
      receivedQuantity: partial.qty,
      productionRequestItemId: item.id,
      importPrice: sku.cost,
    });
    openLot(
      {
        locationId: places.BD,
        sku,
        quantity: partial.qty,
        sourceType: 'WORKSHOP',
        supplierId: suppliers.IGM.id,
        importItemId: line.id,
        prItemId: item.id,
        ledger: {
          type: 'IMPORT',
          refType: 'STOCK_MOVEMENT',
          refId: receipt.id,
          by,
        },
      },
      at,
    );
    chargeSupplier(
      'IGM',
      sku.cost * partial.qty,
      { type: 'STOCK_MOVEMENT', id: receipt.id, code: request.code },
      by,
      at,
    );
    for (const [status, qty] of [
      ['RECEIVED', partial.qty],
      ['PENDING', 2],
    ] as [string, number][]) {
      const received = status === 'RECEIVED';
      const delivery = add('productionDelivery', {
        id: uid(),
        tenantId,
        code: pgxCode(),
        productionRequestId: request.id,
        status,
        createdById: people.xuong.id,
        receivedById: received ? by : null,
        receivedAt: received ? at : null,
        stockMovementId: received ? receipt.id : null,
        createdAt: received ? plus(at, -180) : vn('19/12', 11),
      });
      add('productionDeliveryItem', {
        id: uid(),
        deliveryId: delivery.id,
        productionRequestItemId: item.id,
        quantity: qty,
        receivedQuantity: received ? qty : null,
        defectQuantity: received ? 0 : null,
      });
    }
  });
  on(vn('14/12', 9), (at) => {
    openRequest('HN', 'SENT', 'IGM102-14-SOITR', 6, at, {
      acceptedAt: plus(at, 300),
      acceptedById: people.xuong.id,
    });
  });
  on(vn('18/12', 9), (at) => {
    openRequest('HN', 'SENT', 'HTH-24-NAUDEN', 4, at);
  });
  on(vn('20/12', 9), (at) => {
    openRequest('BD', 'DRAFT', 'IGM103-18-NAUTR', 5, at);
  });

  for (const [date, ratio] of [
    ['30/06', 0.8],
    ['31/07', 0.7],
    ['31/08', 0.8],
    ['30/09', 0.7],
    ['31/10', 0.8],
    ['30/11', 0.7],
  ] as [string, number][]) {
    on(vn(date, 16), (at) => {
      for (const key of ['IKEA', 'Sihoo', 'Herman Miller', 'IGM']) {
        // Herman Miller được trả hết ở kỳ cuối, ba NCC còn lại vẫn nợ.
        const settle = key === 'Herman Miller' && date === '30/11';
        paySupplier(key, settle ? 1 : ratio, plus(at, key.length));
      }
    });
  }
}

// ═══════════════════════ F. Vòng đời đơn ═══════════════════════

interface Line {
  row: Row;
  sku: Sku;
  combo: boolean;
  component: boolean;
}

const invoiceSeq = { HD: 0, DC: 0 };
const nextInvoice = (prefix: 'HD' | 'DC') =>
  `${prefix}${String(++invoiceSeq[prefix]).padStart(6, '0')}`;
let externalSeq = 0;

function scheduleOrder(def: OrderDef) {
  const cust = def.customer ? customers[def.customer - 1] : null;
  const isPos = def.type === 'P';
  const credit = def.pay === 'CN';
  const promo = def.note.startsWith('KM 2/9')
    ? promos['KM 2/9']
    : def.note.startsWith('KM Noel')
      ? promos['KM Noel']
      : null;
  const seller = isPos
    ? pickOne(
        def.branch === 'CS1'
          ? [people.bhHN1, people.bhHN2]
          : [people.bhHCM1, people.bhHCM2],
      )
    : credit
      ? people.huy
      : pickOne(
          def.branch === 'CS1'
            ? [people.bhHN1, people.bhHN2]
            : [people.bhHCM1, people.bhHCM2],
        );
  const manager = people[def.branch === 'CS1' ? 'qlHN' : 'qlHCM'];
  const keeper = keeperOf(def.wh);
  const driver = people[def.wh === 'HN' ? 'gxHN' : 'gxBD'];
  const createdAt =
    def.date === '20/12'
      ? vn(def.date, 9 + Math.floor(rand() * 6), Math.floor(rand() * 59))
      : vn(def.date, 9 + Math.floor(rand() * 8), Math.floor(rand() * 59));

  on(createdAt, (now) => {
    const id = uid();
    const code = `ORD${hex(10)}`;
    const branchId = places[def.branch];
    const sourceId = isPos ? branchId : places[def.wh];

    // Dòng đơn: combo mang giá, món trong combo giá 0.
    const goods = def.lines.reduce((n, l) => n + skus[l.key].price * l.qty, 0);
    const discount = promo
      ? Math.min(Math.round((goods * promo.percent) / 100), promo.cap)
      : 0;
    const cuts = allocateProportional(
      discount,
      def.lines.map((l) => skus[l.key].price * l.qty),
    );
    const lines: Line[] = [];
    def.lines.forEach((l, i) => {
      const sku = skus[l.key];
      const combo = Boolean(COMBOS[l.key]);
      const item = (row: Row) =>
        add('orderItem', {
          id: uid(),
          orderId: id,
          status: 'PENDING',
          productName: skuById.get(row.productItemId)!.title,
          sku: skuById.get(row.productItemId)!.key,
          discountAmount: 0,
          returnedQuantity: 0,
          isCustom: false,
          unitCostPrice: null,
          ...row,
        });
      const parent = item({
        productItemId: sku.id,
        lineType: combo ? 'COMBO' : 'PRODUCT',
        sourceLocationId: combo || isPos ? null : sourceId,
        variantLabel: sku.label || null,
        listUnitPrice: sku.price,
        unitPrice: sku.price,
        quantity: l.qty,
        discountAmount: cuts[i],
        lineTotal: sku.price * l.qty - cuts[i],
      });
      lines.push({ row: parent, sku, combo, component: false });
      if (!combo) return;
      for (const [k, q] of COMBOS[l.key][2]) {
        const child = item({
          productItemId: skus[k].id,
          lineType: 'COMBO_COMPONENT',
          parentItemId: parent.id,
          sourceLocationId: isPos ? null : sourceId,
          variantLabel: skus[k].label,
          listUnitPrice: 0,
          unitPrice: 0,
          quantity: q * l.qty,
          lineTotal: 0,
        });
        lines.push({ row: child, sku: skus[k], combo: false, component: true });
      }
    });
    const stocked = lines.filter((l) => !l.combo);

    const subtotal = goods - discount;
    const shippingFee = isPos ? 0 : def.branch === 'CS1' ? 150000 : 180000;
    const grandTotal = subtotal + shippingFee;
    const depositAmount = def.deposit
      ? Math.round((grandTotal * def.deposit) / 100)
      : 0;
    const payMethod =
      def.pay === 'TM' ? 'CASH' : def.pay === 'SP' ? 'SEPAY' : 'BANK_TRANSFER';

    const order: Row = add('order', {
      id,
      tenantId,
      branchId,
      customerId: cust?.id ?? walkIn.id,
      code,
      status: 'CONFIRMED',
      priority: def.status === 'XN' ? 'HIGH' : 'NORMAL',
      channel: 'MANUAL',
      fulfillmentType: isPos ? 'TAKEAWAY' : 'HOME_DELIVERY',
      userId: seller.id,
      assigneeId: seller.id,
      sellerId: seller.id,
      confirmedById: seller.id,
      confirmedAt: now,
      paymentTerms: credit ? 'CREDIT' : 'NORMAL',
      debtDueDate: credit ? dateOnly(plus(now, 45 * 24 * 60)) : null,
      debtAmount: 0,
      debtPaid: 0,
      debtReturned: 0,
      debtOutstanding: 0,
      subtotal,
      shippingFee,
      grandTotal,
      depositAmount: depositAmount && !isPos ? depositAmount : null,
      depositPercent: depositAmount && !isPos ? def.deposit : null,
      discountType: promo ? 'PROMOTION' : null,
      discountValue: discount,
      paymentStatus: 'UNPAID',
      paymentMethod: isPos ? payMethod : null,
      paymentReference: isPos ? code : null,
      customerPay: isPos && payMethod === 'CASH' ? grandTotal : null,
      change: isPos && payMethod === 'CASH' ? 0 : null,
      recipientName: isPos ? null : cust!.name,
      recipientPhone: isPos ? null : cust!.phone,
      deliveryAddress: isPos ? null : cust!.address,
      requestedDeliveryDate: isPos ? null : dateOnly(plus(now, 2 * 24 * 60)),
      note: null,
      createdAt: now,
      updatedAt: now,
    });
    const event = (
      type: string,
      at: Date,
      actor: Person | null,
      from: string | null,
      to: string | null,
      metadata?: Row,
    ) =>
      add('orderEvent', {
        id: uid(),
        tenantId,
        orderId: id,
        type,
        fromStatus: from,
        toStatus: to,
        source: actor ? 'USER' : 'WEBHOOK',
        actorId: actor?.id ?? null,
        actorName: actor?.name ?? 'SePay',
        actorRole: actor?.systemRole ?? null,
        metadata: metadata ?? Prisma.JsonNull,
        occurredAt: at,
      });
    const move = (status: string, at: Date) => {
      order.status = status;
      order.updatedAt = at;
    };

    if (promo) {
      promo.used++;
      promo.row.usedCount = promo.used;
      add('orderAppliedPromotion', {
        id: uid(),
        orderId: id,
        promotionId: promo.id,
        promoName: promo.name,
        discountAmount: discount,
      });
      add('promotionLog', {
        id: uid(),
        tenantId,
        promotionId: promo.id,
        orderId: id,
        branchId,
        customerId: order.customerId,
        discountAmount: discount,
        createdById: seller.id,
        createdAt: now,
      });
      if (def.note.includes('voucher')) {
        add('voucherCode', {
          id: uid(),
          tenantId,
          voucherId: promo.voucherId,
          code: `${promo.prefix}-${hex(6)}`,
          customerId: cust?.id ?? null,
          status: 'USED',
          orderId: id,
          usedAt: now,
          createdAt: promo.row.createdAt,
        });
      }
    }

    // ── Tiền ──
    const payments: Row[] = [];
    let journalSale: Row | null = null;
    const net = () =>
      payments.reduce(
        (n, p) =>
          p.status !== 'PAID'
            ? n
            : p.kind === 'REFUND'
              ? n - p.amount
              : n + p.amount,
        0,
      );
    const syncPayment = () => {
      const refunded = payments.some((p) => p.kind === 'REFUND');
      const held = net();
      order.paymentStatus =
        refunded && held < grandTotal
          ? held <= 0
            ? 'REFUNDED'
            : 'PARTIALLY_REFUNDED'
          : held >= grandTotal
            ? 'PAID'
            : held > 0
              ? 'PARTIALLY_PAID'
              : 'UNPAID';
    };
    const payment = (
      row: Row & { kind: string; method: string; amount: number },
      at: Date,
    ) => {
      const p: Row = add('payment', {
        id: uid(),
        tenantId,
        orderId: id,
        status: 'PAID',
        paidAt: at,
        locationId: branchId,
        remittanceStatus: 'NOT_APPLICABLE',
        createdById: seller.id,
        createdAt: at,
        updatedAt: at,
        ...row,
      });
      payments.push(p);
      syncPayment();
      return p;
    };
    const flow = (
      p: Row,
      category: string,
      at: Date,
      description: string,
      extra: Row = {},
    ) =>
      cashFlow({
        category,
        amount: p.amount,
        paymentId: p.id,
        orderId: id,
        paymentMethod: p.method,
        fund: p.method === 'CASH' ? 'DRAWER' : 'BANK',
        locationId: branchId,
        createdById: p.createdById,
        paymentReference: code,
        description,
        createdAt: at,
        ...extra,
      });
    /** Tiền về qua SePay: sổ SePay, sổ quỹ, lịch sử đơn. */
    const sepayPaid = (kind: string, amount: number, at: Date, excess = 0) => {
      const reference = isPos ? code : `ORD${hex(10)}`;
      const ledger = sepayRow({
        paymentReference: reference,
        content: `${reference} thanh toan don hang`,
        amount,
        excessAmount: excess,
        outcome: 'SETTLED',
        orderId: id,
        createdAt: at,
      });
      const p = payment(
        {
          kind,
          method: 'SEPAY',
          amount,
          requestedAmount: amount - excess,
          paymentReference: reference,
          sepayTransactionId: ledger.sepayTransactionId,
          expiresAt: plus(at, 15),
          collectedById: isPos ? seller.id : driver.id,
        },
        at,
      );
      ledger.paymentId = p.id;
      flow(p, 'ORDER_PAYMENT', at, `SePay đơn ${code}`, {
        createdById: null,
        paymentReference: reference,
        sepayTransactionId: ledger.sepayTransactionId,
      });
      return p;
    };

    // ── Sổ doanh thu, hoá đơn ──
    const netCogs = new Map<string, number>();
    const itemsForMath = () =>
      lines.map((l) => ({
        id: l.row.id,
        lineType: l.row.lineType,
        productItemId: l.sku.id,
        quantity: l.row.quantity,
        returnedQuantity: l.row.returnedQuantity,
        lineTotal: l.row.lineTotal,
      }));
    const mathOrder = {
      discountType: order.discountType,
      discountValue: order.discountValue,
      shippingFee,
    };
    const journal = (
      entryType: string,
      at: Date,
      actorId: string | null,
      source: string,
      amounts: Row,
      extra: Row = {},
    ) => {
      const { lines: journalLines = [], ...values } = amounts;
      const entry = add('salesJournalEntry', {
        id: uid(),
        tenantId,
        branchId,
        orderId: id,
        entryType,
        postedAt: at,
        businessDate: dateOnly(at),
        customerId: order.customerId,
        assigneeId: seller.id,
        creatorId: seller.id,
        sellerId: seller.id,
        channel: 'MANUAL',
        fulfillmentType: order.fulfillmentType,
        source,
        actorId,
        ...values,
        ...extra,
      });
      for (const l of journalLines)
        add('salesJournalLine', { id: uid(), entryId: entry.id, ...l });
      return entry;
    };
    const postSale = (
      at: Date,
      actorId: string | null,
      source: string,
      shippingCost = 0,
    ) => {
      const a = saleEntryAmounts({
        order: mathOrder,
        items: itemsForMath(),
        cogsByItem: netCogs,
      });
      journalSale = journal('SALE', at, actorId, source, {
        goodsAmount: a.goods,
        shippingAmount: a.shipping,
        totalAmount: a.total,
        cogsAmount: a.cogs,
        shippingCost,
        lines: a.lines,
      });
    };
    const invoice = add('invoice', {
      id: uid(),
      tenantId,
      orderId: id,
      type: 'SALE',
      status: 'PENDING',
      subtotal,
      vatAmount: 0,
      total: grandTotal,
      buyerName: cust?.name ?? walkIn.name,
      buyerAddress: cust?.address ?? null,
      createdById: seller.id,
      createdAt: now,
      updatedAt: now,
    });
    let invoiceRows: Row[] = [];
    const issueInvoice = (at: Date) => {
      const items = lines
        .filter((l) => !l.component)
        .map((l) => ({
          id: l.row.id,
          lineType: l.row.lineType,
          productItemId: l.sku.id,
          quantity: l.row.quantity,
          returnedQuantity: l.row.returnedQuantity,
          lineTotal: l.row.lineTotal,
          unitPrice: l.row.unitPrice,
          description: [l.row.productName, l.row.variantLabel]
            .filter(Boolean)
            .join(' - '),
        }));
      const kept = saleLines(mathOrder, items);
      Object.assign(invoice, {
        status: 'ISSUED',
        invoiceNumber: nextInvoice('HD'),
        issuedAt: at,
        total: saleTotal(kept, shippingFee),
        updatedAt: at,
      });
      invoiceRows = kept.map(
        ({ line, quantity, amount, discount: cut }, position) =>
          add('invoiceLine', {
            id: uid(),
            invoiceId: invoice.id,
            orderItemId: line.id,
            description: line.description,
            quantity,
            unitPrice: line.unitPrice,
            vatRate: 0,
            amount,
            discountAmount: cut,
            position,
          }),
      );
      if (shippingFee > 0) {
        add('invoiceLine', {
          id: uid(),
          invoiceId: invoice.id,
          orderItemId: null,
          description: 'Phí vận chuyển',
          quantity: 1,
          unitPrice: shippingFee,
          vatRate: 0,
          amount: shippingFee,
          discountAmount: 0,
          position: invoiceRows.length,
        });
      }
    };

    // ── Công nợ ──
    const chargeDebt = (at: Date, actor: Person) => {
      if (!credit) return;
      const debt = Math.max(0, journalSale!.totalAmount - net());
      if (debt <= 0) return;
      order.debtAmount = debt;
      order.debtOutstanding = debt;
      cust!.row.outstandingDebt += debt;
      add('customerDebtEntry', {
        id: uid(),
        tenantId,
        customerId: cust!.id,
        orderId: id,
        branchId,
        entryType: 'CHARGE',
        amount: debt,
        balanceAfter: cust!.row.outstandingDebt,
        referenceCode: code,
        createdById: actor.id,
        createdAt: at,
      });
      event('DEBT_CHARGED', at, actor, null, null, { amount: debt });
    };
    const collectDebt = (ratio: number, at: Date) => {
      const amount =
        Math.round((order.debtOutstanding * ratio) / 1000) * 1000 ||
        order.debtOutstanding;
      const paid = ratio === 1 ? order.debtOutstanding : amount;
      const p = payment(
        {
          kind: 'DEBT',
          method: 'BANK_TRANSFER',
          amount: paid,
          createdById: people.huy.id,
          collectedById: people.huy.id,
        },
        at,
      );
      const f = flow(p, 'ORDER_PAYMENT', at, `Thu nợ đơn ${code}`);
      order.debtPaid += paid;
      order.debtOutstanding -= paid;
      cust!.row.outstandingDebt -= paid;
      add('customerDebtEntry', {
        id: uid(),
        tenantId,
        customerId: cust!.id,
        orderId: id,
        branchId,
        entryType: 'PAYMENT',
        amount: -paid,
        balanceAfter: cust!.row.outstandingDebt,
        paymentId: p.id,
        cashFlowId: f.id,
        referenceCode: code,
        createdById: people.huy.id,
        createdAt: at,
      });
      event('DEBT_PAID', at, people.huy, null, null, {
        amount: paid,
        method: 'BANK_TRANSFER',
      });
    };

    // ── Bán tại quầy: thu tiền và trừ kho ngay ──
    if (isPos) {
      for (const l of stocked) {
        const picked = l.sku.serial
          ? takeUnits(l.sku, branchId, l.row.quantity)
          : undefined;
        const slices = draw(
          l.sku,
          branchId,
          l.row.quantity,
          {
            type: 'SALE',
            refType: 'ORDER',
            refId: id,
            by: seller.id,
            orderItemId: l.row.id,
          },
          now,
          picked,
        );
        netCogs.set(
          l.row.id,
          slices.reduce((n, s) => n + s.qty * s.lot.unitCost, 0),
        );
        l.row.unitCostPrice = netCogs.get(l.row.id)! / l.row.quantity;
        for (const unit of picked ?? []) {
          unitEvent(unit, 'SHIP', 'SOLD', now, {
            refType: 'ORDER',
            refId: id,
            orderItemId: l.row.id,
            by: seller.id,
          });
          Object.assign(unit, {
            status: 'SOLD',
            locationId: null,
            orderItemId: l.row.id,
            lastMovedAt: now,
          });
        }
      }
      const finish = (at: Date, source: string, actorId: string | null) => {
        move('COMPLETED', at);
        order.completedAt = at;
        order.deliveredAt = at;
        postSale(at, actorId, source);
        issueInvoice(at);
      };
      if (payMethod === 'SEPAY') {
        event('CREATED', now, seller, null, 'PENDING', {
          fulfillmentType: 'TAKEAWAY',
          grandTotal,
        });
        const at = plus(now, 3);
        // Khách chuyển dư 50.000đ: chờ hoàn ở màn đối soát.
        const p = sepayPaid('FULL', grandTotal + 50000, at, 50000);
        order.sepayTransactionId = p.sepayTransactionId;
        finish(at, 'SEPAY_WEBHOOK', null);
        event('QR_PAID', at, null, 'PENDING', 'COMPLETED', {
          paymentId: p.id,
          amount: p.amount,
          method: 'SEPAY',
          orderSettled: true,
          overpaidBy: 50000,
        });
      } else {
        const p = payment(
          {
            kind: 'FULL',
            method: payMethod,
            amount: grandTotal,
            collectedById: seller.id,
          },
          now,
        );
        flow(p, 'ORDER_PAYMENT', now, `Đơn hàng ${code}`);
        finish(now, 'POS_SALE', seller.id);
        event('CREATED', now, seller, null, 'COMPLETED', {
          fulfillmentType: 'TAKEAWAY',
          grandTotal,
        });
      }
      return;
    }

    event('CREATED', now, seller, null, 'CONFIRMED', {
      grandTotal,
      fulfillmentType: 'HOME_DELIVERY',
    });
    if (depositAmount) {
      const p = payment(
        {
          kind: 'DEPOSIT',
          method: payMethod,
          amount: depositAmount,
          collectedById: seller.id,
        },
        now,
      );
      flow(p, 'ORDER_PAYMENT', now, `Tiền cọc đơn ${code}`);
      event('DEPOSIT_RECORDED', now, seller, null, null, {
        paymentId: p.id,
        amount: depositAmount,
        method: payMethod,
      });
    }

    // ── Đơn đặt kích thước riêng: gắn thiết kế và YCSX ──
    if (def.note.includes('custom')) {
      const line = stocked[0];
      line.row.isCustom = true;
      const customization = add('orderItemCustomization', {
        id: uid(),
        tenantId,
        orderItemId: line.row.id,
        lengthCm: 220,
        widthCm: 65,
        heightCm: 75,
        material: 'MDF cốt Xanh phủ Melamine',
        color: 'Nâu - Trắng',
        note: 'Khách cần dài 2m2, khoét lỗ đi dây',
        attachmentUrls: [],
        createdAt: now,
      });
      add('orderItemSpec', {
        id: uid(),
        customizationId: customization.id,
        name: 'Chiều dài',
        baseValue: '2m',
        value: '2m2',
        unit: null,
        position: 0,
      });
      const request = add('productionRequest', {
        id: uid(),
        tenantId,
        code: prCode(),
        supplierId: suppliers.IGM.id,
        locationId: places[def.wh],
        status: 'SENT',
        expectedReadyDate: dateOnly(plus(now, 7 * 24 * 60)),
        sentAt: plus(now, 30),
        createdById: keeper.id,
        createdAt: plus(now, 20),
        updatedAt: plus(now, 30),
      });
      add('productionRequestItem', {
        id: uid(),
        productionRequestId: request.id,
        productItemId: line.sku.id,
        orderItemId: line.row.id,
        quantity: line.row.quantity,
        receivedQuantity: 0,
        note: 'Hàng đặt riêng',
        attachmentUrls: [],
      });
      event('CUSTOMIZATION_SET', plus(now, 5), seller, null, null, {
        sku: line.sku.key,
      });
      event('PRODUCTION_REQUESTED', plus(now, 30), keeper, null, null, {
        productionRequestId: request.id,
        code: request.code,
      });
    }

    if (def.status === 'XN') return;

    // ── Huỷ đơn trước khi đóng gói ──
    if (def.status === 'HUY') {
      const cancelAt =
        def.date === '20/12' ? plus(now, 45) : addDays(now, 1, 11);
      on(cancelAt, (at) => {
        const refundAll = def.note.includes('hoàn');
        move('CANCELLED', at);
        Object.assign(order, {
          cancelledById: seller.id,
          cancelledAt: at,
          cancelReason: def.note,
        });
        invoice.status = 'CANCELLED';
        for (const l of lines) l.row.status = 'CANCELLED';
        let refunded = 0;
        if (refundAll && depositAmount) {
          const p = payment(
            {
              kind: 'REFUND',
              method: payMethod,
              amount: depositAmount,
              refundOfPaymentId: payments[0].id,
              note: def.note,
            },
            at,
          );
          flow(p, 'ORDER_REFUND', at, `Hoàn tiền huỷ đơn ${code}`);
          refunded = depositAmount;
        }
        const kept = net();
        if (kept > 0)
          journal('OTHER_INCOME', at, seller.id, 'ORDER_CANCEL', {
            otherIncomeAmount: kept,
            totalAmount: kept,
          });
        event('CANCELLED', at, seller, 'CONFIRMED', 'CANCELLED', {
          reason: def.note,
          refundAmount: refunded,
          refundMethod: refunded ? payMethod : null,
        });
      });
      return;
    }

    // ── Đóng gói: khoá hàng ──
    const packAt =
      def.date === '19/12' ? vn('20/12', 9, 15) : addDays(now, 1, 9, 10);
    const picks = new Map<string, Unit[]>();
    let fulfillment: Row;
    on(packAt, (at) => {
      move('PACKED', at);
      fulfillment = add('fulfillment', {
        id: uid(),
        tenantId,
        orderId: id,
        locationId: sourceId,
        status: 'PACKED',
        assigneeId: keeper.id,
        verifiedById: keeper.id,
        verifiedAt: at,
        packedAt: at,
        dueDate: dateOnly(at),
        createdAt: at,
        updatedAt: at,
      });
      for (const l of stocked) {
        add('fulfillmentItem', {
          id: uid(),
          fulfillmentId: fulfillment.id,
          orderItemId: l.row.id,
          quantity: l.row.quantity,
          qtyPicked: l.row.quantity,
          qtyPacked: l.row.quantity,
        });
        const inv = inventoryOf(sourceId, l.sku.id, at);
        if (inv.stock - inv.lockedStock < l.row.quantity)
          throw new Error(`${def.no}: không đủ ${l.sku.key} để đóng gói`);
        inv.lockedStock += l.row.quantity;
        if (!l.sku.serial) continue;
        const picked = takeUnits(l.sku, sourceId, l.row.quantity);
        picks.set(l.row.id, picked);
        for (const unit of picked) {
          unitEvent(unit, 'PACK', 'PACKED', at, {
            refType: 'ORDER',
            refId: id,
            orderItemId: l.row.id,
            by: keeper.id,
          });
          Object.assign(unit, {
            status: 'PACKED',
            orderItemId: l.row.id,
            lastMovedAt: at,
          });
        }
      }
      const boxes = stocked.reduce((n, l) => n + l.row.quantity, 0);
      for (let i = 0; i < Math.min(boxes, 6); i++) {
        add('fulfillmentPackage', {
          id: uid(),
          tenantId,
          fulfillmentId: fulfillment.id,
          code: `PK${hex(10)}`,
          weightKg: 18 + Math.floor(rand() * 20),
          photoUrls: [],
          packedById: keeper.id,
          packedAt: at,
        });
      }
      event('PACKED', at, keeper, 'CONFIRMED', 'PACKED', {
        fulfillmentId: fulfillment.id,
        packageCount: Math.min(boxes, 6),
      });
    });

    if (def.status === 'DG') return;

    // ── Tạo vận đơn, shipper lấy hàng ──
    const external =
      def.note.includes('hoàn tiền') && def.deposit === 100
        ? true
        : def.status === 'VC' && externalSeq < 3;
    if (external) externalSeq++;
    const carrier = external
      ? pickOne(['Giao Hàng Tiết Kiệm', 'Viettel Post', 'Ahamove'])
      : null;
    const shipmentAt = addDays(packAt, 0, 14, 0);
    const pickupAt = addDays(packAt, 1, 8, 30);
    let shipment: Row;
    const shipEvent = (status: string, at: Date, by: string, note?: string) =>
      add('shipmentEvent', {
        id: uid(),
        shipmentId: shipment.id,
        status,
        source: 'MANUAL',
        note: note ?? null,
        createdById: by,
        occurredAt: at,
      });
    on(shipmentAt, (at) => {
      shipment = add('shipment', {
        id: uid(),
        tenantId,
        orderId: id,
        fulfillmentId: fulfillment.id,
        carrierType: external ? 'EXTERNAL' : 'INTERNAL',
        carrierName: carrier,
        trackingCode: external ? `VD${hex(9)}` : `IGM${hex(8)}`,
        driverId: external ? null : driver.id,
        status: 'CREATED',
        recipientName: cust!.name,
        recipientPhone: cust!.phone,
        deliveryAddress: cust!.address,
        scheduledDate: dateOnly(plus(at, 24 * 60)),
        scheduledSlot: pickOne(['08:00-12:00', '13:00-17:00']),
        requiresInstallation: stocked.some((l) => l.sku.made),
        proofPhotoUrls: [],
        shippingCost: external ? 220000 : null,
        createdAt: at,
        updatedAt: at,
      });
      shipEvent('CREATED', at, keeper.id);
      event('SHIPMENT_CREATED', at, keeper, null, null, {
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
      });
    });
    on(pickupAt, (at) => {
      move('PICKED_UP', at);
      shipment.status = 'PICKED_UP';
      fulfillment.status = 'HANDED_OVER';
      fulfillment.handedOverAt = at;
      shipEvent('PICKED_UP', at, keeper.id);
      event('PICKED_UP', at, keeper, 'PACKED', 'PICKED_UP', {
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
      });
    });
    if (def.status === 'DL') return;

    // ── Xuất kho: trừ tồn, gỡ khoá ──
    const shipAt = addDays(pickupAt, 0, 9, 5);
    on(shipAt, (at) => {
      move('SHIPPING', at);
      order.shippedById = keeper.id;
      order.shippedAt = at;
      for (const l of stocked) {
        const picked = picks.get(l.row.id);
        const inv = inventoryOf(sourceId, l.sku.id, at);
        inv.lockedStock -= l.row.quantity;
        const slices = draw(
          l.sku,
          sourceId,
          l.row.quantity,
          {
            type: 'SALE',
            refType: 'ORDER',
            refId: id,
            by: keeper.id,
            orderItemId: l.row.id,
          },
          at,
          picked,
        );
        netCogs.set(
          l.row.id,
          slices.reduce((n, s) => n + s.qty * s.lot.unitCost, 0),
        );
        l.row.unitCostPrice = netCogs.get(l.row.id)! / l.row.quantity;
        l.row.status = 'SHIPPED';
        for (const unit of picked ?? []) {
          unitEvent(unit, 'SHIP', 'SOLD', at, {
            refType: 'ORDER',
            refId: id,
            orderItemId: l.row.id,
            by: keeper.id,
          });
          Object.assign(unit, {
            status: 'SOLD',
            locationId: null,
            lastMovedAt: at,
          });
        }
      }
      shipment.status = 'IN_TRANSIT';
      shipEvent('IN_TRANSIT', at, keeper.id);
      event('SHIPPED', at, keeper, 'PICKED_UP', 'SHIPPING', {
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
      });
    });
    if (def.status === 'VC') return;

    const deliverAt = addDays(shipAt, 0, 14, Math.floor(rand() * 59));
    const failed = def.note.includes('giao không được');
    const deliverer = external ? keeper : driver;

    // ── Hoàn hàng ──
    const returnGoods = (
      returning: { line: Line; qty: number; condition: 'GOOD' | 'DAMAGED' }[],
      at: Date,
      reason: string,
      refund: boolean,
    ) => {
      const returnId = uid();
      const returnCode = `HT${hex(10)}`;
      add('orderReturn', {
        id: returnId,
        tenantId,
        code: returnCode,
        orderId: id,
        shipmentId: failed ? shipment.id : null,
        reason,
        status: 'COMPLETED',
        note: def.note,
        createdById: seller.id,
        receivedById: keeper.id,
        receivedAt: plus(at, -30),
        inspectedById: keeper.id,
        inspectedAt: at,
        completedAt: at,
        createdAt: plus(at, -120),
        updatedAt: at,
      });
      const ref = { refType: 'ORDER_RETURN', refId: returnId };
      const returnCogs = new Map<string, number>();
      let value = 0;
      for (const r of returning) {
        const { row, sku } = r.line;
        add('orderReturnItem', {
          id: uid(),
          returnId,
          orderItemId: row.id,
          quantity: r.qty,
          condition: r.condition,
          locationId: sourceId,
        });
        const good = r.condition === 'GOOD';
        const type = good ? 'RETURN_GOOD' : 'RETURN_DAMAGED';
        const sold = units
          .filter((u) => u.orderItemId === row.id && u.status === 'SOLD')
          .slice(0, r.qty);
        const origin = must(
          sku.serial
            ? lots.find((l) => l.id === sold[0]?.lotId)
            : lots.find(
                (l) =>
                  l.locationId === sourceId &&
                  l.productItemId === sku.id &&
                  l.isSellable,
              ),
          'lô gốc của hàng trả',
        );
        const lot = openLot(
          {
            locationId: sourceId,
            sku,
            quantity: r.qty,
            sourceType: 'SUPPLIER',
            parent: origin,
            sellable: good,
            ledger: { ...ref, type, by: keeper.id, orderItemId: row.id },
          },
          at,
        );
        returnCogs.set(row.id, r.qty * lot.unitCost);
        for (const unit of sold) {
          unitEvent(unit, 'RETURN', 'IN_STOCK', at, {
            ...ref,
            orderItemId: row.id,
            toLocationId: sourceId,
            by: keeper.id,
          });
          Object.assign(unit, {
            status: 'IN_STOCK',
            locationId: sourceId,
            lotId: lot.id,
            isSellable: good,
            orderItemId: null,
            lastMovedAt: at,
          });
        }
        const lineNet = row.lineTotal;
        value += sliceValue(lineNet, row.quantity, row.returnedQuantity, r.qty);
        row.returnedQuantity += r.qty;
        if (row.returnedQuantity === row.quantity) row.status = 'RETURNED';
      }
      event('RETURN_CREATED', plus(at, -120), seller, null, null, {
        orderReturnId: returnId,
        code: returnCode,
      });
      event('RETURN_RECEIVED', plus(at, -30), keeper, null, null, {
        orderReturnId: returnId,
        code: returnCode,
      });
      const allBack = stocked.every(
        (l) => l.row.returnedQuantity === l.row.quantity,
      );
      const fromStatus = order.status;
      if (allBack) {
        move('RETURNED', at);
        if (invoice.status === 'PENDING') invoice.status = 'CANCELLED';
      }
      event(
        'RETURN_INSPECTED',
        at,
        keeper,
        allBack ? fromStatus : null,
        allBack ? 'RETURNED' : null,
        {
          orderReturnId: returnId,
          code: returnCode,
          good: returning
            .filter((r) => r.condition === 'GOOD')
            .reduce((n, r) => n + r.qty, 0),
          damaged: returning
            .filter((r) => r.condition === 'DAMAGED')
            .reduce((n, r) => n + r.qty, 0),
        },
      );
      if (!journalSale) return;
      // Hoá đơn điều chỉnh âm và dòng doanh thu âm.
      const amounts = returnEntryAmounts({
        order: mathOrder,
        items: itemsForMath(),
        returning: returning.map((r) => ({
          orderItemId: r.line.row.id,
          quantity: r.qty,
        })),
        returnCogsByItem: returnCogs,
      });
      const adjustment = add('invoice', {
        id: uid(),
        tenantId,
        orderId: id,
        type: 'ADJUSTMENT',
        originalInvoiceId: invoice.id,
        status: 'ISSUED',
        invoiceNumber: nextInvoice('DC'),
        issuedAt: at,
        subtotal: -value,
        vatAmount: 0,
        total: -value,
        reason: `Hoàn hàng ${returnCode}`,
        buyerName: invoice.buyerName,
        buyerAddress: invoice.buyerAddress,
        createdById: keeper.id,
        createdAt: at,
        updatedAt: at,
      });
      returning.forEach((r, position) =>
        add('invoiceLine', {
          id: uid(),
          invoiceId: adjustment.id,
          orderItemId: r.line.row.id,
          description: r.line.row.productName,
          quantity: r.qty,
          unitPrice: r.line.row.unitPrice,
          vatRate: 0,
          amount: -sliceValue(
            r.line.row.lineTotal,
            r.line.row.quantity,
            r.line.row.returnedQuantity - r.qty,
            r.qty,
          ),
          discountAmount: 0,
          position,
        }),
      );
      journal(
        'RETURN',
        at,
        keeper.id,
        'RETURN_INSPECTION',
        {
          goodsAmount: amounts.goods,
          shippingAmount: 0,
          totalAmount: amounts.total,
          cogsAmount: amounts.cogs,
          lines: amounts.lines,
        },
        { orderReturnId: returnId },
      );
      if (refund && value > 0) {
        // Hoàn qua chuyển khoản để két không phải chi số lớn.
        const original = payments.find((p) => p.kind !== 'REFUND')!;
        const p = payment(
          {
            kind: 'REFUND',
            method: 'BANK_TRANSFER',
            amount: Math.min(value, net()),
            refundOfPaymentId: original.id,
            createdById: people.cs.id,
          },
          plus(at, 20),
        );
        flow(p, 'ORDER_REFUND', plus(at, 20), `Hoàn tiền trả hàng đơn ${code}`);
        event('REFUNDED', plus(at, 20), people.cs, null, null, {
          amount: p.amount,
          method: 'BANK_TRANSFER',
        });
      }
    };

    if (failed) {
      on(deliverAt, (at) => {
        shipment.status = 'FAILED';
        shipEvent(
          'FAILED',
          at,
          deliverer.id,
          'Khách không nghe máy, không có người nhận',
        );
        event('DELIVERY_FAILED', at, deliverer, null, null, {
          shipmentId: shipment.id,
        });
      });
      on(addDays(deliverAt, 1, 10), (at) => {
        shipment.status = 'RETURNED';
        shipEvent('RETURNED', at, keeper.id, 'Hàng đã về kho');
        returnGoods(
          stocked.map((line) => ({
            line,
            qty: line.row.quantity,
            condition: 'GOOD' as const,
          })),
          at,
          'DELIVERY_FAILED',
          false,
        );
      });
      return;
    }

    // ── Giao hàng ──
    on(deliverAt, (at) => {
      const due = grandTotal - net();
      const method =
        credit || due <= 0 ? 'NONE' : def.pay === 'TM' ? 'CASH' : 'QR';
      shipment.status = 'DELIVERED';
      shipment.deliveredAt = at;
      shipment.installedAt = shipment.requiresInstallation ? at : null;
      shipment.proofPhotoUrls = [
        `https://placehold.co/800x600?text=${def.no}+da+giao`,
      ];
      shipEvent('DELIVERED', at, deliverer.id);
      order.deliveredAt = at;
      const next = method === 'NONE' ? 'COMPLETED' : 'RECEIVED';
      move(next, at);
      if (next === 'COMPLETED') order.completedAt = at;
      event('DELIVERED', at, deliverer, 'SHIPPING', next, {
        shipmentId: shipment.id,
        method: method === 'QR' ? 'BANK_TRANSFER_QR' : method,
        amount: method === 'NONE' ? 0 : due,
      });
      postSale(
        at,
        deliverer.id,
        'DELIVERY',
        Number(shipment.shippingCost ?? 0),
      );
      issueInvoice(at);
      chargeDebt(at, deliverer);

      if (method === 'CASH') {
        const p = payment(
          {
            kind: 'BALANCE',
            method: 'CASH',
            amount: due,
            collectedById: deliverer.id,
            remittanceStatus: 'PENDING',
            createdById: deliverer.id,
          },
          at,
        );
        if (def.status === 'NH') return;
        on(addDays(at, 1, 10, 30), (later) => {
          Object.assign(p, {
            remittanceStatus: 'RECEIVED',
            remittanceConfirmedById: manager.id,
            remittanceConfirmedAt: later,
          });
          flow(p, 'ORDER_PAYMENT', later, `Shipper nộp tiền đơn ${code}`, {
            fund: 'OWNER',
            createdById: manager.id,
          });
          move('COMPLETED', later);
          order.completedAt = later;
          event(
            'REMITTANCE_CONFIRMED',
            later,
            manager,
            'RECEIVED',
            'COMPLETED',
            { amount: due, method: 'CASH' },
          );
        });
      }
      if (method === 'QR') {
        on(plus(at, 6), (later) => {
          const p = sepayPaid('BALANCE', due, later);
          move('COMPLETED', later);
          order.completedAt = later;
          event('QR_PAID', later, null, 'RECEIVED', 'COMPLETED', {
            paymentId: p.id,
            amount: due,
            method: 'SEPAY',
            orderSettled: true,
          });
        });
      }
    });

    if (def.status === 'TRA') {
      if (def.note.includes('1 chiếc hỏng')) {
        on(addDays(deliverAt, 4, 10), (at) =>
          returnGoods(
            [{ line: stocked[0], qty: 1, condition: 'GOOD' }],
            at,
            'CUSTOMER_RETURN',
            true,
          ),
        );
        on(addDays(deliverAt, 5, 15), (at) =>
          returnGoods(
            [{ line: stocked[0], qty: 1, condition: 'DAMAGED' }],
            at,
            'CUSTOMER_RETURN',
            true,
          ),
        );
      } else {
        on(addDays(deliverAt, 3, 10), (at) =>
          returnGoods(
            stocked.map((line) => ({
              line,
              qty: line.row.quantity,
              condition: 'GOOD' as const,
            })),
            at,
            'CUSTOMER_RETURN',
            true,
          ),
        );
      }
    }
    if (credit && def.note.includes('một phần'))
      on(addDays(deliverAt, 12, 10), (at) => collectDebt(0.5, at));
    if (credit && def.note.includes('thu đủ'))
      on(addDays(deliverAt, 15, 10), (at) => collectDebt(1, at));
  });
}

/** Tiền về không khớp đơn: hai dòng chờ xử lý, một dòng đã hoàn tay (màn đối soát). */
function scheduleUnmatched() {
  const items: [string, number, string, boolean][] = [
    ['26/11', 2500000, 'chuyen tien mua ban lam viec', true],
    ['11/12', 1750000, 'ck coc tu sach', false],
    ['17/12', 500000, 'NGUYEN VAN A chuyen khoan', false],
  ];
  for (const [date, amount, content, resolved] of items) {
    on(vn(date, 11, 20), (at) => {
      const ledger = sepayRow({
        content,
        amount,
        outcome: 'UNMATCHED',
        rejectReason: 'NO_REFERENCE',
        createdAt: at,
      });
      const base = {
        amount,
        paymentMethod: 'SEPAY',
        fund: 'BANK',
        sepayLedgerId: ledger.id,
        locationId: null,
      };
      cashFlow({
        ...base,
        category: 'UNALLOCATED_RECEIPT',
        sepayTransactionId: ledger.sepayTransactionId,
        description: `SePay chưa gắn được đơn: ${content}`,
        createdAt: at,
      });
      if (!resolved) return;
      const later = addDays(at, 1, 9);
      Object.assign(ledger, {
        resolvedAt: later,
        resolvedById: people.huy.id,
        resolution: 'REFUNDED_MANUALLY',
        resolutionNote: 'Đã chuyển khoản trả lại khách',
      });
      cashFlow({
        ...base,
        paymentMethod: 'BANK_TRANSFER',
        category: 'UNALLOCATED_REFUND',
        createdById: people.huy.id,
        description: 'Hoàn khoản chuyển nhầm',
        createdAt: later,
      });
    });
  }
}

// ═══════════════════════ G. Két tiền ═══════════════════════

/** Dựng phiên két sau khi biết mọi giao dịch tiền mặt: mở = số phiên trước để lại, chốt = sổ (trừ 2 phiên lệch). */
function buildDrawers() {
  const FLOAT = 2_000_000;
  const variance: Record<string, number> = {
    'CS1|2026-11-23': 20000,
    'CS2|2026-12-09': -50000,
  };
  const last = vn('20/12', 0);
  for (const branch of ['CS1', 'CS2'] as const) {
    const branchId = places[branch];
    const drawer = cashFlows.filter(
      (f) => f.locationId === branchId && f.fund === 'DRAWER',
    );
    const byDay = new Map<string, Row[]>();
    for (const f of drawer) {
      const key = dayKey(f.createdAt);
      byDay.set(key, [...(byDay.get(key) ?? []), f]);
    }
    const days = new Set(byDay.keys());
    for (let at = vn('21/11', 0); at <= last; at = plus(at, 24 * 60))
      days.add(dayKey(at));
    const manager = people[branch === 'CS1' ? 'qlHN' : 'qlHCM'];
    const cashiers =
      branch === 'CS1'
        ? [people.bhHN1, people.bhHN2]
        : [people.bhHCM1, people.bhHCM2];
    let kept = 0;
    let opening = FLOAT;
    [...days].sort().forEach((day, index) => {
      const [y, m, d] = day.split('-').map(Number);
      const openAt = new Date(Date.UTC(y, m - 1, d, 1, 0));
      const closeHour = day === '2026-12-20' ? 19 : 21;
      const closeAt = new Date(Date.UTC(y, m - 1, d, closeHour - 7, 0));
      const movements = byDay.get(day) ?? [];
      const cashIn = movements
        .filter((f) => f.flowType === 'INCOME')
        .reduce((n, f) => n + f.amount, 0);
      const cashOut = movements
        .filter((f) => f.flowType !== 'INCOME')
        .reduce((n, f) => n + f.amount, 0);
      const expected = opening + cashIn - cashOut;
      const diff = variance[`${branch}|${day}`] ?? 0;
      const counted = expected + diff;
      if (counted < 0) throw new Error(`Két ${branch} âm ngày ${day}`);
      const withdrawn = Math.max(0, counted - FLOAT);
      const cashier = cashiers[index % 2];
      const second = cashiers[(index + 1) % 2];
      const handover = day >= '2026-11-21' && index % 3 === 0;
      const session = add('cashDrawerSession', {
        id: uid(),
        tenantId,
        branchId,
        businessDate: new Date(day),
        status: 'CLOSED',
        openingAmount: opening,
        openedById: manager.id,
        currentStaffId: handover ? second.id : cashier.id,
        finalLogAmount: counted,
        finalLogManagerId: manager.id,
        finalLogNote:
          day === '2026-12-20'
            ? 'Chốt két sớm lúc 19h'
            : diff
              ? 'Lệch khi đếm cuối ngày'
              : null,
        closedAt: closeAt,
        withdrawnAmount: withdrawn,
        createdAt: openAt,
        updatedAt: closeAt,
      });
      const log = (
        type: string,
        staff: Person,
        amount: number,
        at: Date,
        next?: Person,
      ) =>
        add('cashDrawerShiftLog', {
          id: uid(),
          sessionId: session.id,
          type,
          staffId: staff.id,
          amount,
          nextStaffId: next?.id ?? null,
          loggedAt: at,
        });
      log('START', cashier, opening, plus(openAt, 5));
      // Số đếm lúc bàn giao = tiền đầu ca cộng giao dịch trước 13h.
      const noon = new Date(Date.UTC(y, m - 1, d, 6, 0));
      const atNoon =
        opening +
        movements
          .filter((f) => f.createdAt < noon)
          .reduce(
            (n, f) => n + (f.flowType === 'INCOME' ? f.amount : -f.amount),
            0,
          );
      if (handover) {
        log('END', cashier, atNoon, noon, second);
        log('START', second, atNoon, plus(noon, 5));
      }
      log('END', handover ? second : cashier, counted, plus(closeAt, -10));

      const base = {
        paymentMethod: 'CASH',
        locationId: branchId,
        createdById: manager.id,
        cashDrawerSessionId: session.id,
      };
      const pair = (
        from: string,
        to: string,
        amount: number,
        at: Date,
        out: string,
        into: string,
      ) => {
        cashFlow({
          ...base,
          category: 'FUND_TRANSFER_OUT',
          fund: from,
          amount,
          description: out,
          createdAt: at,
        });
        cashFlow({
          ...base,
          category: 'FUND_TRANSFER_IN',
          fund: to,
          amount,
          description: into,
          createdAt: at,
        });
      };
      if (opening < kept) {
        cashFlow({
          ...base,
          category: 'DRAWER_SHORTAGE',
          fund: 'DRAWER',
          amount: kept - opening,
          description: `Mở két: phiên trước để lại ${vnd(kept)}`,
          createdAt: openAt,
        });
      }
      if (opening > kept)
        pair(
          'OWNER',
          'DRAWER',
          opening - kept,
          openAt,
          'Mở két: chủ đưa tiền lẻ vào két',
          'Mở két: nhận tiền lẻ từ chủ',
        );
      if (diff !== 0) {
        cashFlow({
          ...base,
          category: diff > 0 ? 'DRAWER_SURPLUS' : 'DRAWER_SHORTAGE',
          fund: 'DRAWER',
          amount: Math.abs(diff),
          description: `Chốt két: sổ ${vnd(expected)}, đếm được ${vnd(counted)}`,
          createdAt: closeAt,
        });
      }
      if (withdrawn > 0)
        pair(
          'DRAWER',
          'OWNER',
          withdrawn,
          plus(closeAt, 0.001),
          'Chốt két: chủ rút tiền về',
          'Chốt két: nhận tiền từ két',
        );
      kept = counted - withdrawn;
      opening = kept;
    });
  }
}

// ═══════════════════════ H. Sơ đồ kho ═══════════════════════

const RACK_SPEC = {
  rackType: 'SHELVING' as const,
  bays: 2,
  levels: 3,
  slotsPerBay: 2,
  bayWidth: 1.5,
  depth: 0.8,
  levelHeights: [0.7, 0.7, 0.7],
  sides: 1,
  binCapacity: 14,
};
type Rect = [string, number, number, number, number];
/** Lối đi (dãy) của mỗi kho: [mã, x, y, rộng, sâu]; kệ cùng tiền tố mã thuộc dãy đó. */
const AISLES: Record<'HN' | 'BD', Rect[]> = {
  HN: [
    ['A-01', 0.5, 1.3, 6.8, 1],
    ['A-02', 0.5, 3.1, 6.8, 1],
    ['A-03', 0.5, 4.9, 6.8, 0.7],
    ['B-01', 8.4, 1.3, 3, 1],
  ],
  BD: [
    ['A-01', 1.2, 0.5, 0.6, 6.5],
    ['A-02', 3.7, 0.5, 1, 3],
    ['B-01', 6.1, 0.5, 1.2, 6.5],
    ['B-02', 8.7, 0.5, 1, 6.5],
  ],
};
const BRANCH_PLAN: WarehousePlan = {
  name: 'Chi nhánh',
  w: 6,
  d: 5,
  areas: [['TB', 'Trưng bày', 0.2, 0.2, 5.6, 4.6]],
  racks: [['TB-01-R1', 0.5, 0.5, 0]],
  floors: [['TB-SAN1', 'Khu trưng bày', 0.5, 2.6, 5, 2, 200]],
};

/** Ô của từng SKU trong một kho: cùng thuật toán với tài liệu (hạt giống cố định). */
function binPlan(wh: 'HN' | 'BD', plans: Plan[]) {
  const def = WAREHOUSE_PLANS[wh];
  let seed = wh === 'HN' ? 11 : 29;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const free: Record<string, string[]> = {};
  for (const [area] of def.areas) {
    const list: [number, string][] = [];
    for (const [code] of def.racks.filter((r) => r[0].startsWith(area))) {
      for (let l = 1; l <= 3; l++) {
        for (let b = 1; b <= 4; b++)
          list.push([next(), `${code}-L${l}-B0${b}`]);
      }
    }
    free[area] = list.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  const desks = [
    'HTH',
    'THK',
    'BTK',
    'MHT',
    'MK73',
    'MK105',
    'MK142',
    'MALM',
    'ADILS',
    'OLOV',
  ];
  const binOf = new Map<string, string>();
  for (const p of plans) {
    const chair = p.sku.code === 'C300' || p.sku.code === 'AERON';
    const area =
      wh === 'HN'
        ? chair
          ? 'B'
          : 'A'
        : desks.includes(p.sku.code)
          ? 'A'
          : 'B';
    binOf.set(p.sku.id, must(free[area].shift(), `ô trống ở kho ${wh}`));
  }
  return binOf;
}

/** Sinh khu, dãy, kệ, tầng, ô rồi cất hàng: serial gắn ô, hàng số lượng gán vị trí theo SKU. */
function buildLayouts(plans: Plan[]) {
  const at = vn('26/05', 9);
  const template = add('rackTemplate', {
    id: uid(),
    tenantId,
    name: 'Kệ sắt 3 tầng',
    ...RACK_SPEC,
    color: '#2563eb',
    createdAt: at,
  });

  for (const place of ['HN', 'BD', 'CS1', 'CS2'] as const) {
    const isWarehouse = place === 'HN' || place === 'BD';
    const def = isWarehouse ? WAREHOUSE_PLANS[place] : BRANCH_PLAN;
    const locationId = places[place];
    add('storageLayout', {
      id: uid(),
      tenantId,
      locationId,
      width: def.w,
      depth: def.d,
      height: 6,
      gridStep: 0.1,
      updatedById: people.huy.id,
      createdAt: at,
    });
    const ids = new Map<string, string>();
    const node = (
      code: string,
      type: string,
      parent: string | null,
      rect: Row,
    ) => {
      const row = add('storageNode', {
        id: uid(),
        tenantId,
        locationId,
        parentId: parent ? ids.get(parent)! : null,
        type,
        code,
        posZ: 0,
        rotation: 0,
        createdAt: at,
        ...rect,
      });
      ids.set(code, row.id);
      return row;
    };
    for (const [code, name, x, y, w, d] of def.areas) {
      node(code, 'AREA', null, { name, posX: x, posY: y, width: w, depth: d });
    }
    const aisles = isWarehouse
      ? AISLES[place]
      : [['TB-01', 0.5, 1.3, 5, 1] as Rect];
    for (const [code, x, y, w, d] of aisles) {
      node(code, 'AISLE', code.split('-')[0], {
        name: `Dãy ${code}`,
        posX: x,
        posY: y,
        width: w,
        depth: d,
      });
    }
    def.racks.forEach(([code, x, y, rotation], i) => {
      // Toạ độ lưu là góc trên-trái của hình CHƯA xoay, quay quanh tâm.
      const posX = rotation ? x + 0.4 - 1.5 : x;
      const posY = rotation ? y + 1.5 - 0.4 : y;
      node(code, 'RACK', code.slice(0, code.lastIndexOf('-')), {
        name: `Kệ ${code}`,
        posX,
        posY,
        width: 3,
        depth: 0.8,
        height: 2.1,
        rotation,
        templateId: template.id,
        rackSpec: RACK_SPEC,
        pickSequence: i + 1,
      });
      for (const child of generateRackChildren(RACK_SPEC, code)) {
        node(child.code, child.type, child.parentCode ?? code, {
          posX: child.posX,
          posY: child.posY,
          posZ: child.posZ,
          width: child.width,
          depth: child.depth,
          height: child.height,
          capacity: child.capacity,
          bayIndex: child.bayIndex,
          levelIndex: child.levelIndex,
          slotIndex: child.slotIndex,
        });
      }
    });
    for (const [code, name, x, y, w, d, capacity] of def.floors) {
      node(
        code,
        isWarehouse ? 'FLOOR_ZONE' : 'DISPLAY_ZONE',
        code.split('-')[0],
        { name, posX: x, posY: y, width: w, depth: d, capacity },
      );
    }

    const bins = isWarehouse ? binPlan(place, plans) : null;
    const branchBins = [...ids.keys()].filter((c) => /-B\d\d$/.test(c));
    let serialIndex = 0;
    for (const p of plans) {
      const code = bins
        ? bins.get(p.sku.id)!
        : p.sku.serial
          ? branchBins[serialIndex++ % branchBins.length]
          : 'TB-SAN1';
      const binId = ids.get(code)!;
      const inStock = units.filter(
        (u) =>
          u.productItemId === p.sku.id &&
          u.locationId === locationId &&
          u.status === 'IN_STOCK',
      );
      for (const unit of inStock) {
        const nodeId =
          unit.isSellable || !isWarehouse ? binId : ids.get(def.floors[0][0])!;
        unit.storageNodeId = nodeId;
        const putAt = plus(unit.lastMovedAt, 60);
        unitEvent(
          unit,
          'PUTAWAY',
          'IN_STOCK',
          putAt > vn('20/12', 18) ? vn('20/12', 18) : putAt,
          {
            toStorageNodeId: nodeId,
            toLocationId: locationId,
            auto: false,
            by: people[place === 'BD' || place === 'CS2' ? 'khoBD' : 'khoHN']
              .id,
          },
        );
      }
      if (p.sku.serial) continue;
      const inv = inventories.get(`${locationId}|${p.sku.id}`);
      const shelf = inv ? inv.stock - inv.lockedStock : 0;
      if (shelf > 0) {
        add('skuPlacement', {
          id: uid(),
          tenantId,
          storageNodeId: binId,
          productItemId: p.sku.id,
          isDefault: true,
          quantity: shelf,
          createdAt: at,
        });
      }
    }
  }
}

// ═══════════════════════ I. Nhân sự, thông báo, hỗ trợ, nhật ký ═══════════════════════

function seedStaffData() {
  const at = vn('01/06', 8);
  const time = (h: number) => new Date(Date.UTC(1970, 0, 1, h, 0));
  const shifts = [
    ['Ca sáng', 8, 12],
    ['Ca chiều', 13, 17],
    ['Ca tối', 17, 21],
  ] as const;
  const templates = shifts.map(([name, from, to]) =>
    add('shiftTemplate', {
      id: uid(),
      tenantId,
      name,
      startTime: time(from),
      endTime: time(to),
      createdAt: at,
    }),
  );
  const staff = Object.values(people).filter((p) => p.place);
  const weekdays = [1, 2, 3, 4, 5, 6];
  // Hai lịch lặp: thủ kho làm ca sáng từ thứ 2 đến thứ 7.
  const series = new Map(
    (['khoHN', 'khoBD'] as const).map((key) => {
      const row = add('workingScheduleSeries', {
        id: uid(),
        tenantId,
        shiftTemplateId: templates[0].id,
        startDate: new Date('2026-11-01'),
        endDate: new Date('2026-12-31'),
        weekdays,
        createdById: people.huy.id,
        createdAt: vn('28/10', 9),
      });
      add('workingScheduleSeriesUser', {
        seriesId: row.id,
        userId: people[key].id,
      });
      return [key as string, row.id as string];
    }),
  );
  for (
    let day = new Date('2026-11-01');
    day <= new Date('2026-12-31');
    day = new Date(day.getTime() + 24 * HOUR)
  ) {
    const isSunday = day.getUTCDay() === 0;
    const past = day < new Date('2026-12-20');
    // Hệ thống giữ MỘT lịch cho mỗi ca mỗi ngày trên toàn shop; người ở mọi địa điểm nằm chung.
    for (const slot of [0, 1, 2]) {
      const [, from, to] = shifts[slot];
      const members = staff.filter((p, i) => {
        // Chi nhánh bán cả tối và Chủ nhật, chia người xen kẽ; kho chỉ làm ca ngày, nghỉ Chủ nhật.
        if (p.place.startsWith('CS'))
          return (i + day.getUTCDate() + slot) % 2 === 0;
        return slot < 2 && !isSunday;
      });
      if (members.length === 0) continue;
      const startAt = new Date(day.getTime() + (from - 7) * HOUR);
      const schedule = add('workingSchedule', {
        id: uid(),
        tenantId,
        managedById: members[0].id,
        shiftTemplateId: templates[slot].id,
        createdById: people.huy.id,
        workDate: day,
        startAt,
        endAt: new Date(day.getTime() + (to - 7) * HOUR),
        status: past ? 'COMPLETED' : 'SCHEDULED',
        createdAt: vn('28/10', 9),
      });
      for (const p of members) {
        add('workingScheduleUser', {
          scheduleId: schedule.id,
          userId: p.id,
          seriesId: slot === 0 ? (series.get(p.key) ?? null) : null,
        });
      }
    }
  }
  const holidays: [string, string, string][] = [
    ['2026-01-01', 'Tết Dương lịch', 'PUBLIC_HOLIDAY'],
    ['2026-02-16', 'Tết Nguyên đán (29 Tết)', 'PUBLIC_HOLIDAY'],
    ['2026-02-17', 'Tết Nguyên đán (mùng 1)', 'PUBLIC_HOLIDAY'],
    ['2026-02-18', 'Tết Nguyên đán (mùng 2)', 'PUBLIC_HOLIDAY'],
    ['2026-04-26', 'Giỗ Tổ Hùng Vương', 'PUBLIC_HOLIDAY'],
    ['2026-04-30', 'Ngày Giải phóng miền Nam', 'PUBLIC_HOLIDAY'],
    ['2026-05-01', 'Quốc tế Lao động', 'PUBLIC_HOLIDAY'],
    ['2026-09-01', 'Nghỉ liền kề Quốc khánh', 'PUBLIC_HOLIDAY'],
    ['2026-09-02', 'Quốc khánh 2/9', 'PUBLIC_HOLIDAY'],
    ['2026-12-31', 'Tổng kết năm IGM', 'COMPANY_HOLIDAY'],
  ];
  for (const [date, name, type] of holidays) {
    add('holiday', {
      id: uid(),
      tenantId,
      date: new Date(date),
      name,
      type,
      source: 'MANUAL',
      createdAt: at,
    });
  }
}

/** Thông báo, ticket, chat AI và nhật ký thao tác, suy ra từ các dòng đã mô phỏng. */
function seedActivity() {
  const all = Object.values(people);
  const orderRows = rows.order;
  const recent = orderRows.filter((o) => o.createdAt >= vn('05/12', 0));
  const notify = (
    recipientId: string | null,
    type: string,
    title: string,
    description: string,
    link: string | null,
    at: Date,
    referenceId?: string,
  ) =>
    add('notification', {
      id: uid(),
      title,
      description,
      type,
      tenantId,
      recipientId,
      link,
      referenceId: referenceId ?? null,
      isRead: at < vn('15/12', 0),
      createdAt: at,
    });
  recent
    .slice(0, 18)
    .forEach((o) =>
      notify(
        o.assigneeId,
        'ORDER_ASSIGNED',
        'Bạn được giao phụ trách đơn',
        `Đơn ${o.code} trị giá ${vnd(o.grandTotal)}`,
        `/sales/orders/${o.id}`,
        o.createdAt,
        o.id,
      ),
    );
  recent
    .slice(-6)
    .forEach((o) =>
      notify(
        people.huy.id,
        'ORDER_ASSIGNED',
        'Đơn hàng mới',
        `Đơn ${o.code} trị giá ${vnd(o.grandTotal)}`,
        `/sales/orders/${o.id}`,
        o.createdAt,
        o.id,
      ),
    );
  for (const o of orderRows.filter((x) => x.status === 'RECEIVED')) {
    notify(
      people.huy.id,
      'ORDER_CASH_AWAITING_REMITTANCE',
      'Tiền mặt chờ shipper nộp',
      `Đơn ${o.code} đã giao, chờ nộp tiền`,
      `/sales/orders/${o.id}`,
      o.deliveredAt,
      o.id,
    );
  }
  notify(
    people.huy.id,
    'ORDER_UNMATCHED_TRANSFER',
    'Có tiền về chưa gắn được đơn',
    'Kiểm tra ở màn Đối soát tiền',
    '/reports/unreconciled',
    vn('17/12', 11, 21),
  );
  notify(
    people.khoHN.id,
    'STOCK_MOVEMENT_IN_TRANSIT',
    'Phiếu chuyển kho đang đi',
    'Hàng đang chuyển tới Cơ sở 1',
    '/exchange/exports',
    vn('18/12', 14, 1),
  );
  notify(
    people.khoBD.id,
    'PRODUCTION_DELIVERY_CREATED',
    'Xưởng tạo phiếu giao',
    'Phiếu giao hàng đang chờ kho nhận',
    '/exchange/imports',
    vn('19/12', 11, 1),
  );
  for (const [title, description, at] of [
    [
      'Cập nhật tính năng sơ đồ kho',
      'iKiot đã bổ sung sơ đồ kho 3D và cất hàng theo serial.',
      vn('01/12', 9),
    ],
    [
      'Bảo trì hệ thống',
      'Hệ thống bảo trì 23:00 - 23:30 ngày 24/12.',
      vn('18/12', 9),
    ],
  ] as [string, string, Date][]) {
    add('notification', {
      id: uid(),
      title,
      description,
      type: 'SYSTEM',
      category: 'SYSTEM',
      targetType: 'ALL',
      isRead: false,
      createdAt: at,
    });
  }

  const ticket = (
    by: Person,
    title: string,
    description: string,
    priority: string,
    status: string,
    at: Date,
    replies: string[],
  ) => {
    const id = uid();
    add('ticket', {
      id,
      ticketId: `TK${hex(10)}`,
      tenantId,
      tenantName: 'Nội thất IGM',
      userId: by.id,
      title,
      description,
      priority,
      status,
      createdAt: at,
    });
    replies.forEach((message, i) => {
      const fromAdmin = i % 2 === 0;
      add('ticketMessage', {
        id: uid(),
        ticketId: id,
        senderId: fromAdmin ? adminId : by.id,
        senderName: fromAdmin ? 'Hỗ trợ iKiot' : by.name,
        senderRole: fromAdmin ? 'ADMIN' : by.systemRole,
        message,
        createdAt: plus(at, (i + 1) * 180),
      });
    });
  };
  ticket(
    people.huy,
    'Kết nối SePay nhận tiền chậm',
    'Có giao dịch về sau vài phút mới ghi nhận.',
    'HIGH',
    'RESOLVED',
    vn('12/10', 9),
    ['Đội hỗ trợ đã kiểm tra, do ngân hàng gửi chậm.', 'Cảm ơn, hiện đã ổn.'],
  );
  ticket(
    people.bhHN1,
    'Không in được hoá đơn khổ K80',
    'Bản in bị lệch lề.',
    'MEDIUM',
    'CLOSED',
    vn('05/11', 14),
    ['Anh/chị chọn lề "Không" khi in giúp ạ.'],
  );
  ticket(
    people.huy,
    'Muốn thêm báo cáo theo danh mục',
    'Cần xem doanh thu theo từng danh mục.',
    'LOW',
    'IN_PROGRESS',
    vn('09/12', 10),
    ['Đã ghi nhận, sẽ có trong bản cập nhật tới.'],
  );
  ticket(
    people.gxHN,
    'App shipper đăng nhập lại liên tục',
    'Phải đăng nhập lại nhiều lần trong ngày.',
    'URGENT',
    'OPEN',
    vn('19/12', 16),
    [],
  );

  const chat = (title: string, question: string, answer: string, at: Date) =>
    add('aIChatHistory', {
      id: uid(),
      tenantId,
      userId: people.huy.id,
      title,
      messages: [
        {
          role: 'user',
          parts: [{ text: question }],
          createdAt: at.toISOString(),
        },
        {
          role: 'model',
          parts: [{ text: answer }],
          createdAt: plus(at, 1).toISOString(),
        },
      ],
      createdAt: at,
    });
  chat(
    'Sản phẩm bán chạy',
    'Sản phẩm nào bán chạy trong tháng 12?',
    'Bạn xem màn Thống kê, chọn tháng 12/2026 để thấy xếp hạng sản phẩm theo số bán ra.',
    vn('18/12', 20),
  );
  chat(
    'Soạn chương trình Tết',
    'Gợi ý khuyến mãi cho dịp Tết.',
    'Bạn có thể giảm 8% cho đơn từ 5.000.000đ, giới hạn tối đa 2.000.000đ.',
    vn('19/12', 21),
  );

  const audit = (
    p: Person,
    action: string,
    resource: string | null,
    details: string,
    at: Date,
  ) =>
    add('auditLog', {
      id: uid(),
      userId: p.id,
      userEmail: p.email,
      userName: p.name,
      userRole: p.systemRole,
      action,
      resource,
      details,
      tenantId,
      tenantName: 'Nội thất IGM',
      ipAddress: `113.160.${20 + (p.phone.charCodeAt(9) % 30)}.${10 + (p.phone.charCodeAt(8) % 80)}`,
      createdAt: at,
      updatedAt: at,
    });
  for (const p of all) {
    for (const date of ['16/12', '18/12', '20/12'])
      audit(
        p,
        'LOGIN',
        null,
        'Đăng nhập hệ thống thành công',
        vn(date, 8, p.phone.charCodeAt(9)),
      );
  }
  const byId = new Map(all.map((p) => [p.id, p]));
  for (const o of orderRows)
    audit(
      byId.get(o.userId)!,
      'CREATE',
      'orders',
      `Tạo đơn hàng ${o.code}`,
      o.createdAt,
    );
  for (const m of rows.stockMovementRequest)
    audit(
      byId.get(m.createdById)!,
      'CREATE',
      'stock_movement',
      `Tạo phiếu kho ${m.movementType}`,
      m.createdAt,
    );
}

// ═══════════════════════ Chạy ═══════════════════════

let adminId = '';

async function main() {
  await seedBase();
  if (await prisma.user.findFirst({ where: { phoneNumber: OWNER_PHONE } })) {
    throw new Error(
      `Shop IGM (${OWNER_PHONE}) đã có trong DB. Xoá dữ liệu shop trước khi seed lại.`,
    );
  }
  adminId = must(
    await prisma.user.findFirst({ where: { systemRole: 'ADMIN' } }),
    'admin',
  ).id;

  await prisma.$transaction(
    async (tx) => {
      await setupShop(tx);
      seedCatalog();
      seedCustomers();
      seedPromotions();

      const orders = parseOrders();
      const plans = buildPlans(orders);
      scheduleSupply(plans);
      scheduleExtras();
      scheduleUnmatched();
      orders.forEach(scheduleOrder);

      // Chạy sự kiện theo thời gian; sự kiện mới phát sinh được chèn đúng chỗ.
      while (timeline.length > 0) {
        let first = 0;
        for (let i = 1; i < timeline.length; i++) {
          if (timeline[i].at < timeline[first].at) first = i;
        }
        const [event] = timeline.splice(first, 1);
        event.run(event.at);
      }

      buildDrawers();
      buildLayouts(plans);
      seedStaffData();
      seedActivity();

      for (const sku of Object.values(skus)) {
        const row = rows.productItem.find((r) => r.id === sku.id)!;
        row.unitSeq = sku.unitSeq;
      }
      // Trung bình giá vốn dòng làm tròn 2 số lẻ cho khớp cột Decimal(12,2).
      for (const item of rows.orderItem) {
        if (item.unitCostPrice !== null)
          item.unitCostPrice = Math.round(item.unitCostPrice * 100) / 100;
      }
      // Cột nợ của NCC = tổng sổ nợ; xưởng đã tạo trước nên cập nhật riêng.
      for (const s of Object.values(suppliers)) {
        const row = rows.supplier.find((r) => r.id === s.id);
        if (row) row.outstandingDebt = s.debt;
        else
          await tx.supplier.update({
            where: { id: s.id },
            data: { outstandingDebt: s.debt },
          });
      }
      for (const table of INSERT_ORDER) {
        const data = rows[table] ?? [];
        for (let i = 0; i < data.length; i += 1000) {
          await (tx[table] as any).createMany({
            data: data.slice(i, i + 1000),
          });
        }
      }
    },
    { timeout: 180_000, maxWait: 20_000 },
  );

  console.log(
    `Đã seed Nội thất IGM: ${rows.order.length} đơn, ${rows.productItem.length} SKU, ${rows.stockUnit.length} serial.`,
  );
  console.log(`Chủ shop ${OWNER_PHONE} / ${PASSWORD}`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
