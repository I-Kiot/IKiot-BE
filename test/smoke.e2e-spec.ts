import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import type { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter';
import { PrismaService } from './../src/prisma/prisma.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { CashDrawerCronService } from './../src/modules/cash-drawer-sessions/cash-drawer-cron.service';
import { STAFF_BASE_PERMISSIONS } from './../src/common/constants/system-role';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from './../src/common/constants/inventory-ledger';
import { assertMoneyInvariants } from './helpers/money-invariants';
import { deleteTenantMoneyTrail } from './helpers/cleanup-money';
import { clearDrawers, seedOpenDrawer } from './helpers/open-drawer';

/** Smoke test các module đã port (Postgres thật). */
jest.setTimeout(120_000);

const PHONE_OWNER = '0987650001';
const PHONE_STAFF = '0987650002';
const EMAIL_OWNER = 'owner@smoke.example.com';
const EMAIL_STAFF = 'staff1@smoke.example.com';
// Admin nền tảng dùng một lần (tenantId null), cho các route chỉ operator mới vào được.
const PHONE_ADMIN = '0987650009';
const TENANT_NAME = 'SmokeTest Shop 25-08';

describe('smoke: products / inventory / staff / stock movements', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: () => request.Agent;

  let ownerToken = '';
  let tenantId = '';
  let branchId = '';
  let warehouseId = '';
  let productId = '';
  let itemAId = '';
  let itemBId = '';
  let supplierId = '';
  let roleId = '';
  let staffId = '';
  let orderId = '';
  let promotionId = '';
  let sessionId = '';
  let secondStaffId = '';
  let adminId = '';
  let shiftTemplateId = '';
  let scheduleId = '';

  const auth = (token = ownerToken) => ({ Authorization: `Bearer ${token}` });
  /** Đăng nhập; chưa xác minh email thì dùng DEV_BYPASS. */
  const loginOk = async (body: Record<string, unknown>) => {
    const res = await http().post('/auth/login').send(body).expect(201);
    if (!res.body.data.requiresOtp) return res;
    return http()
      .post('/auth/login/verify-otp')
      .send({
        challengeToken: res.body.data.challengeToken,
        otpCode: 'DEV_BYPASS',
      })
      .expect(201);
  };
  /** Thêm tồn bằng cách mở lô. */
  const topUp = (locationId: string, productItemId: string, quantity: number) =>
    prisma.$transaction((tx) =>
      app.get(InventoryService).openLot(tx, {
        tenantId,
        locationId,
        productItemId,
        quantity,
        unitCost: 120000,
        sourceType: LotSourceType.SUPPLIER,
        ledger: {
          type: InventoryTxType.IMPORT,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: 'smoke-top-up',
        },
      }),
    );
  const results: string[] = [];
  const note = (line: string) => results.push(line);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);
    http = () => request(app.getHttpServer());

    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();

    console.log('\n===== SMOKE RESULTS =====\n' + results.join('\n'));
  });

  async function cleanup() {
    const tenant = await prisma.tenant.findFirst({
      where: { name: TENANT_NAME },
      select: { id: true },
    });
    if (!tenant) return;
    const t = tenant.id;
    // Dòng sổ két tự ghi trỏ vào phiên: xoá trước phiên.
    await prisma.cashFlow.deleteMany({
      where: { tenantId: t, cashDrawerSessionId: { not: null } },
    });
    await prisma.cashDrawerShiftLog.deleteMany({
      where: { session: { tenantId: t } },
    });
    await prisma.cashDrawerSession.deleteMany({ where: { tenantId: t } });
    await prisma.promotionLog.deleteMany({ where: { tenantId: t } });
    await prisma.orderAppliedPromotion.deleteMany({
      where: { order: { tenantId: t } },
    });
    await prisma.cashFlow.deleteMany({ where: { tenantId: t } });
    await prisma.payment.deleteMany({
      where: { tenantId: t, refundOfPaymentId: { not: null } },
    });
    await prisma.payment.deleteMany({ where: { tenantId: t } });
    await prisma.invoice.deleteMany({ where: { tenantId: t } });
    await prisma.orderItem.deleteMany({ where: { order: { tenantId: t } } });
    await prisma.supplierDebtEntry.deleteMany({ where: { tenantId: t } });
    await prisma.tenantBankingChange.deleteMany({ where: { tenantId: t } });
    await prisma.productItemPriceChange.deleteMany({ where: { tenantId: t } });
    await prisma.cashFlow.deleteMany({ where: { tenantId: t } });
    await prisma.order.deleteMany({ where: { tenantId: t } });
    await prisma.customer.deleteMany({ where: { tenantId: t } });
    await prisma.promotionBranch.deleteMany({
      where: { promotion: { tenantId: t } },
    });
    await prisma.promotionCategory.deleteMany({
      where: { promotion: { tenantId: t } },
    });
    await prisma.promotionProductItem.deleteMany({
      where: { promotion: { tenantId: t } },
    });
    await prisma.promotion.deleteMany({ where: { tenantId: t } });
    await prisma.stockMovementRequestItem.deleteMany({
      where: { request: { tenantId: t } },
    });
    await prisma.stockMovementRequest.deleteMany({ where: { tenantId: t } });
    await prisma.inventoryTransaction.deleteMany({ where: { tenantId: t } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId: t } });
    await prisma.inventory.deleteMany({ where: { tenantId: t } });
    await prisma.productItemSupplier.deleteMany({
      where: { productItem: { tenantId: t } },
    });
    await prisma.productItemImage.deleteMany({
      where: { productItem: { tenantId: t } },
    });
    await prisma.productItemDetail.deleteMany({
      where: { productItem: { tenantId: t } },
    });
    await prisma.productItem.deleteMany({ where: { tenantId: t } });
    await prisma.productImage.deleteMany({
      where: { product: { tenantId: t } },
    });
    await prisma.product.deleteMany({ where: { tenantId: t } });
    await prisma.supplier.deleteMany({ where: { tenantId: t } });
    await prisma.holiday.deleteMany({ where: { tenantId: t } });
    await prisma.workingScheduleUser.deleteMany({
      where: { schedule: { tenantId: t } },
    });
    await prisma.workingSchedule.deleteMany({ where: { tenantId: t } });
    await prisma.workingScheduleSeries.deleteMany({ where: { tenantId: t } });
    await prisma.shiftTemplate.deleteMany({ where: { tenantId: t } });
    await prisma.ticketMessage.deleteMany({
      where: { ticket: { tenantId: t } },
    });
    await prisma.ticket.deleteMany({ where: { tenantId: t } });
    await prisma.aIChatHistory.deleteMany({ where: { tenantId: t } });
    await prisma.notification.deleteMany({ where: { tenantId: t } });
    // Xoá thông báo chung trước tenant.
    await prisma.notification.deleteMany({
      where: { type: 'ANNOUNCEMENT', targetTenants: { some: { tenantId: t } } },
    });
    await prisma.auditLog.deleteMany({ where: { tenantId: t } });
    await prisma.subscriptionHistoryLog.deleteMany({
      where: { subscription: { tenantId: t } },
    });
    await prisma.subscriptionInvoice.deleteMany({ where: { tenantId: t } });
    await prisma.subscription.deleteMany({ where: { tenantId: t } });
    await prisma.location.updateMany({
      where: { tenantId: t },
      data: { managerId: null },
    });
    await prisma.rolePermission.deleteMany({
      where: { role: { tenantId: t } },
    });
    await prisma.userFcmToken.deleteMany({ where: { user: { tenantId: t } } });
    await prisma.user.updateMany({
      where: { tenantId: t },
      data: { roleId: null, locationId: null },
    });
    await prisma.role.deleteMany({ where: { tenantId: t } });
    await prisma.user.deleteMany({ where: { tenantId: t } });
    // Dòng Branch/Warehouse cascade từ Location của chúng.
    await prisma.location.deleteMany({ where: { tenantId: t } });
    await prisma.sepayTransaction.deleteMany({ where: { tenantId: t } });
    await prisma.tenant.deleteMany({ where: { id: t } });
    // Nằm ngoài tenant (tenantId null) nên lệnh xóa ở trên không chạm tới.
    await prisma.notification.deleteMany({
      where: {
        tenantId: null,
        type: {
          in: [
            'SYSTEM_TENANT_BANK_UPDATED',
            'SYSTEM_TICKET_CREATED',
            'ANNOUNCEMENT',
          ],
        },
      },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: adminId || undefined },
    });
    await prisma.user.deleteMany({ where: { phoneNumber: PHONE_ADMIN } });
  }

  it('sets up a tenant on a trial with a branch, a warehouse and a supplier', async () => {
    // Đăng ký chưa cấp token: chủ shop phải nhập mã gửi qua email (ở đây NODE_ENV=test nên DEV_BYPASS).
    const registered = await http()
      .post('/auth/register')
      .send({
        tenantName: TENANT_NAME,
        phoneNumber: PHONE_OWNER,
        email: EMAIL_OWNER,
        password: 'password123',
      })
      .expect(201);
    expect(registered.body.data.requiresOtp).toBe(true);
    expect(registered.body.data).not.toHaveProperty('accessToken');
    const challengeToken: string = registered.body.data.challengeToken;
    tenantId = registered.body.data.user.tenantId;

    // Chưa xác minh thì đăng nhập cũng chỉ ra challenge, không có token.
    const early = await http()
      .post('/auth/login')
      .send({ identifier: EMAIL_OWNER, password: 'password123' })
      .expect(201);
    expect(early.body.data.requiresOtp).toBe(true);
    expect(early.body.data).not.toHaveProperty('accessToken');
    // Đăng nhập lại gắn mã vào challenge mới.
    const liveChallenge: string = early.body.data.challengeToken;
    const stale = await http()
      .post('/auth/login/verify-otp')
      .send({ challengeToken, otpCode: '123456' })
      .expect(400);
    expect(stale.body.code).toBe('OTP_EXPIRED');

    // Trùng email là 409, kể cả khác hoa thường.
    const dupEmailSignup = await http()
      .post('/auth/register')
      .send({
        tenantName: 'SmokeTest Other Shop',
        phoneNumber: '0987650077',
        email: EMAIL_OWNER.toUpperCase(),
        password: 'password123',
      })
      .expect(409);
    expect(dupEmailSignup.body.code).toBe('EMAIL_ALREADY_IN_USE');
    const taken = await http()
      .post('/auth/check-availability')
      .send({ email: EMAIL_OWNER, phoneNumber: '0987650078' })
      .expect(200);
    expect(taken.body.data).toEqual({
      phoneNumberTaken: false,
      emailTaken: true,
      tenantNameTaken: false,
    });

    const wrongOtp = await http()
      .post('/auth/login/verify-otp')
      .send({ challengeToken: liveChallenge, otpCode: '12345' })
      .expect(400);
    expect(wrongOtp.body.code).toBe('OTP_INVALID');
    const verifiedOwner = await http()
      .post('/auth/login/verify-otp')
      .send({ challengeToken: liveChallenge, otpCode: 'DEV_BYPASS' })
      .expect(201);
    ownerToken = verifiedOwner.body.data.accessToken;
    expect(verifiedOwner.body.data.user.emailVerifiedAt).toEqual(
      expect.any(String),
    );
    // Challenge chỉ đổi được một lần, kể cả với DEV_BYPASS.
    const replay = await http()
      .post('/auth/login/verify-otp')
      .send({ challengeToken: liveChallenge, otpCode: 'DEV_BYPASS' })
      .expect(400);
    expect(replay.body.code).toBe('OTP_CHALLENGE_INVALID');
    // Challenge token không phải access token.
    await http().get('/auth/me').set(auth(liveChallenge)).expect(401);
    note(`register: OK tenant=${tenantId.slice(0, 8)}`);

    await http()
      .post('/subscription/free-trial')
      .set(auth())
      .send()
      .expect(201);
    const status = await http()
      .get('/subscription/status')
      .set(auth())
      .expect(200);
    note(
      `subscription: ${status.body.data.status} daysLeft=${status.body.data.daysLeft}`,
    );

    const branch = await http()
      .post('/branches')
      .set(auth())
      .send({ name: 'CN Q1', phoneNumber: ['0987650010'] })
      .expect(201);
    branchId = branch.body.data.id;

    const warehouse = await http()
      .post('/warehouses')
      .set(auth())
      .send({ name: 'Kho Trung Tam', phoneNumber: ['0987650011'] })
      .expect(201);
    warehouseId = warehouse.body.data.id;
    // Kho cũng tạo được đơn, nên có dòng `branches` cùng id, nhưng không lẫn vào danh sách chi nhánh.
    expect(await prisma.branch.count({ where: { id: warehouseId } })).toBe(1);
    const listedBranches = await http()
      .get('/branches')
      .set(auth())
      .expect(200);
    expect(
      listedBranches.body.data.map((row: { id: string }) => row.id),
    ).not.toContain(warehouseId);
    note('branch + warehouse: OK');

    const supplier = await http()
      .post('/suppliers')
      .set(auth())
      .send({ supplierName: 'NCC Alpha', creditLimit: 10_000_000 })
      .expect(201);
    supplierId = supplier.body.data.id;
    note(`supplier: OK creditLimit=${supplier.body.data.creditLimit}`);
  });

  // Mở tồn đầu bằng lô.
  it('creates a product with variants, then opens its stock in lots', async () => {
    const created = await http()
      .post('/products')
      .set(auth())
      .send({
        name: 'Áo thun',
        items: [
          {
            productName: 'Áo thun đỏ',
            productCode: 'AT-RED',
            sku: 'SKU-RED',
            retailPrice: 200000,
            costPrice: 120000,
            productDetails: [{ name: 'Màu', value: 'Đỏ' }],
          },
          {
            productName: 'Áo thun xanh',
            productCode: 'AT-BLUE',
            sku: 'SKU-BLUE',
            retailPrice: 210000,
            costPrice: 130000,
          },
        ],
      })
      .expect(201);

    productId = created.body.data.id;
    itemAId = created.body.data.items.find((i: any) => i.sku === 'SKU-RED').id;
    itemBId = created.body.data.items.find((i: any) => i.sku === 'SKU-BLUE').id;

    expect(created.body.data.totalStock).toBe(0);
    const inventory = app.get(InventoryService);
    for (const [locationId, quantity] of [
      [warehouseId, 50],
      [branchId, 8],
    ] as const) {
      await prisma.$transaction((tx) =>
        inventory.openLot(tx, {
          tenantId,
          locationId,
          productItemId: itemAId,
          quantity,
          unitCost: 120000,
          sourceType: LotSourceType.SUPPLIER,
          ledger: {
            type: InventoryTxType.IMPORT,
            referenceType: InventoryRefType.STOCK_MOVEMENT,
            referenceId: 'smoke-opening',
          },
        }),
      );
    }
    expect(typeof created.body.data.items[0].retailPrice).toBe('number');
    note(
      `POST /products: OK totalStock=${created.body.data.totalStock} items=${created.body.data.items.length} price is number=${typeof created.body.data.items[0].retailPrice === 'number'}`,
    );

    await http()
      .post('/products')
      .set(auth())
      .send({
        name: 'Trùng SKU',
        items: [
          {
            productName: 'x',
            productCode: 'x',
            sku: 'SKU-RED',
            retailPrice: 1,
            costPrice: 1,
          },
        ],
      })
      .expect(409);
    note('POST /products duplicate SKU: 409 OK');

    const rolled = await prisma.product.count({
      where: { tenantId, name: 'Trùng SKU' },
    });
    expect(rolled).toBe(0);
    note('duplicate SKU left no half-created product: OK');

    // Mã hàng và mã vạch duy nhất trong cửa hàng như SKU (2026-11-06); mã vạch trống được lặp lại.
    await prisma.productItem.update({
      where: { id: itemAId },
      data: { barcode: '8930000000017' },
    });
    const clash = (item: Record<string, unknown>) =>
      http()
        .post('/products')
        .set(auth())
        .send({
          name: 'Trùng mã',
          items: [{ productName: 'y', retailPrice: 1, costPrice: 1, ...item }],
        });
    const codeTaken = await clash({ productCode: 'AT-RED' }).expect(409);
    expect(codeTaken.body.code).toBe('PRODUCT_CODE_TAKEN');
    const barcodeTaken = await clash({ barcode: ' 8930000000017 ' }).expect(
      409,
    );
    expect(barcodeTaken.body.code).toBe('BARCODE_TAKEN');
    const sameBarcode = await http()
      .post('/products')
      .set(auth())
      .send({
        name: 'Trùng mã',
        items: [
          { productName: 'y1', barcode: '893X', retailPrice: 1, costPrice: 1 },
          { productName: 'y2', barcode: '893X', retailPrice: 1, costPrice: 1 },
        ],
      })
      .expect(400);
    expect(sameBarcode.body.code).toBe('BARCODE_DUPLICATE_IN_REQUEST');
    // Mã vạch để trống ghi null, nên sửa mặt hàng B với '' không đụng ràng buộc unique.
    await http()
      .patch(`/products/items/${itemBId}`)
      .set(auth())
      .send({ barcode: '' })
      .expect(200);
    const b = await prisma.productItem.findUniqueOrThrow({
      where: { id: itemBId },
    });
    expect(b.barcode).toBeNull();
    note(
      'duplicate product code / barcode refused, blank barcode stored as null: OK',
    );
  });

  it('lists, searches and reads back products', async () => {
    const list = await http().get('/products').set(auth()).expect(200);
    expect(list.body.data[0].totalStock).toBe(58);
    note(
      `GET /products: OK total=${list.body.pagination.total} totalStock=${list.body.data[0].totalStock}`,
    );

    const scoped = await http()
      .get(`/products?locationId=${branchId}`)
      .set(auth())
      .expect(200);
    expect(scoped.body.data[0].totalStock).toBe(8);
    note('GET /products?locationId=branch: totalStock scoped to 8 OK');

    const search = await http()
      .get('/products/search?q=SKU-BL')
      .set(auth())
      .expect(200);
    expect(search.body.data).toHaveLength(1);
    note(`GET /products/search?q=SKU-BL: ${search.body.data.length} hit OK`);

    const items = await http().get('/products/items').set(auth()).expect(200);
    expect(items.body.data).toHaveLength(2);
    note(`GET /products/items: ${items.body.data.length} variants OK`);

    const detail = await http()
      .get(`/products/${productId}`)
      .set(auth())
      .expect(200);
    const red = detail.body.data.items.find((i: any) => i.sku === 'SKU-RED');
    expect(red.stockDetails).toHaveLength(2);
    note(`GET /products/:id: stockDetails=${red.stockDetails.length} OK`);

    // Lọc theo loại địa điểm.
    const byKind = await http()
      .get('/products?locationType=BRANCH')
      .set(auth())
      .expect(200);
    expect(byKind.body.data[0].totalStock).toBe(8);
    note('GET /products?locationType=BRANCH: every branch, totalStock 8 OK');
  });

  it('runs the inventory routes, including the low-stock filter', async () => {
    const all = await http().get('/inventory').set(auth()).expect(200);
    expect(all.body.pagination.total).toBe(2);
    expect(all.body.data[0].location).toBeTruthy();
    note(
      `GET /inventory: ${all.body.pagination.total} rows, location object OK`,
    );

    const branchRow = all.body.data.find(
      (r: any) => r.location.type === 'BRANCH',
    );
    await http()
      .patch(`/inventory/${branchRow.id}/min-stock`)
      .set(auth())
      .send({ minStock: 10 })
      .expect(200);

    const low = await http()
      .get('/inventory?isLowStock=true')
      .set(auth())
      .expect(200);
    expect(low.body.pagination.total).toBe(1);
    note(
      `GET /inventory?isLowStock=true: ${low.body.pagination.total} row (stock 8 <= min 10) OK - Prisma field reference works`,
    );

    const added = await http()
      .post('/inventory')
      .set(auth())
      .send({
        locationId: branchId,
        productItemId: itemBId,
      })
      .expect(201);
    await http()
      .post('/inventory')
      .set(auth())
      .send({
        locationId: branchId,
        productItemId: itemBId,
      })
      .expect(409);
    note('POST /inventory + duplicate: 201 then 409 OK');

    const removed = await http()
      .delete(`/inventory/${added.body.data.id}`)
      .set(auth())
      .expect(200);
    expect(removed.body).toEqual({ success: true });
    note('DELETE /inventory/:id → {success:true} OK');

    await http().delete(`/inventory/${branchRow.id}`).set(auth()).expect(400);
    note('DELETE /inventory/:id with stock > 0: 400 OK');
  });

  it('manages a staff account end to end', async () => {
    const role = await http()
      .post('/roles')
      .set(auth())
      .send({
        name: 'Thu ngân',
        permissions: [
          { resource: 'stock_movement', action: 'create' },
          { resource: 'stock_movement', action: 'read' },
          { resource: 'stock_movement', action: 'update' },
          { resource: 'stock_movement', action: 'approve' },
          { resource: 'stock_movement', action: 'receive' },
        ],
      })
      .expect(201);
    roleId = role.body.data.id;

    await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: '0651234567',
        email: 'voip@smoke.example.com',
        roleId,
        branchId,
      })
      .expect(400);

    const noWorkplace = await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: '0987650009',
        email: 'nowork@smoke.example.com',
        roleId,
      })
      .expect(400);
    expect(noWorkplace.body.code).toBe('STAFF_WORKPLACE_REQUIRED');
    note('POST /users with VoIP prefix 065: 400 OK (phone validator wired)');

    // Tuyển và cấp đăng nhập là hai lệnh.
    const staff = await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: PHONE_STAFF,
        email: EMAIL_STAFF,
        roleId,
        branchId,
      })
      .expect(201);
    staffId = staff.body.data.id;
    expect(staff.body.data.status).toBe('INACTIVE');

    const beforeAccount = await prisma.user.findUnique({
      where: { id: staffId },
      select: { password: true },
    });
    expect(beforeAccount?.password).toBeNull();
    // Chưa có mật khẩu nghĩa là không đăng nhập được, dù đúng số điện thoại.
    await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_STAFF, password: 'password123' })
      .expect(401);

    // Trường password trên POST /users bị loại bỏ.
    expect(staff.body.data).not.toHaveProperty('password');

    await http()
      .post(`/users/${staffId}/account`)
      .set(auth())
      .send({ newPassword: 'password123', reEnterPassword: 'password123' })
      .expect(201);
    const activated = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'password123',
    });
    expect(activated.body.data.accessToken).toEqual(expect.any(String));
    note('hire → INACTIVE, no login; POST /users/:id/account activates OK');

    const list = await http().get('/users').set(auth()).expect(200);
    expect(list.body.pagination.total).toBe(1);
    note(
      `GET /users: paginated, total=${list.body.pagination.total} (owner excluded) OK`,
    );

    const searched = await http()
      .get('/users?search=098765')
      .set(auth())
      .expect(200);
    expect(searched.body.pagination.total).toBe(1);
    note('GET /users?search: OK');

    // Tuyển bị giới hạn theo gói.
    await prisma.subscription.updateMany({
      where: { tenantId },
      data: { quotaSnapshotMaxUsers: 1 },
    });
    const overQuota = await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: '0987650008',
        email: 'quota@smoke.example.com',
        roleId,
        branchId,
      })
      .expect(400);
    expect(overQuota.body.code).toBe('PLAN_QUOTA_EXCEEDED');
    await prisma.subscription.updateMany({
      where: { tenantId },
      data: { quotaSnapshotMaxUsers: 10 },
    });
    note('POST /users past the plan seat limit: 400 OK');

    // Email duy nhất, kiểm khi tuyển.
    await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({ email: 'An.Tran@Example.com' })
      .expect(200);
    const dupEmail = await http()
      .post('/users')
      .set(auth())
      // Cố ý khác chữ hoa/thường: @NormalizeEmail chuyển về chữ thường trước khi so sánh.
      .send({
        phoneNumber: '0987650008',
        email: 'an.tran@example.com',
        roleId,
        branchId,
      })
      .expect(409);
    expect(dupEmail.body.code).toBe('EMAIL_ALREADY_IN_USE');
    note('POST /users with an email already in use: 409 OK (case-folded)');

    await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({
        profile: {
          firstName: 'Trần',
          lastName: 'An',
          identificationId: '079195001234',
          gender: 'MALE',
        },
      })
      .expect(400);
    note('PATCH /users/:id CCCD vs gender mismatch: 400 OK');

    const updated = await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({
        profile: {
          firstName: 'Trần',
          lastName: 'An',
          identificationId: '079195001234',
          gender: 'FEMALE',
          dob: '1995-03-04',
        },
        warehouseId,
      })
      .expect(200);
    expect(updated.body.data.branchId).toBeNull();
    expect(updated.body.data.warehouseId).toBe(warehouseId);
    expect(updated.body.data.profile.identificationId).toBe('079195001234');
    note('PATCH /users/:id profile + posting swap (branch cleared): OK');

    await http()
      .patch(`/users/${staffId}/account/deactivate`)
      .set(auth())
      .expect(200);
    const afterDeactivate = await prisma.user.findUnique({
      where: { id: staffId },
      select: { status: true, password: true },
    });
    expect(afterDeactivate?.status).toBe('INACTIVE');
    expect(afterDeactivate?.password).toBeNull();
    note('deactivate: status INACTIVE + password cleared OK');

    await http()
      .post(`/users/${staffId}/account`)
      .set(auth())
      .send({ newPassword: 'newpass123', reEnterPassword: 'nope' })
      .expect(400);
    await http()
      .post(`/users/${staffId}/account`)
      .set(auth())
      .send({ newPassword: 'newpass123', reEnterPassword: 'newpass123' })
      .expect(201);
    note('re-activate account (mismatch 400, then 201) OK');

    // Đưa họ về lại chi nhánh cho kịch bản phiếu chuyển kho bên dưới.
    await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({ branchId })
      .expect(200);
  });

  it('runs an EXPORT movement from warehouse to branch', async () => {
    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'EXPORT',
        fromLocationId: warehouseId,
        toLocationId: branchId,
        details: [{ productItemId: itemAId, quantity: 20 }],
      })
      .expect(201);
    const id = created.body.data.id;
    expect(created.body.data.status).toBe('DRAFT');
    expect(created.body.data.totalPrice).toBe(20 * 120000);
    note(
      `POST /stock-movements EXPORT: DRAFT, totalPrice=${created.body.data.totalPrice} (cost price defaulted) OK`,
    );

    await http().patch(`/stock-movements/${id}/ship`).set(auth()).expect(409);
    note('ship from DRAFT: 409 OK (state machine enforced)');

    await http().patch(`/stock-movements/${id}/open`).set(auth()).expect(200);
    await http().patch(`/stock-movements/${id}/close`).set(auth()).expect(200);
    await http().patch(`/stock-movements/${id}/ship`).set(auth()).expect(200);

    const afterShip = await prisma.inventory.findFirst({
      where: { tenantId, locationId: warehouseId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(afterShip?.stock).toBe(30);
    note(`ship: warehouse 50 → ${afterShip?.stock} OK`);

    // Giao thiếu: 18 trên 20 về tới nơi.
    await http()
      .patch(`/stock-movements/${id}/receive`)
      .set(auth())
      .send({ details: [{ productItemId: itemAId, receivedQuantity: 18 }] })
      .expect(200);

    const atBranch = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(atBranch?.stock).toBe(26);
    note(`receive 18 of 20: branch 8 → ${atBranch?.stock} OK (short delivery)`);
  });

  it('returns stock when an in-transit movement is cancelled', async () => {
    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'EXPORT',
        fromLocationId: warehouseId,
        toLocationId: branchId,
        details: [{ productItemId: itemAId, quantity: 5 }],
      })
      .expect(201);
    const id = created.body.data.id;

    await http().patch(`/stock-movements/${id}/open`).set(auth()).expect(200);
    await http().patch(`/stock-movements/${id}/close`).set(auth()).expect(200);
    await http().patch(`/stock-movements/${id}/ship`).set(auth()).expect(200);
    await http().patch(`/stock-movements/${id}/cancel`).set(auth()).expect(200);

    const back = await prisma.inventory.findFirst({
      where: { tenantId, locationId: warehouseId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(back?.stock).toBe(30);
    note(`cancel while IN_TRANSIT: warehouse back to ${back?.stock} OK`);
  });

  it('refuses to ship more than the source holds', async () => {
    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'EXPORT',
        fromLocationId: warehouseId,
        toLocationId: branchId,
        details: [{ productItemId: itemAId, quantity: 9999 }],
      })
      .expect(400);
    expect(created.body.code).toBe('INSUFFICIENT_STOCK');
    note('create EXPORT beyond stock: 400 OK');
  });

  it('runs an IMPORT and enforces the supplier credit limit', async () => {
    const overLimit = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierId,
        toLocationId: warehouseId,
        details: [
          { productItemId: itemAId, quantity: 100, importPrice: 150000 },
        ],
      })
      .expect(400);
    expect(overLimit.body.code).toBe('SUPPLIER_CREDIT_LIMIT_EXCEEDED');
    note('IMPORT over credit limit (15m > 10m): 400 OK');

    await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierId,
        toLocationId: warehouseId,
        details: [{ productItemId: itemAId, quantity: 1, importPrice: 900000 }],
      })
      .expect(400);
    note('IMPORT with importPrice > retailPrice: 400 OK');

    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierId,
        toLocationId: warehouseId,
        details: [
          { productItemId: itemBId, quantity: 60, importPrice: 130000 },
        ],
      })
      .expect(201);
    expect(created.body.data.status).toBe('PENDING');

    await http()
      .patch(`/stock-movements/${created.body.data.id}/ship`)
      .set(auth())
      .send({})
      .expect(200);

    await http()
      .patch(`/stock-movements/${created.body.data.id}/receive`)
      .set(auth())
      .send({ details: [{ productItemId: itemBId, receivedQuantity: 60 }] })
      .expect(200);

    const supplier = await prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { outstandingDebt: true },
    });
    expect(Number(supplier?.outstandingDebt)).toBe(7_800_000);
    note(
      `IMPORT received: supplier debt = ${Number(supplier?.outstandingDebt)} (60 × 130k) OK`,
    );

    const stocked = await prisma.inventory.findFirst({
      where: { tenantId, locationId: warehouseId, productItemId: itemBId },
      select: { stock: true },
    });
    expect(stocked?.stock).toBe(60);
    note(
      `IMPORT created the inventory line that did not exist: stock=${stocked?.stock} OK (adjustStock upsert)`,
    );

    const linked = await prisma.productItemSupplier.count({
      where: { productItemId: itemBId, supplierId },
    });
    expect(linked).toBe(1);
    note('IMPORT linked the supplier to the received variant OK');

    // Không gửi vì người nhận chính là người vừa nhận hàng.
    const selfWarned = await prisma.notification.count({
      where: { tenantId, title: { contains: 'hạn mức' } },
    });
    expect(selfWarned).toBe(0);
    note(
      'credit warning suppressed when the owner receives the goods themselves: OK (actor excluded, same as old)',
    );
  });

  it('warns the owner when somebody else pushes the debt past 75%', async () => {
    const supplierB = await http()
      .post('/suppliers')
      .set(auth())
      .send({ supplierName: 'NCC Beta', creditLimit: 1_000_000 })
      .expect(201);

    // Chuyển nhân viên sang kho để họ được nhận hàng ở đó.
    await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({ warehouseId })
      .expect(200);

    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierB.body.data.id,
        toLocationId: warehouseId,
        details: [{ productItemId: itemBId, quantity: 8, importPrice: 100000 }],
      })
      .expect(201);

    // Nhân viên chỉ nhận được sau khi chủ shop chuyển đơn sang đang vận chuyển.
    await http()
      .patch(`/stock-movements/${created.body.data.id}/ship`)
      .set(auth())
      .send({})
      .expect(200);

    const login = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });

    await http()
      .patch(`/stock-movements/${created.body.data.id}/receive`)
      .set(auth(login.body.data.accessToken))
      .send({ details: [{ productItemId: itemBId, receivedQuantity: 8 }] })
      .expect(200);

    const warned = await prisma.notification.count({
      where: { tenantId, title: { contains: 'hạn mức' } },
    });
    expect(warned).toBe(1);
    note(
      `credit warning: staff receipt pushes NCC Beta to 80% of limit → ${warned} notification to the owner OK`,
    );

    // Kích hoạt theo cạnh: lần nhận thứ hai nằm trên ngưỡng phải giữ im lặng.
    const again = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierB.body.data.id,
        toLocationId: warehouseId,
        details: [{ productItemId: itemBId, quantity: 1, importPrice: 100000 }],
      })
      .expect(201);
    await http()
      .patch(`/stock-movements/${again.body.data.id}/ship`)
      .set(auth())
      .send({})
      .expect(200);
    await http()
      .patch(`/stock-movements/${again.body.data.id}/receive`)
      .set(auth(login.body.data.accessToken))
      .send({ details: [{ productItemId: itemBId, receivedQuantity: 1 }] })
      .expect(200);

    const stillOne = await prisma.notification.count({
      where: { tenantId, title: { contains: 'hạn mức' } },
    });
    expect(stillOne).toBe(1);
    note(
      'second receipt above the line: still 1 notification OK (edge-triggered, no spam)',
    );

    await http()
      .patch(`/users/${staffId}`)
      .set(auth())
      .send({ branchId })
      .expect(200);
  });

  it('claims every stock-movement transition: two receipts at once raise stock and debt once, and the actors are written', async () => {
    const ownerId = (
      await prisma.user.findFirstOrThrow({
        where: { tenantId, systemRole: 'TENANT_OWNER' },
        select: { id: true },
      })
    ).id;
    const before = await prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
      select: { outstandingDebt: true },
    });
    const stockOf = async () =>
      (
        await prisma.inventory.findFirst({
          where: { tenantId, locationId: warehouseId, productItemId: itemBId },
          select: { stock: true },
        })
      )?.stock ?? 0;
    const stockBefore = await stockOf();

    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierId,
        toLocationId: warehouseId,
        details: [{ productItemId: itemBId, quantity: 2, importPrice: 50000 }],
      })
      .expect(201);
    const id = created.body.data.id as string;
    await http()
      .patch(`/stock-movements/${id}/ship`)
      .set(auth())
      .send({})
      .expect(200);
    const receive = () =>
      http()
        .patch(`/stock-movements/${id}/receive`)
        .set(auth())
        .send({ details: [{ productItemId: itemBId, receivedQuantity: 2 }] });
    const [first, second] = await Promise.all([receive(), receive()]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(loser.body.code).toBe('STOCK_MOVEMENT_CONFLICT');

    expect(await stockOf()).toBe(stockBefore + 2);
    const after = await prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
      select: { outstandingDebt: true },
    });
    expect(Number(after.outstandingDebt) - Number(before.outstandingDebt)).toBe(
      100000,
    );
    const row = await prisma.stockMovementRequest.findUniqueOrThrow({
      where: { id },
    });
    expect(row.status).toBe('RECEIVED');
    expect(row.receivedById).toBe(ownerId);
    expect(row.receivedAt).not.toBeNull();
    const winner = first.status === 200 ? first : second;
    expect(winner.body.data.receivedBy.id).toBe(ownerId);

    // Hai lần huỷ: một thắng (và ghi người huỷ), một nhận 409; huỷ phiếu đã RECEIVED bị từ chối như cũ.
    const draft = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'IMPORT',
        fromSupplierId: supplierId,
        toLocationId: warehouseId,
        details: [{ productItemId: itemBId, quantity: 1, importPrice: 50000 }],
      })
      .expect(201);
    const cancels = await Promise.all([
      http().patch(`/stock-movements/${draft.body.data.id}/cancel`).set(auth()),
      http().patch(`/stock-movements/${draft.body.data.id}/cancel`).set(auth()),
    ]);
    expect(cancels.map((r) => r.status).sort()).toEqual([200, 409]);
    const cancelled = await prisma.stockMovementRequest.findUniqueOrThrow({
      where: { id: draft.body.data.id },
    });
    expect(cancelled.cancelledById).toBe(ownerId);
    expect(cancelled.cancelledAt).not.toBeNull();
    note(
      'stock movement: concurrent receive → 1×200 + 1×409, stock and NCC debt raised once, actors written; concurrent cancel → 1×200 + 1×409 OK',
    );
  });

  it('keeps an append-only supplier debt ledger and a product price history', async () => {
    const ownerId = (
      await prisma.user.findFirstOrThrow({
        where: { tenantId, systemRole: 'TENANT_OWNER' },
        select: { id: true },
      })
    ).id;
    // Mọi lần nợ tăng đã có một dòng CHARGE kèm chứng từ và người nhận hàng.
    const charges = await prisma.supplierDebtEntry.findMany({
      where: { supplierId, entryType: 'CHARGE' },
      orderBy: { createdAt: 'asc' },
    });
    expect(charges.length).toBeGreaterThanOrEqual(2);
    expect(charges[0].referenceType).toBe('STOCK_MOVEMENT');
    expect(charges[0].createdById).toBe(ownerId);
    expect(Number(charges[0].amount)).toBe(7_800_000);
    expect(Number(charges[0].balanceAfter)).toBe(7_800_000);

    // Trả nợ: tiền mặt của chủ (quỹ OWNER) mặc định, kèm một dòng PAYMENT gắn dòng thu chi.
    const paid = await http()
      .post(`/suppliers/${supplierId}/payments`)
      .set(auth())
      .send({ amount: 100000 })
      .expect(200);
    expect(paid.body.data.paymentTransaction.fund).toBe('OWNER');
    const history = await http()
      .get(`/suppliers/${supplierId}/debt-entries`)
      .set(auth())
      .expect(200);
    expect(history.body.data[0].entryType).toBe('PAYMENT');
    expect(Number(history.body.data[0].amount)).toBe(-100000);
    expect(history.body.data[0].cashFlowId).toBe(
      paid.body.data.paymentTransaction.id,
    );
    expect(history.body.data[0].createdBy.id).toBe(ownerId);
    const total = await prisma.supplierDebtEntry.aggregate({
      where: { supplierId },
      _sum: { amount: true },
    });
    const supplier = await prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
    });
    expect(Number(total._sum.amount)).toBe(Number(supplier.outstandingDebt));

    // Kho không có két; trả nợ từ két thì chi nhánh phải đang mở két.
    await http()
      .post(`/suppliers/${supplierId}/payments`)
      .set(auth())
      .send({ amount: 50000, locationId: warehouseId })
      .expect(400);
    await http()
      .post(`/suppliers/${supplierId}/payments`)
      .set(auth())
      .send({ amount: 50000, locationId: branchId })
      .expect(409);
    await seedOpenDrawer(prisma, { tenantId, branchId, userId: ownerId });
    const drawerPaid = await http()
      .post(`/suppliers/${supplierId}/payments`)
      .set(auth())
      .send({ amount: 50000, locationId: branchId })
      .expect(200);
    expect(drawerPaid.body.data.paymentTransaction.fund).toBe('DRAWER');
    expect(drawerPaid.body.data.paymentTransaction.locationId).toBe(branchId);

    // Sổ chỉ ghi thêm: UPDATE bị trigger chặn.
    await expect(
      prisma.supplierDebtEntry.update({
        where: { id: charges[0].id },
        data: { amount: 1 },
      }),
    ).rejects.toThrow();

    // Lịch sử giá: tạo, sửa, sửa lại giá cũ.
    const initial = await prisma.productItemPriceChange.findMany({
      where: { productItemId: itemAId },
    });
    expect(initial.map((r) => r.field).sort()).toEqual([
      'COST_PRICE',
      'RETAIL_PRICE',
    ]);
    expect(initial.every((r) => r.fromValue === null)).toBe(true);
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({ retailPrice: 205000, costPrice: 101000 })
      .expect(200);
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({ retailPrice: 205000 })
      .expect(200);
    const prices = await http()
      .get(`/products/items/${itemAId}/price-history?field=RETAIL_PRICE`)
      .set(auth())
      .expect(200);
    expect(prices.body.data).toHaveLength(2);
    expect(Number(prices.body.data[0].fromValue)).toBe(200000);
    expect(Number(prices.body.data[0].toValue)).toBe(205000);
    expect(prices.body.data[0].changedBy.id).toBe(ownerId);
    // Lọc theo ngày: ngày lịch Việt Nam hôm nay có cả hai lần đổi, hôm qua thì không có.
    const todayVn = new Date(Date.now() + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const yesterdayVn = new Date(Date.now() + 7 * 3_600_000 - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const pricesToday = await http()
      .get(`/products/items/${itemAId}/price-history`)
      .query({ field: 'RETAIL_PRICE', fromDate: todayVn, toDate: todayVn })
      .set(auth())
      .expect(200);
    expect(pricesToday.body.data).toHaveLength(2);
    const pricesBefore = await http()
      .get(`/products/items/${itemAId}/price-history`)
      .query({ toDate: yesterdayVn })
      .set(auth())
      .expect(200);
    expect(pricesBefore.body.data).toHaveLength(0);
    // Trả giá về như cũ: các ca bán hàng phía sau tính tiền theo giá này.
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({
        retailPrice: Number(
          initial.find((r) => r.field === 'RETAIL_PRICE')!.toValue,
        ),
        costPrice: Number(
          initial.find((r) => r.field === 'COST_PRICE')!.toValue,
        ),
      })
      .expect(200);
    note('supplier debt ledger + price history: OK');
  });

  it('deletes an attribute only when no other variant uses it', async () => {
    const size = await http()
      .post(`/products/${productId}/attributes`)
      .set(auth())
      .send({ name: 'Size', unit: 'cỡ' })
      .expect(201);
    const sizeId: string = size.body.data.id;
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({
        productDetails: [
          { name: 'Màu', value: 'Đỏ' },
          { name: 'Size', value: 'M' },
        ],
      })
      .expect(200);
    await http()
      .patch(`/products/items/${itemBId}`)
      .set(auth())
      .send({ productDetails: [{ name: 'Size', value: 'L' }] })
      .expect(200);

    // Phiên bản xanh còn giá trị Size: không xoá được từ màn của phiên bản đỏ.
    const refused = await http()
      .delete(`/products/${productId}/attributes/${sizeId}`)
      .query({ itemId: itemAId })
      .set(auth())
      .expect(409);
    expect(refused.body.code).toBe('PRODUCT_ATTRIBUTE_IN_USE');

    await http()
      .patch(`/products/items/${itemBId}`)
      .set(auth())
      .send({ productDetails: [] })
      .expect(200);
    await http()
      .delete(`/products/${productId}/attributes/${sizeId}`)
      .query({ itemId: itemAId })
      .set(auth())
      .expect(200);

    const detail = await http()
      .get(`/products/${productId}`)
      .set(auth())
      .expect(200);
    expect(
      detail.body.data.attributes.map((a: { name: string }) => a.name),
    ).not.toContain('Size');
    const red = detail.body.data.items.find((i: any) => i.id === itemAId);
    expect(red.details.map((d: { name: string }) => d.name)).toEqual(['Màu']);

    const missing = await http()
      .delete(`/products/${productId}/attributes/${sizeId}`)
      .set(auth())
      .expect(404);
    expect(missing.body.code).toBe('PRODUCT_ATTRIBUTE_NOT_FOUND');
    note('attribute delete guard: OK');
  });

  it('refuses an edit made on a stale copy (optimistic lock)', async () => {
    // Hai người cùng mở phiên bản đỏ: cùng một `updatedAt`.
    const opened = await http()
      .get(`/products/${productId}`)
      .set(auth())
      .expect(200);
    const red = opened.body.data.items.find((i: any) => i.id === itemAId);
    const seen: string = red.updatedAt;

    // Người thứ nhất lưu.
    const first = await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({ description: 'Sửa lần 1', expectedUpdatedAt: seen })
      .expect(200);
    expect(first.body.data.updatedAt).not.toBe(seen);

    // Người thứ hai lưu trên bản cũ: thua, mô tả giữ của người thứ nhất.
    const stale = await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({ description: 'Sửa lần 2', expectedUpdatedAt: seen })
      .expect(409);
    expect(stale.body.code).toBe('PRODUCT_EDIT_STALE');

    // Tải lại rồi lưu thì được.
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({
        description: 'Sửa lần 2',
        expectedUpdatedAt: first.body.data.updatedAt,
      })
      .expect(200);

    // Hai lần sửa cùng lúc trên cùng một bản: đúng một lần thắng.
    const now = await http()
      .get(`/products/${productId}`)
      .set(auth())
      .expect(200);
    const race = await Promise.all(
      ['A', 'B'].map((tag) =>
        http()
          .patch(`/products/items/${itemAId}`)
          .set(auth())
          .send({
            description: `Đua ${tag}`,
            expectedUpdatedAt: now.body.data.items.find(
              (i: any) => i.id === itemAId,
            ).updatedAt,
          }),
      ),
    );
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);

    // Sản phẩm cũng vậy.
    const productSeen: string = now.body.data.updatedAt;
    await http()
      .patch(`/products/${productId}`)
      .set(auth())
      .send({ isManufacturable: false, expectedUpdatedAt: productSeen })
      .expect(200);
    const staleProduct = await http()
      .patch(`/products/${productId}`)
      .set(auth())
      .send({ isManufacturable: true, expectedUpdatedAt: productSeen })
      .expect(409);
    expect(staleProduct.body.code).toBe('PRODUCT_EDIT_STALE');

    // Không gửi expectedUpdatedAt thì như cũ (nhập file, app cũ).
    await http()
      .patch(`/products/items/${itemAId}`)
      .set(auth())
      .send({ description: null })
      .expect(200);
    note('optimistic lock on product / item edit: OK');
  });

  it('runs an ADJUST stocktake', async () => {
    const created = await http()
      .post('/stock-movements')
      .set(auth())
      .send({
        movementType: 'ADJUST',
        fromLocationId: branchId,
        details: [{ productItemId: itemAId, receivedQuantity: 24 }],
      })
      .expect(201);
    expect(created.body.data.status).toBe('PENDING');
    expect(created.body.data.details[0].quantity).toBe(26);
    note(
      `POST ADJUST: system quantity filled in from inventory = ${created.body.data.details[0].quantity} OK`,
    );

    await http()
      .patch(`/stock-movements/${created.body.data.id}/approve-adjust`)
      .set(auth())
      .expect(200);

    const after = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(after?.stock).toBe(24);
    note(`approve-adjust: branch 26 → ${after?.stock} (shrinkage of 2) OK`);
  });

  it('keeps a staff account inside its own location', async () => {
    const login = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = login.body.data.accessToken;

    const list = await http()
      .get('/stock-movements')
      .set(auth(staffToken))
      .expect(200);
    note(
      `staff GET /stock-movements: sees ${list.body.pagination.total} of the tenant's movements (own branch only)`,
    );

    // Phiếu chuyển lập được từ một trong hai đầu; kiểm kho chỉ tại nơi đếm.
    await http()
      .post('/stock-movements')
      .set(auth(staffToken))
      .send({
        movementType: 'ADJUST',
        fromLocationId: warehouseId,
        details: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(403);
    note('staff filing a stocktake at another location: 403 OK');

    // `products:read` là quyền nền, `suppliers:read` không.
    await http().get('/suppliers').set(auth(staffToken)).expect(403);
    note('staff without suppliers:read on /suppliers: 403 OK');
  });

  it('rings up a cash sale, computing the total server-side', async () => {
    const before = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });

    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 500_000,
        // Cố ý KHÔNG gửi grandTotal - và nếu gửi thì cũng bị bỏ qua.
        items: [{ productItemId: itemAId, quantity: 2 }],
      })
      .expect(201);

    expect(sale.body.data.order.grandTotal).toBe(400_000);
    expect(sale.body.data.order.change).toBe(100_000);
    expect(sale.body.data.order.status).toBe('COMPLETED');
    expect(sale.body.data.order.paymentReference).toMatch(/^ORD/);
    orderId = sale.body.data.order.id;
    note(
      `POST /orders CASH: total computed = ${sale.body.data.order.grandTotal}, change ${sale.body.data.order.change}, ref ${sale.body.data.order.paymentReference} OK`,
    );

    const after = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(after!.stock).toBe(before!.stock - 2);
    note(`sale decremented branch stock ${before!.stock} → ${after!.stock} OK`);

    // Tiền mặt có tiền thối là hai dòng: ngăn kéo nhận tờ tiền và trả lại một phần.
    const flows = await prisma.cashFlow.findMany({
      where: {
        tenantId,
        paymentReference: sale.body.data.order.paymentReference,
      },
      select: {
        flowType: true,
        category: true,
        amount: true,
        orderId: true,
        paymentId: true,
      },
    });
    expect(flows).toHaveLength(2);
    const income = flows.find((f) => f.flowType === 'INCOME')!;
    const expense = flows.find((f) => f.flowType === 'EXPENSE')!;
    expect(Number(income.amount)).toBe(500_000);
    expect(Number(expense.amount)).toBe(100_000);
    // Từ Phase 3 đơn quầy có Payment như mọi đơn: dòng thối cũng gắn đơn và khoản của nó (quyết định 7).
    expect(income).toMatchObject({ category: 'ORDER_PAYMENT', orderId });
    expect(expense).toMatchObject({ category: 'SALE_CHANGE', orderId });
    expect(income.paymentId).not.toBeNull();
    expect(expense.paymentId).not.toBeNull();
    const payments = await prisma.payment.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    expect(payments.map((p) => [p.kind, p.status, Number(p.amount)])).toEqual([
      ['FULL', 'PAID', 500_000],
      ['CHANGE', 'PAID', 100_000],
    ]);
    expect(payments[1].refundOfPaymentId).toBe(payments[0].id);
    expect(sale.body.data.order.payments).toHaveLength(2);
    expect(sale.body.data.order.paymentStatus).toBe('PAID');
    note(
      'cash flows: INCOME 500k + EXPENSE 100k change, both linked to the order and to their Payment (FULL + CHANGE) OK',
    );
  });

  it('computes the total on the server; a negotiated unit price is recorded, a claimed total is not', async () => {
    // Từ 2026-12-14 quầy nhận giá thoả thuận (`items[].unitPrice`) như form tạo đơn; tổng tiền vẫn do server tính.
    await topUp(branchId, itemAId, 4);

    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 400_000,
        grandTotal: 1,
        items: [{ productItemId: itemAId, quantity: 2, unitPrice: 150_000 }],
      })
      .expect(201);

    expect(sale.body.data.order.grandTotal).toBe(300_000);
    expect(sale.body.data.order.items[0].unitPrice).toBe(150_000);
    note(
      'POST /orders/pos: giá thoả thuận 150.000 được ghi, grandTotal client gửi bị bỏ OK',
    );

    const listed = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 400_000,
        items: [{ productItemId: itemAId, quantity: 2 }],
      })
      .expect(201);
    expect(listed.body.data.order.grandTotal).toBe(400_000);
    expect(listed.body.data.order.items[0].unitPrice).toBe(200_000);
    note('POST /orders/pos không gửi đơn giá → giá bán lẻ 200.000 OK');

    // Giảm tay cả đơn không vượt giá trị đơn.
    await topUp(branchId, itemAId, 1);
    const capped = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        discountType: 'ORDER',
        discountValue: 999_999_999,
        customerPay: 0,
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(201);
    expect(capped.body.data.order.grandTotal).toBe(0);
    expect(Number(capped.body.data.order.discountValue)).toBe(999_999_999);
    note('giảm giá cả đơn vượt mức: tổng kẹp ở 0, không âm OK');
  });

  it('does not multiply a promotion across duplicate lines', async () => {
    // Khuyến mãi phân bổ theo dòng, không theo variant.
    await topUp(branchId, itemAId, 10);

    const promo = await http()
      .post('/promotions')
      .set(auth())
      .send({
        promoName: 'Giảm 10% toàn đơn',
        discountType: 'PERCENT',
        discountValue: 10,
        startDate: new Date(Date.now() - 86_400_000).toISOString(),
        endDate: new Date(Date.now() + 86_400_000).toISOString(),
        status: 'ACTIVE',
        applicableRule: { type: 'all' },
      })
      .expect(201);

    // Mười dòng riêng, cùng biến thể - đúng như quầy quét từng món một.
    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 1_800_000,
        items: Array.from({ length: 10 }, () => ({
          productItemId: itemAId,
          quantity: 1,
        })),
        appliedPromotions: [{ promotionId: promo.body.data.id }],
      })
      .expect(201);

    // 10 × 200.000 = 2.000.000, trừ 10% = 1.800.000.
    expect(sale.body.data.order.grandTotal).toBe(1_800_000);
    expect(Number(sale.body.data.order.discountValue)).toBe(200_000);
    const perLine = sale.body.data.order.items.map((line: any) =>
      Number(line.discountAmount),
    );
    expect(perLine).toHaveLength(10);
    expect(perLine.every((amount: number) => amount === 20_000)).toBe(true);
    note(
      `10 dòng cùng SKU + KM 10%: tổng ${sale.body.data.order.grandTotal}, mỗi dòng giảm 20.000 (không phải 0đ) OK`,
    );

    // Đơn quầy đã ghi lượt dùng (promotion_logs) cùng transaction, nên xoá log trước khuyến mãi.
    await prisma.promotionLog.deleteMany({
      where: { promotionId: promo.body.data.id },
    });
    await prisma.promotion.delete({ where: { id: promo.body.data.id } });
  });

  it('refuses a sale the branch cannot cover, and one the customer underpays', async () => {
    await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        items: [{ productItemId: itemAId, quantity: 9999 }],
      })
      .expect(400);
    note('POST /orders beyond branch stock: 400 OK');

    await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 1_000,
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(400);
    note('POST /orders with customerPay below the total: 400 OK');
  });

  it('returns a completed sale, putting stock and money back', async () => {
    const before = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });

    await http()
      .patch(`/orders/${orderId}/status`)
      .set(auth())
      .send({ status: 'CANCELLED' })
      .expect(409);
    note('COMPLETED → CANCELLED: 409 OK (not a legal transition)');

    await http()
      .patch(`/orders/${orderId}/status`)
      .set(auth())
      .send({ status: 'RETURNED' })
      .expect(200);

    const after = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(after!.stock).toBe(before!.stock + 2);

    const refund = await prisma.cashFlow.findFirst({
      where: { tenantId, orderId, category: 'ORDER_REFUND' },
      select: { amount: true, paymentId: true },
    });
    expect(Number(refund!.amount)).toBe(400_000);
    // Hoàn đúng số tiền giữ.
    expect(refund!.paymentId).not.toBeNull();
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } }))
        .paymentStatus,
    ).toBe('REFUNDED');
    note(
      `RETURNED: stock ${before!.stock} → ${after!.stock} and a 400k refund row OK`,
    );
    // Sổ doanh thu: bán ghi SALE, trả ghi RETURN âm.
    const journal = await prisma.salesJournalEntry.findMany({
      where: { orderId },
      orderBy: { postedAt: 'asc' },
    });
    expect(journal.map((e) => e.entryType)).toEqual(['SALE', 'RETURN']);
    expect(Number(journal[0].totalAmount)).toBeGreaterThan(0);
    expect(Number(journal[1].totalAmount)).toBe(
      -Number(journal[0].totalAmount),
    );
    expect(Number(journal[1].cogsAmount)).toBe(-Number(journal[0].cogsAmount));
    expect(journal[1].orderReturnId).toBeNull();

    await http()
      .patch(`/orders/${orderId}/status`)
      .set(auth())
      .send({ status: 'COMPLETED' })
      .expect(409);
    note('RETURNED is terminal: 409 OK');

    // Nhật ký đơn quầy: CREATED, STATUS_CHANGED, REFUNDED.
    const trail = await prisma.orderEvent.findMany({
      where: { orderId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    expect(trail.map((e) => e.type)).toEqual([
      'CREATED',
      'REFUNDED',
      'STATUS_CHANGED',
    ]);
    expect(trail[0]).toMatchObject({
      fromStatus: null,
      toStatus: 'COMPLETED',
      source: 'USER',
      metadata: { fulfillmentType: 'TAKEAWAY' },
    });
    expect(trail[1]).toMatchObject({
      metadata: { amount: 400_000, reason: 'POS_RETURN' },
    });
    expect(trail[2]).toMatchObject({
      fromStatus: 'COMPLETED',
      toStatus: 'RETURNED',
    });
    note(
      'order trail: POS CREATED + STATUS_CHANGED, refused moves leave none OK',
    );
  });

  it('opens a SePay sale as PENDING and settles it offline', async () => {
    await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'SEPAY',
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(400);
    note('SEPAY sale without tenant banking configured: 400 OK');

    // Cấu hình ngân hàng qua endpoint thật.
    const banked = await http()
      .put('/tenant/banking')
      .set(auth())
      .send({
        bankName: 'MB',
        accountNumber: '0000000000',
        accountName: 'SMOKE TEST',
      })
      .expect(200);
    expect(banked.body.data.banking.bankName).toBe('MB');
    // Secret không bao giờ nằm trong response, kể cả với shop sở hữu nó.
    expect(banked.body.data.bankingSepayWebhookApiKey).toBeUndefined();

    const mine = await http().get('/tenant/me').set(auth()).expect(200);
    expect(mine.body.data.banking.accountNumber).toBe('0000000000');
    expect(mine.body.data.hasSepayKey).toBe(false);
    expect(mine.body.data.bankingSepayWebhookApiKey).toBeUndefined();
    note('PUT /tenant/banking + GET /tenant/me: saved, secret withheld OK');

    // Lịch sử nhận tiền: một dòng, từ null sang số mới, có người sửa; key webhook không bao giờ lộ.
    const bankingHistory = await http()
      .get('/tenant/banking/history')
      .set(auth())
      .expect(200);
    expect(bankingHistory.body.data).toHaveLength(1);
    expect(bankingHistory.body.data[0].source).toBe('OWNER');
    expect(bankingHistory.body.data[0].changes.bankingAccountNumber).toEqual({
      from: null,
      to: '0000000000',
    });
    expect(JSON.stringify(bankingHistory.body)).not.toContain('WebhookApiKey"');

    // Báo admin có tài khoản cần liên kết.
    const heads = await prisma.notification.findFirst({
      where: { type: 'SYSTEM_TENANT_BANK_UPDATED', tenantId: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(heads?.description).toContain('MB');
    note('bank update raises a SYSTEM_TENANT_BANK_UPDATED notification OK');

    const unlinked = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'SEPAY',
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(400);
    expect(unlinked.body.code).toBe('TENANT_SEPAY_NOT_LINKED');
    note('SEPAY sale on an account not linked to SePay: 400 OK');

    await prisma.tenant.update({
      where: { id: tenantId },
      data: { bankingSepayLinkedAt: new Date() },
    });

    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'SEPAY',
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(201);
    expect(sale.body.data.order.status).toBe('PENDING');
    expect(sale.body.data.qrUrl).toContain('img.vietqr.io');
    note(
      'POST /orders SEPAY: PENDING + QR built from the tenant bank details OK',
    );

    // Chặn PATCH → COMPLETED trên đơn chờ SePay.
    const phantom = await http()
      .patch(`/orders/${sale.body.data.order.id}/status`)
      .set(auth())
      .send({ status: 'COMPLETED' })
      .expect(409);
    expect(phantom.body.code).toBe('ORDER_USE_PAY_OFFLINE');
    expect(
      await prisma.cashFlow.count({
        where: { tenantId, orderId: sale.body.data.order.id },
      }),
    ).toBe(0);
    expect(
      (
        await prisma.order.findUniqueOrThrow({
          where: { id: sale.body.data.order.id },
          select: { status: true, completedAt: true },
        })
      ).completedAt,
    ).toBeNull();
    note(
      'PATCH status COMPLETED on a pending SePay sale: 409 ORDER_USE_PAY_OFFLINE, no cash flow OK',
    );

    const settled = await http()
      .post(`/orders/${sale.body.data.order.id}/pay-offline`)
      .set(auth())
      .send({ paymentMethod: 'CASH', customerPay: 200_000 })
      .expect(200);
    expect(settled.body.data.status).toBe('COMPLETED');
    expect(settled.body.data.paymentMethod).toBe('CASH');
    const offline = await prisma.order.findUniqueOrThrow({
      where: { id: sale.body.data.order.id },
      select: { paymentStatus: true },
    });
    expect(offline.paymentStatus).toBe('PAID');
    note('pay-offline: SEPAY order settled as CASH, COMPLETED OK');

    await http()
      .post(`/orders/${sale.body.data.order.id}/pay-offline`)
      .set(auth())
      .send({ paymentMethod: 'CASH' })
      .expect(409);
    note('pay-offline twice: 409 OK (cannot double-charge)');

    const trail = await prisma.orderEvent.findMany({
      where: { orderId: sale.body.data.order.id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    expect(trail.map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ['CREATED', null, 'PENDING'],
      ['PAID_OFFLINE', 'PENDING', 'COMPLETED'],
    ]);
    expect(trail[1].metadata).toMatchObject({
      method: 'CASH',
      amount: 200_000,
      grandTotal: 200_000,
    });
    note('order trail: PAID_OFFLINE recorded once OK');
  });

  it('settles a SePay sale from the webhook', async () => {
    // Chỉ admin nền tảng cấp webhook key.
    const admin = await prisma.user.create({
      data: {
        phoneNumber: PHONE_ADMIN,
        password: await bcrypt.hash('password123', 10),
        systemRole: 'ADMIN',
        status: 'ACTIVE',
        tenantId: null,
        emailVerifiedAt: new Date(),
      },
      select: { id: true },
    });
    adminId = admin.id;

    await http()
      .put(`/tenant/${tenantId}/sepay-key`)
      .set(auth())
      .send({ sepayWebhookApiKey: 'stolen' })
      .expect(403);
    note('TENANT_OWNER setting a SePay key: 403 OK (old system allowed it)');

    const adminLogin = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_ADMIN, password: 'password123' })
      .expect(201);

    await http()
      .put(`/tenant/${tenantId}/sepay-key`)
      .set(auth(adminLogin.body.data.accessToken))
      .send({ sepayWebhookApiKey: 'smoke-webhook-key' })
      .expect(200);

    const linked = await http().get('/tenant/me').set(auth()).expect(200);
    expect(linked.body.data.hasSepayKey).toBe(true);
    note(
      'admin sets the SePay key; shop sees hasSepayKey=true, never the key OK',
    );

    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'SEPAY',
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(201);
    const reference = sale.body.data.order.paymentReference;

    // Key lạ: trả 200 để SePay ngừng gọi lại, nhưng không quyết toán gì.
    const unknown = await http()
      .post('/webhook/sepay/order')
      .set({ Authorization: 'Apikey wrong-key' })
      .send({ transferType: 'in', content: reference, transferAmount: 200_000 })
      .expect(200);
    expect(unknown.body.success).toBe(false);
    note('webhook with an unknown API key: 200 + success:false OK');

    const paid = await http()
      .post('/webhook/sepay/order')
      .set({ Authorization: 'Apikey smoke-webhook-key' })
      .send({
        transferType: 'in',
        content: `Chuyen khoan ${reference}`,
        transferAmount: 200_000,
        id: 987654,
      })
      .expect(200);
    expect(paid.body.success).toBe(true);

    const settled = await prisma.order.findUnique({
      where: { id: sale.body.data.order.id },
      select: { status: true, sepayTransactionId: true },
    });
    expect(settled!.status).toBe('COMPLETED');
    // Mã thanh toán lưu trên đơn và dòng tiền.
    expect(settled!.sepayTransactionId).toBe('987654');
    const incomeRow = await prisma.cashFlow.findFirstOrThrow({
      where: { orderId: sale.body.data.order.id, flowType: 'INCOME' },
      select: { sepayTransactionId: true },
    });
    expect(incomeRow.sepayTransactionId).toBe('987654');
    note(
      'webhook: reference extracted from free text, order COMPLETED, SePay transaction id stored on order + cash flow OK',
    );

    const trail = await prisma.orderEvent.findMany({
      where: { orderId: sale.body.data.order.id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    expect(trail.map((e) => e.type)).toEqual(['CREATED', 'QR_PAID']);
    expect(trail[1]).toMatchObject({
      source: 'WEBHOOK',
      actorId: null,
      fromStatus: 'PENDING',
      toStatus: 'COMPLETED',
      metadata: {
        amount: 200_000,
        method: 'SEPAY',
        sepayTransactionId: '987654',
        paymentReference: reference,
      },
    });
    note('order trail: webhook QR_PAID has source WEBHOOK, no actor OK');

    const replay = await http()
      .post('/webhook/sepay/order')
      .set({ Authorization: 'Apikey smoke-webhook-key' })
      .send({
        transferType: 'in',
        content: reference,
        transferAmount: 200_000,
        id: 987654,
      })
      .expect(200);
    // Giao dịch trùng đã vào sổ: trả success: true (SePay thôi gọi lại), không ghi thêm gì.
    expect(replay.body.success).toBe(true);
    const flowCount = await prisma.cashFlow.count({
      where: { tenantId, orderId: sale.body.data.order.id, flowType: 'INCOME' },
    });
    expect(flowCount).toBe(1);
    note('webhook replay: acknowledged, still exactly 1 income row OK');
  });

  it('settles a SePay sale through the shared webhook, by account number', async () => {
    process.env.SEPAY_ORDER_WEBHOOK_API_KEY = 'smoke-shared-key';
    const otherShop = await prisma.tenant.create({
      data: {
        name: `${TENANT_NAME} (other shop)`,
        bankingAccountNumber: '7777777777',
      },
      select: { id: true },
    });
    try {
      const taken = await http()
        .put('/tenant/banking')
        .set(auth())
        .send({
          bankName: 'MB',
          accountNumber: '777 777 7777',
          accountName: 'X',
        })
        .expect(409);
      expect(taken.body.code).toBe('TENANT_BANKING_ACCOUNT_TAKEN');
      note(
        "PUT /tenant/banking with another shop's number (typed with spaces): 409 OK",
      );

      const sale = await http()
        .post('/orders/pos')
        .set(auth())
        .send({
          branchId,
          paymentMethod: 'SEPAY',
          items: [{ productItemId: itemAId, quantity: 1 }],
        })
        .expect(201);
      const reference = sale.body.data.order.paymentReference;

      const pending = await http()
        .put('/tenant/banking')
        .set(auth())
        .send({ bankName: 'MB', accountNumber: '1111111111', accountName: 'X' })
        .expect(409);
      expect(pending.body.code).toBe('TENANT_BANKING_HAS_PENDING_SEPAY');
      note('changing the account while a SePay QR waits: 409 OK');

      const wrongAccount = await http()
        .post('/webhook/sepay/order')
        .set({ Authorization: 'Apikey smoke-shared-key' })
        .send({
          transferType: 'in',
          accountNumber: '7777777777',
          content: reference,
          transferAmount: 200_000,
          id: 111001,
        })
        .expect(200);
      // Tiền vào tài khoản shop khác: ghi UNMATCHED cho shop đó.
      expect(wrongAccount.body.success).toBe(true);
      expect(
        await prisma.sepayTransaction.findFirstOrThrow({
          where: { tenantId: otherShop.id, sepayTransactionId: '111001' },
        }),
      ).toMatchObject({
        outcome: 'UNMATCHED',
        rejectReason: 'UNKNOWN_REFERENCE',
      });
      const unknownAccount = await http()
        .post('/webhook/sepay/order')
        .set({ Authorization: 'Apikey smoke-shared-key' })
        .send({
          transferType: 'in',
          accountNumber: '9999999999',
          content: reference,
          transferAmount: 200_000,
          id: 111002,
        })
        .expect(200);
      // Tài khoản không thuộc shop nào: ghi sổ không tenant, báo admin.
      expect(unknownAccount.body.success).toBe(true);
      expect(
        await prisma.sepayTransaction.findFirstOrThrow({
          where: { tenantId: null, accountNumber: '9999999999' },
        }),
      ).toMatchObject({
        outcome: 'UNMATCHED',
        rejectReason: 'UNKNOWN_TENANT',
        sepayTransactionId: '111002',
      });
      const stillPending = await prisma.order.findUniqueOrThrow({
        where: { id: sale.body.data.order.id },
        select: { status: true },
      });
      expect(stillPending.status).toBe('PENDING');
      note(
        "shared webhook, another shop's / no shop's account: recorded as UNMATCHED, our order untouched OK",
      );

      const paid = await http()
        .post('/webhook/sepay/order')
        .set({ Authorization: 'Apikey smoke-shared-key' })
        .send({
          transferType: 'in',
          accountNumber: '0000000000',
          content: `TT ${reference}`,
          transferAmount: 200_000,
          id: 111003,
        })
        .expect(200);
      expect(paid.body.success).toBe(true);
      const settled = await prisma.order.findUniqueOrThrow({
        where: { id: sale.body.data.order.id },
        select: { status: true, paymentStatus: true, sepayTransactionId: true },
      });
      expect(settled).toEqual({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        sepayTransactionId: '111003',
      });
      note("shared webhook, the shop's own account: order COMPLETED + PAID OK");

      const before = await prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { bankingSepayWebhookApiKey: true },
      });
      await http()
        .put('/tenant/banking')
        .set(auth())
        .send({ bankName: 'MB', accountNumber: '1111111111', accountName: 'X' })
        .expect(200);
      const moved = await http().get('/tenant/me').set(auth()).expect(200);
      expect(moved.body.data.hasSepayKey).toBe(false);
      note('a new account number unlinks the shop, key included OK');
      await prisma.tenant.update({
        where: { id: tenantId },
        data: {
          bankingAccountNumber: '0000000000',
          bankingSepayWebhookApiKey: before.bankingSepayWebhookApiKey,
        },
      });
    } finally {
      delete process.env.SEPAY_ORDER_WEBHOOK_API_KEY;
      await prisma.sepayTransaction.deleteMany({
        where: { tenantId: null, accountNumber: '9999999999' },
      });
      await deleteTenantMoneyTrail(prisma, otherShop.id);
      await prisma.tenant.delete({ where: { id: otherShop.id } });
    }
  });

  it('prices a cart against a promotion and commits it once', async () => {
    const promotion = await http()
      .post('/promotions')
      .set(auth())
      .send({
        promoName: 'Giảm 10% toàn shop',
        discountType: 'PERCENT',
        discountValue: 10,
        maxDiscountAmount: 50_000,
        applicableRule: { type: 'all' },
        startDate: '2026-08-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
        // Hai đơn quầy bên dưới dùng hết hai lượt; test sau kiểm khuyến mãi hết lượt.
        usageLimit: 2,
      })
      .expect(201);
    promotionId = promotion.body.data.id;
    expect(promotion.body.data.applicableRule.type).toBe('all');
    note('POST /promotions: OK');

    const cart = {
      branchId,
      items: [{ productItemId: itemAId, quantity: 3 }],
    };

    const candidates = await http()
      .post('/promotions/candidates')
      .set(auth())
      .send(cart)
      .expect(200);
    expect(candidates.body.data.systemPromotions).toHaveLength(1);
    expect(candidates.body.data.systemPromotions[0].eligible).toBe(true);
    note(
      `POST /promotions/candidates: 1 tenant-wide candidate, preview ${candidates.body.data.systemPromotions[0].previewDiscount} OK`,
    );

    const calculated = await http()
      .post('/promotions/calculate')
      .set(auth())
      .send({ ...cart, promotionIds: [promotionId] })
      .expect(200);
    // 10% của 600k = 60k, tối đa 50k.
    expect(calculated.body.data.totalDiscount).toBe(50_000);
    expect(calculated.body.data.grandTotal).toBe(550_000);
    note(
      'POST /promotions/calculate: 10% of 600k capped at maxDiscountAmount 50k OK',
    );

    // Quầy chỉ gửi khuyến mãi, server tự tính giảm.
    const withDiscount = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        items: [{ productItemId: itemAId, quantity: 3 }],
        appliedPromotions: [{ promotionId }],
      })
      .expect(201);
    const discounted = withDiscount.body.data.order;
    expect(discounted.grandTotal).toBe(550_000);
    expect(discounted.discountType).toBe('PROMOTION');
    expect(Number(discounted.discountValue)).toBe(50_000);
    expect(discounted.items[0].discountAmount).toBe(50_000);
    expect(discounted.appliedPromotions[0].promoName).toBe(
      'Giảm 10% toàn shop',
    );
    expect(discounted.appliedPromotions[0].discountAmount).toBe(50_000);
    note(
      'POST /orders with only a promotion id: server prices it - total 550k, line discount 50k, promoName filled in OK',
    );

    // Payload kiểu cũ vẫn ra cùng số.
    const legacyShape = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        discountValue: 999_999,
        items: [
          {
            productItemId: itemAId,
            quantity: 3,
            discountAmount: 0,
          },
        ],
        appliedPromotions: [
          { promotionId, promoName: 'nói dối', discountAmount: 999_999 },
        ],
      })
      .expect(201);
    expect(legacyShape.body.data.order.grandTotal).toBe(550_000);
    expect(Number(legacyShape.body.data.order.discountValue)).toBe(50_000);
    note(
      'POST /orders with the old payload (bogus amounts): ignored, still 550k OK',
    );

    // Giảm giá tay cả đơn và khuyến mãi dùng chung một cột.
    const conflict = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        discountType: 'ORDER',
        discountValue: 10_000,
        items: [{ productItemId: itemAId, quantity: 1 }],
        appliedPromotions: [{ promotionId }],
      })
      .expect(400);
    expect(conflict.body.code).toBe('ORDER_DISCOUNT_CONFLICT');
    note('POST /orders mixing an ORDER discount with a promotion: 400 OK');

    // Lượt dùng ghi cùng transaction tạo đơn: hai đơn quầy là hai lượt, đơn bị từ chối không tính.
    const used = async () =>
      (
        await prisma.promotion.findUniqueOrThrow({
          where: { id: promotionId },
          select: { usedCount: true },
        })
      ).usedCount;
    expect(await used()).toBe(2);
    note(
      'POS sale with a promotion: usage committed with the order (2 orders → usedCount 2) OK',
    );

    // Client cũ vẫn gọi `/apply` sau khi tạo đơn: không tính lượt lần hai.
    const applied = await http()
      .post('/promotions/apply')
      .set(auth())
      .send({
        ...cart,
        orderId: withDiscount.body.data.order.id,
        promotionIds: [promotionId],
      })
      .expect(200);
    expect(applied.body.data.appliedPromotions).toHaveLength(1);
    expect(await used()).toBe(2);
    note(
      'POST /promotions/apply on an order already counted: no second use OK',
    );

    const logs = await http()
      .get(`/promotions/${promotionId}/logs`)
      .set(auth())
      .expect(200);
    expect(logs.body.pagination.total).toBe(2);
    expect(logs.body.data[0].paymentReference).toMatch(/^ORD/);
    note(
      'GET /promotions/:id/logs: one entry per order, order reference resolved OK',
    );
  });

  it('stops a promotion being used past its limit', async () => {
    const cart = {
      branchId,
      items: [{ productItemId: itemAId, quantity: 1 }],
    };

    // usageLimit là 2 và hai đơn của test trước đã dùng hết, nên nó không còn đủ điều kiện.
    const calc = await http()
      .post('/promotions/calculate')
      .set(auth())
      .send({ ...cart, promotionIds: [promotionId] })
      .expect(400);
    expect(calc.body.code).toBe('PROMOTION_NOT_ELIGIBLE');
    note('exhausted promotion: 400 with a reason OK');

    const candidates = await http()
      .post('/promotions/candidates')
      .set(auth())
      .send(cart)
      .expect(200);
    expect(candidates.body.data.systemPromotions[0].eligible).toBe(false);
    note(
      `candidates still lists it, ineligible: "${candidates.body.data.systemPromotions[0].reason}" OK`,
    );
  });

  it('scopes promotions to the branches they name', async () => {
    const other = await http()
      .post('/branches')
      .set(auth())
      .send({ name: 'CN Q7', phoneNumber: ['0987650012'] })
      .expect(201);

    await http()
      .post('/promotions')
      .set(auth())
      .send({
        promoName: 'Chỉ CN Q7',
        branchIds: [other.body.data.id],
        discountType: 'FIXED_AMOUNT',
        discountValue: 20_000,
        applicableRule: { type: 'all' },
        startDate: '2026-08-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
      })
      .expect(201);

    const atQ1 = await http()
      .post('/promotions/candidates')
      .set(auth())
      .send({
        branchId,
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(200);
    expect(atQ1.body.data.branchPromotions).toHaveLength(0);
    note('branch-scoped promotion is not a candidate at another branch OK');

    await http()
      .post('/promotions')
      .set(auth())
      .send({
        promoName: 'Sai ngày',
        discountType: 'PERCENT',
        discountValue: 10,
        applicableRule: { type: 'all' },
        startDate: '2026-12-31T00:00:00.000Z',
        endDate: '2026-08-01T00:00:00.000Z',
      })
      .expect(400);
    note('promotion ending before it starts: 400 OK');

    await http()
      .post('/promotions')
      .set(auth())
      .send({
        promoName: 'Cap sai kiểu',
        discountType: 'FIXED_AMOUNT',
        discountValue: 10_000,
        maxDiscountAmount: 5_000,
        applicableRule: { type: 'all' },
        startDate: '2026-08-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
      })
      .expect(400);
    note('maxDiscountAmount on a FIXED_AMOUNT promotion: 400 OK');
  });

  it('manages customers and attaches a walk-in to anonymous sales', async () => {
    const walkIn = await prisma.customer.findFirst({
      where: { tenantId, customerCode: 'KH_VANGLAI' },
      select: { id: true, name: true },
    });
    expect(walkIn).toBeTruthy();
    note(`walk-in customer auto-created once: "${walkIn!.name}" OK`);

    const created = await http()
      .post('/customers')
      .set(auth())
      .send({
        name: 'Nguyễn Văn A',
        phone: '0912345678',
        customerCode: 'KH001',
      })
      .expect(201);

    await http()
      .post('/customers')
      .set(auth())
      .send({ name: 'Trùng mã', customerCode: 'KH001' })
      .expect(409);
    note('duplicate customerCode: 409 OK');

    const list = await http()
      .get('/customers?search=0912')
      .set(auth())
      .expect(200);
    expect(list.body.pagination.total).toBe(1);
    note('GET /customers?search: OK');

    const sale = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        customerId: created.body.data.id,
        paymentMethod: 'CASH',
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(201);
    expect(sale.body.data.order.customer.id).toBe(created.body.data.id);

    const withOrders = await http()
      .get(`/customers?search=0912`)
      .set(auth())
      .expect(200);
    expect(withOrders.body.data[0].orders).toHaveLength(1);
    note('GET /customers carries the order history OK');

    await http()
      .delete(`/customers/${created.body.data.id}`)
      .set(auth())
      .expect(200);
    await http()
      .get(`/customers/${created.body.data.id}`)
      .set(auth())
      .expect(404);
    note('soft delete: gone from reads, row kept for the order OK');
  });

  it('refuses a promotion from another tenant on an order', async () => {
    // FK sẽ chấp nhận - đó là id khuyến mãi thật, chỉ không thuộc tenant này.
    const outsider = await prisma.promotion.findFirst({
      where: { tenantId: { not: tenantId } },
      select: { id: true },
    });

    // Khuyến mãi không hợp lệ trả 400.
    const refused = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        appliedPromotions: [
          {
            promotionId: outsider?.id ?? '11111111-1111-4111-8111-111111111111',
          },
        ],
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(400);
    expect(refused.body.code).toBe('PROMOTION_NOT_APPLICABLE');
    note("order carrying another tenant's promotion id: 400 OK");
  });

  // Kiểm lại điều kiện khuyến mãi khi tạo đơn.
  it('refuses an inactive promotion on an order', async () => {
    const paused = await prisma.promotion.create({
      data: {
        tenantId,
        promoName: 'Đã tạm dừng',
        discountType: 'PERCENT',
        discountValue: 50,
        minOrderValue: 0,
        applicableRuleType: 'all',
        startDate: new Date(Date.now() - 86_400_000),
        endDate: new Date(Date.now() + 86_400_000),
        status: 'INACTIVE',
        usedCount: 0,
      },
      select: { id: true },
    });

    const refused = await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        appliedPromotions: [{ promotionId: paused.id }],
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(400);
    expect(refused.body.code).toBe('PROMOTION_NOT_APPLICABLE');
    note('order claiming an INACTIVE promotion: 400 OK');
  });

  it('tells the client which permissions it holds', async () => {
    // `/auth/me` trả tập quyền đã resolve.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({
        permissions: [
          { resource: 'suppliers', action: 'read' },
          { resource: 'orders', action: 'read' },
        ],
      })
      .expect(200);

    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffMe = await http()
      .get('/auth/me')
      .set(auth(staffLogin.body.data.accessToken))
      .expect(200);

    // Hai quyền của role cộng quyền nền.
    expect(staffMe.body.data.permissions.sort()).toEqual(
      [
        ...new Set([
          'orders:read',
          'suppliers:read',
          ...STAFF_BASE_PERMISSIONS,
        ]),
      ].sort(),
    );
    expect(staffMe.body.data.systemRole).toBe('STAFF');
    note('GET /auth/me (staff): quyền của vai trò + quyền nền OK');

    // Chủ shop có danh sách quyền rỗng (nghĩa là mọi quyền).
    const ownerMe = await http().get('/auth/me').set(auth()).expect(200);
    expect(ownerMe.body.data.permissions).toEqual([]);
    expect(ownerMe.body.data.systemRole).toBe('TENANT_OWNER');
    note('GET /auth/me (chủ shop): permissions rỗng = "không áp dụng" OK');

    // Thu hồi một quyền có hiệu lực ở request kế tiếp, không cần đăng nhập lại.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({ permissions: [{ resource: 'orders', action: 'read' }] })
      .expect(200);
    const after = await http()
      .get('/auth/me')
      .set(auth(staffLogin.body.data.accessToken))
      .expect(200);
    expect(after.body.data.permissions).not.toContain('suppliers:read');
    expect(after.body.data.permissions.sort()).toEqual(
      [...new Set(['orders:read', ...STAFF_BASE_PERMISSIONS])].sort(),
    );
    note('thu hồi quyền: /auth/me phản ánh ngay trên token cũ OK');
  });

  it('scopes order reads to the branch a staff account works at', async () => {
    const login = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = login.body.data.accessToken;

    // Role nhân viên chưa có orders:* - chỉ cấp đọc, không có view_all.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({
        permissions: [
          { resource: 'stock_movement', action: 'create' },
          { resource: 'stock_movement', action: 'read' },
          { resource: 'orders', action: 'read' },
        ],
      })
      .expect(200);

    const ownBranch = await http()
      .get('/orders')
      .set(auth(staffToken))
      .expect(200);
    const otherBranchOrders = ownBranch.body.data.filter(
      (o: any) => o.branchId !== branchId,
    );
    expect(otherBranchOrders).toHaveLength(0);
    note(
      `staff GET /orders: ${ownBranch.body.pagination.total} orders, all from their own branch OK`,
    );

    const ownerView = await http().get('/orders').set(auth()).expect(200);
    expect(ownerView.body.pagination.total).toBeGreaterThanOrEqual(
      ownBranch.body.pagination.total,
    );
    note('owner still sees every branch OK (view_all short-circuit)');

    // Filter chi nhánh chỉ thu hẹp phạm vi.
    const otherBranch = await prisma.branch.findFirstOrThrow({
      where: {
        tenantId,
        id: { not: branchId },
        location: { status: 'ACTIVE' },
      },
      select: { id: true },
    });

    await http()
      .get('/orders')
      .query({ branchId: otherBranch.id })
      .set(auth(staffToken))
      .expect(403);
    note('staff GET /orders?branchId=<chi nhánh khác>: 403 OK');

    // Gửi lại chi nhánh của chính mình là bình thường - màn hình gửi đúng thứ đang hiển thị.
    await http()
      .get('/orders')
      .query({ branchId })
      .set(auth(staffToken))
      .expect(200);

    // Chủ shop không bị giới hạn phạm vi, nên chọn chi nhánh vẫn thu hẹp kết quả với họ.
    await http()
      .get('/orders')
      .query({ branchId: otherBranch.id })
      .set(auth())
      .expect(200);
    note('owner vẫn lọc được theo chi nhánh bất kỳ OK');
  });

  it('refuses to sell more than the shelf holds, from inside the write', async () => {
    const line = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });

    await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        items: [
          {
            productItemId: itemAId,
            quantity: line!.stock + 1,
          },
        ],
      })
      .expect(400);

    const unchanged = await prisma.inventory.findFirst({
      where: { tenantId, locationId: branchId, productItemId: itemAId },
      select: { stock: true },
    });
    expect(unchanged!.stock).toBe(line!.stock);
    note(
      `oversell by 1 (${line!.stock} on hand): 400 and stock untouched OK (guard is in the UPDATE)`,
    );
  });

  it('keeps exactly one walk-in customer under concurrent anonymous sales', async () => {
    const sale = () =>
      http()
        .post('/orders/pos')
        .set(auth())
        .send({
          branchId,
          paymentMethod: 'CASH',
          items: [{ productItemId: itemAId, quantity: 1 }],
        });

    const results = await Promise.all([sale(), sale(), sale()]);
    for (const result of results) expect(result.status).toBe(201);

    const walkIns = await prisma.customer.count({
      where: { tenantId, customerCode: 'KH_VANGLAI' },
    });
    expect(walkIns).toBe(1);
    note(
      '3 concurrent anonymous sales → exactly 1 walk-in customer row OK (upsert, not find-then-create)',
    );
  });

  it('runs a cash drawer through a full day, including a handover', async () => {
    // Bỏ két mở tạm cho các đơn phía trên: kịch bản này tự mở két đầu tiên của chi nhánh.
    await clearDrawers(prisma, tenantId);
    // Nhân viên cần quyền quầy cho kịch bản này.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({
        permissions: [
          { resource: 'orders', action: 'read' },
          { resource: 'cash_drawers', action: 'read_own' },
          { resource: 'cash_drawers', action: 'report' },
        ],
      })
      .expect(200);

    // Thu ngân thứ hai để bàn giao - thuê rồi cấp đăng nhập.
    const secondStaff = await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: '0987650003',
        email: 'staff2@smoke.example.com',
        roleId,
        branchId,
      })
      .expect(201);
    await http()
      .post(`/users/${secondStaff.body.data.id}/account`)
      .set(auth())
      .send({ newPassword: 'password123', reEnterPassword: 'password123' })
      .expect(201);

    const opened = await http()
      .post('/cash-drawer-sessions')
      .set(auth())
      .send({ branchId, staffId, openingAmount: 2_000_000 })
      .expect(201);
    secondStaffId = secondStaff.body.data.id;
    sessionId = opened.body.data.id;
    expect(opened.body.data.status).toBe('OPEN');
    expect(opened.body.data.openingAmount).toBe(2_000_000);
    expect(opened.body.data.currentStaff.id).toBe(staffId);
    // Phiên đầu tiên của chi nhánh: cả tiền đầu ca là chủ đưa vào két (chuyển quỹ, không phải thu chi).
    const openingRows = await prisma.cashFlow.findMany({
      where: { cashDrawerSessionId: sessionId },
      select: { category: true, fund: true, flowType: true, amount: true },
      orderBy: { category: 'asc' },
    });
    expect(
      openingRows.map((r) => [
        r.category,
        r.fund,
        r.flowType,
        Number(r.amount),
      ]),
    ).toEqual([
      ['FUND_TRANSFER_IN', 'DRAWER', 'INCOME', 2_000_000],
      ['FUND_TRANSFER_OUT', 'OWNER', 'EXPENSE', 2_000_000],
    ]);
    note(
      `POST /cash-drawer-sessions: OPEN, float ${opened.body.data.openingAmount}, held by staff 1, float booked as owner -> drawer transfer OK`,
    );

    await http()
      .post('/cash-drawer-sessions')
      .set(auth())
      .send({ branchId, staffId, openingAmount: 1_000 })
      .expect(409);
    note('second drawer at the same branch: 409 OK (partial unique index)');

    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = staffLogin.body.data.accessToken;

    const second = await loginOk({
      phoneNumber: '0987650003',
      password: 'password123',
    });
    const secondToken = second.body.data.accessToken;

    // Danh sách cho ô chọn: thay cho `GET /users`, mà thu ngân không có quyền đọc.
    const eligible = await http()
      .get(`/cash-drawer-sessions/eligible-staff?branchId=${branchId}`)
      .set(auth())
      .expect(200);
    const eligibleIds = eligible.body.data.map((u: { id: string }) => u.id);
    expect(eligibleIds).toEqual(
      expect.arrayContaining([staffId, secondStaff.body.data.id]),
    );
    expect(eligible.body.data[0]).not.toHaveProperty('phoneNumber');
    expect(Object.keys(eligible.body.data[0].profile).sort()).toEqual([
      'firstName',
      'lastName',
    ]);
    await http()
      .get('/cash-drawer-sessions/eligible-staff')
      .set(auth(secondToken))
      .expect(403);
    note(
      'GET /cash-drawer-sessions/eligible-staff: names only for the opener, 403 without cash_drawers:open OK',
    );

    const candidates = await http()
      .get(`/cash-drawer-sessions/${sessionId}/handover-candidates`)
      .set(auth(staffToken))
      .expect(200);
    const candidateIds = candidates.body.data.map((u: { id: string }) => u.id);
    expect(candidateIds).toContain(secondStaff.body.data.id);
    expect(candidateIds).not.toContain(staffId);
    expect(candidates.body.data[0]).not.toHaveProperty('phoneNumber');
    // Người không giữ két không thấy phiên (read_own) nên không liệt kê được đồng nghiệp qua đây.
    await http()
      .get(`/cash-drawer-sessions/${sessionId}/handover-candidates`)
      .set(auth(secondToken))
      .expect(404);
    // Chủ shop thấy phiên nhưng không giữ két: cùng luật với shift log.
    await http()
      .get(`/cash-drawer-sessions/${sessionId}/handover-candidates`)
      .set(auth())
      .expect(403);
    note(
      'GET /cash-drawer-sessions/:id/handover-candidates: holder only, excludes self, names only OK',
    );

    // Chỉ người đang giữ ngăn kéo mới được ghi vào đó.
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(secondToken))
      .send({ type: 'START', amount: 2_000_000 })
      .expect(404);
    note('a cashier who never held the drawer cannot even see it: 404 OK');

    // END trước START là sai thứ tự.
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(staffToken))
      .send({ type: 'END', amount: 2_000_000 })
      .expect(409);
    note('END before START: 409 OK (sequence enforced)');

    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(staffToken))
      .send({ type: 'START', amount: 2_000_000 })
      .expect(200);

    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(staffToken))
      .send({ type: 'START', amount: 2_000_000 })
      .expect(409);
    note('a second START on the same shift: 409 OK');

    // Chốt giữa ca bị từ chối - log cuối là START.
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/finalize`)
      .set(auth())
      .send({ finalAmount: 2_500_000 })
      .expect(409);
    note('finalize with a shift still open: 409 OK');

    // Bàn giao cho thu ngân thứ hai.
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(staffToken))
      .send({
        type: 'END',
        amount: 2_400_000,
        nextStaffId: secondStaff.body.data.id,
      })
      .expect(200);

    const afterHandover = await prisma.cashDrawerSession.findUnique({
      where: { id: sessionId },
      select: { currentStaffId: true, status: true },
    });
    expect(afterHandover!.currentStaffId).toBe(secondStaff.body.data.id);
    expect(afterHandover!.status).toBe('OPEN');
    note('handover: drawer passed to cashier 2, session still OPEN OK');

    // Thu ngân thứ nhất không còn giữ ngăn kéo nữa.
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(staffToken))
      .send({ type: 'START', amount: 2_400_000 })
      .expect(403);
    note('the outgoing cashier can no longer write to the drawer: 403 OK');

    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(secondToken))
      .send({ type: 'START', amount: 2_400_000 })
      .expect(200);
    await http()
      .post(`/cash-drawer-sessions/${sessionId}/shift-logs`)
      .set(auth(secondToken))
      .send({ type: 'END', amount: 3_100_000 })
      .expect(200);
    note('cashier 2 worked a shift and closed it out OK');

    // Rút quá số đếm được bị từ chối, phiên vẫn mở.
    const overdraw = await http()
      .post(`/cash-drawer-sessions/${sessionId}/finalize`)
      .set(auth())
      .send({ finalAmount: 3_100_000, withdrawAmount: 3_100_001 })
      .expect(400);
    expect(overdraw.body.code).toBe('CASH_DRAWER_WITHDRAW_EXCEEDS_COUNT');

    const finalized = await http()
      .post(`/cash-drawer-sessions/${sessionId}/finalize`)
      .set(auth())
      .send({ finalAmount: 3_100_000, withdrawAmount: 2_100_000, note: 'Khớp' })
      .expect(200);
    expect(finalized.body.data.status).toBe('CLOSED');
    expect(finalized.body.data.finalLog.amount).toBe(3_100_000);
    expect(finalized.body.data.finalLog.withdrawnAmount).toBe(2_100_000);
    expect(finalized.body.data.finalLog.keptAmount).toBe(1_000_000);

    // Chốt: thừa / thiếu đúng bằng chênh lệch của báo cáo đối soát, rồi chuyển quỹ Két -> Chủ số đã rút.
    const recon = (
      await http()
        .get(`/cash-drawer-sessions/${sessionId}/reconciliation`)
        .set(auth())
        .expect(200)
    ).body.data;
    const closingRows = await prisma.cashFlow.findMany({
      where: {
        cashDrawerSessionId: sessionId,
        category: { notIn: ['FUND_TRANSFER_IN', 'FUND_TRANSFER_OUT'] },
      },
      select: { category: true, amount: true },
    });
    expect(closingRows.map((r) => [r.category, Number(r.amount)])).toEqual(
      recon.variance === 0
        ? []
        : [
            [
              recon.variance > 0 ? 'DRAWER_SURPLUS' : 'DRAWER_SHORTAGE',
              Math.abs(recon.variance),
            ],
          ],
    );
    const withdrawRows = await prisma.cashFlow.findMany({
      where: {
        cashDrawerSessionId: sessionId,
        description: { startsWith: 'Chốt két' },
        category: { in: ['FUND_TRANSFER_IN', 'FUND_TRANSFER_OUT'] },
      },
      select: { category: true, fund: true, amount: true },
      orderBy: { category: 'asc' },
    });
    expect(
      withdrawRows.map((r) => [r.category, r.fund, Number(r.amount)]),
    ).toEqual([
      ['FUND_TRANSFER_IN', 'OWNER', 2_100_000],
      ['FUND_TRANSFER_OUT', 'DRAWER', 2_100_000],
    ]);
    // Số dư quỹ Két của chi nhánh trên sổ = tiền đang để lại trong két.
    const { createdAt: openedAt } =
      await prisma.cashDrawerSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: { createdAt: true },
      });
    // Từ lúc mở phiên: các bước trước đã bán tiền mặt ở chi nhánh này khi chưa có két.
    const drawerBalance = await prisma.cashFlow.findMany({
      where: {
        tenantId,
        locationId: branchId,
        fund: 'DRAWER',
        createdAt: { gte: openedAt },
      },
      select: { flowType: true, amount: true },
    });
    const balance = drawerBalance.reduce(
      (sum, r) =>
        sum + (r.flowType === 'INCOME' ? Number(r.amount) : -Number(r.amount)),
      0,
    );
    expect(balance).toBe(1_000_000);
    note(
      `finalize books variance ${recon.variance} and a 2.1M drawer -> owner transfer; drawer fund balance = 1M left in the drawer OK`,
    );
    expect(finalized.body.data.shiftLogs).toHaveLength(4);
    note(
      `finalize: CLOSED, final count ${finalized.body.data.finalLog.amount}, ${finalized.body.data.shiftLogs.length} shift logs OK`,
    );

    await http()
      .post(`/cash-drawer-sessions/${sessionId}/finalize`)
      .set(auth())
      .send({ finalAmount: 3_100_000 })
      .expect(409);
    note('finalize twice: 409 OK');
  });

  it('reconciles the closed drawer against the cash ledger', async () => {
    // Đối soát két: số đếm so với dòng tiền.
    const session = await prisma.cashDrawerSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: {
        createdAt: true,
        closedAt: true,
        openingAmount: true,
        finalLogAmount: true,
      },
    });

    const first = await http()
      .get(`/cash-drawer-sessions/${sessionId}/reconciliation`)
      .set(auth())
      .expect(200);
    const report = first.body.data;

    // Khoảng đối soát là từ lúc mở tới lúc chốt.
    expect(session.closedAt).not.toBeNull();
    const dayStart = session.createdAt;
    const dayEnd = session.closedAt!;
    expect(new Date(report.window.start).getTime()).toBe(dayStart.getTime());
    expect(new Date(report.window.end).getTime()).toBe(dayEnd.getTime());

    // Đọc sổ độc lập và kiểm endpoint khớp với nó.
    const flows = await prisma.cashFlow.findMany({
      where: {
        tenantId,
        locationId: branchId,
        paymentMethod: 'CASH',
        fund: 'DRAWER',
        // Dòng két tự ghi khi mở / chốt không phải giao dịch trong phiên.
        cashDrawerSessionId: null,
        createdAt: { gte: dayStart, lt: dayEnd },
      },
      select: { flowType: true, amount: true },
    });
    const sum = (type: string) =>
      flows
        .filter((flow) =>
          type === 'INCOME'
            ? flow.flowType === 'INCOME'
            : flow.flowType !== 'INCOME',
        )
        .reduce((total, flow) => total + Number(flow.amount), 0);

    expect(report.cashIn).toBe(sum('INCOME'));
    expect(report.cashOut).toBe(sum('EXPENSE'));
    expect(report.openingAmount).toBe(Number(session.openingAmount));
    expect(report.expectedClosing).toBe(
      report.openingAmount + report.cashIn - report.cashOut,
    );
    expect(report.countedClosing).toBe(Number(session.finalLogAmount));
    expect(report.variance).toBe(
      report.countedClosing - report.expectedClosing,
    );
    note(
      `GET /:id/reconciliation: expected ${report.expectedClosing}, counted ${report.countedClosing}, variance ${report.variance} OK`,
    );

    // Bốn log ca chia ngày thành năm đoạn.
    expect(report.segments.map((s: any) => s.kind)).toEqual([
      'OPENING',
      'SHIFT',
      'GAP',
      'SHIFT',
      'CLOSING',
    ]);
    expect(report.segments[1].staff.id).toBe(staffId);
    expect(report.segments[3].staff.id).toBe(secondStaffId);

    // Tính chất mà báo cáo dựa vào: ngày thiếu X và các đoạn chỉ ra vị trí.
    const summed = report.segments.reduce(
      (total: number, segment: any) => total + (segment.variance ?? 0),
      0,
    );
    expect(summed).toBe(report.variance);
    note(
      `segments ${report.segments.map((s: any) => `${s.kind}:${s.variance}`).join(' ')} sum to the session variance OK`,
    );

    // Tiền không phải mặt không bao giờ vào ngăn kéo nên được báo bên cạnh chênh lệch, không nằm trong đó.
    expect(
      report.nonCash.every((row: any) => row.paymentMethod !== 'CASH'),
    ).toBe(true);

    // Đơn tiền mặt sau khi chốt két không thuộc két nào.
    await topUp(branchId, itemAId, 1);
    await http()
      .post('/orders/pos')
      .set(auth())
      .send({
        branchId,
        paymentMethod: 'CASH',
        customerPay: 200_000,
        items: [{ productItemId: itemAId, quantity: 1 }],
      })
      .expect(201);

    const second = await http()
      .get(`/cash-drawer-sessions/${sessionId}/reconciliation`)
      .set(auth())
      .expect(200);
    expect(second.body.data.cashIn).toBe(report.cashIn);
    expect(second.body.data.expectedClosing).toBe(report.expectedClosing);
    expect(second.body.data.variance).toBe(report.variance);
    expect(second.body.data.segments.at(-1)).toMatchObject({
      kind: 'CLOSING',
      cashIn: report.segments.at(-1).cashIn,
    });
    note(
      'a 200k cash sale after the drawer was closed does not move its reconciliation OK',
    );

    // Tiền shipper nộp chủ không tính vào két.
    const ownerFlow = await prisma.cashFlow.create({
      data: {
        tenantId,
        locationId: branchId,
        flowType: 'INCOME',
        // Loại không gắn khoản (ORDER_PAYMENT bắt buộc có Payment): chỉ cần một dòng thu tiền mặt quỹ OWNER.
        category: 'UNALLOCATED_RECEIPT',
        fund: 'OWNER',
        amount: 5_000_000,
        paymentMethod: 'CASH',
        description: 'Shipper nộp tiền (smoke)',
      },
    });
    const withOwnerCash = await http()
      .get(`/cash-drawer-sessions/${sessionId}/reconciliation`)
      .set(auth())
      .expect(200);
    expect(withOwnerCash.body.data.cashIn).toBe(second.body.data.cashIn);
    expect(withOwnerCash.body.data.variance).toBe(second.body.data.variance);
    // Gỡ dòng thử để các báo cáo sau (dashboard, cashflow) đếm đúng số của chúng.
    await prisma.cashFlow.delete({ where: { id: ownerFlow.id } });
    note(
      'reconciliation counts only fund DRAWER cash: a 5M OWNER-fund row at the branch changes nothing OK',
    );

    const variance = second.body.data.variance;

    const range = await http()
      .get('/cash-drawer-sessions/reconciliation')
      .query({ branchId })
      .set(auth())
      .expect(200);
    const row = range.body.data.find((r: any) => r.sessionId === sessionId);
    expect(row).toBeDefined();
    expect(row.variance).toBe(variance);
    expect(row.expectedClosing).toBe(second.body.data.expectedClosing);
    expect(range.body.totals.sessions).toBe(range.body.pagination.total);
    note(
      `GET /reconciliation: ${range.body.totals.sessions} session(s), total variance ${range.body.totals.totalVariance} OK`,
    );

    // varianceOnly lọc trước khi phân trang.
    const off = await http()
      .get('/cash-drawer-sessions/reconciliation')
      .query({ branchId, varianceOnly: true })
      .set(auth())
      .expect(200);
    const stillListed = off.body.data.some(
      (r: any) => r.sessionId === sessionId,
    );
    expect(stillListed).toBe(variance !== 0);
    expect(
      off.body.data.every((r: any) => r.variance !== 0 && r.variance !== null),
    ).toBe(true);
    note(
      `varianceOnly=true kept ${off.body.data.length} unbalanced session(s) OK`,
    );

    await http()
      .get('/cash-drawer-sessions/reconciliation')
      .query({ branchId, fromDate: '2024-01-01', toDate: '2026-12-31' })
      .set(auth())
      .expect(400);
    note('a range longer than a year: 400 OK');
  });

  it('lets a branch open a new drawer once the previous one is closed', async () => {
    // Chi nhánh giữ được nhiều phiên CLOSED.
    const previous = await prisma.cashDrawerSession.findUnique({
      where: { id: sessionId },
      select: { businessDate: true },
    });
    // Chuyển phiên hôm qua khỏi ngày hôm nay để unique theo ngày không bị kích hoạt.
    await prisma.cashDrawerSession.update({
      where: { id: sessionId },
      data: { businessDate: new Date('2026-08-25T00:00:00.000Z') },
    });

    const reopened = await http()
      .post('/cash-drawer-sessions')
      .set(auth())
      .send({ branchId, staffId: secondStaffId, openingAmount: 500_000 })
      .expect(201);
    expect(reopened.body.data.status).toBe('OPEN');
    note(
      `a second session at the same branch after the first closed: OK (was impossible before the partial index; previous day ${previous!.businessDate.toISOString().slice(0, 10)})`,
    );

    const closedList = await http()
      .get('/cash-drawer-sessions?status=CLOSED')
      .set(auth())
      .expect(200);
    expect(closedList.body.pagination.total).toBe(1);
    expect(closedList.body.data[0].shiftLogCount).toBe(4);
    note(
      'GET /cash-drawer-sessions?status=CLOSED: summary carries shiftLogCount OK',
    );

    const current = await http()
      .get(`/cash-drawer-sessions/current?branchId=${branchId}`)
      .set(auth())
      .expect(200);
    expect(current.body.data.id).toBe(reopened.body.data.id);
    note('GET /cash-drawer-sessions/current returns the open one OK');
  });

  it('keeps a cashier to the sessions they actually worked', async () => {
    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });

    // Role chỉ có read_own, không có read - thu ngân 1 chỉ làm phiên đầu tiên.
    const mine = await http()
      .get('/cash-drawer-sessions')
      .set(auth(staffLogin.body.data.accessToken))
      .expect(200);
    expect(mine.body.pagination.total).toBe(1);
    expect(mine.body.data[0].id).toBe(sessionId);
    note(
      "read_own: cashier sees only the session they worked, not the branch's newest one OK",
    );

    const ownerView = await http()
      .get('/cash-drawer-sessions')
      .set(auth())
      .expect(200);
    expect(ownerView.body.pagination.total).toBe(2);
    note('owner sees both sessions OK');
  });

  it('rejects a duplicate shift log sent twice at once', async () => {
    // Ghi log ca không bị trùng khi bấm đúp.
    const opened = await prisma.cashDrawerSession.findFirstOrThrow({
      where: { tenantId, status: 'OPEN' },
      select: { id: true, currentStaffId: true },
    });

    const holder = await prisma.user.findUniqueOrThrow({
      where: { id: opened.currentStaffId },
      select: { phoneNumber: true },
    });
    const login = await loginOk({
      phoneNumber: holder.phoneNumber,
      password:
        holder.phoneNumber === PHONE_STAFF ? 'newpass123' : 'password123',
    });
    const holderToken = login.body.data.accessToken;

    const submit = () =>
      http()
        .post(`/cash-drawer-sessions/${opened.id}/shift-logs`)
        .set(auth(holderToken))
        .send({ type: 'START', amount: 500_000 });

    const [a, b] = await Promise.all([submit(), submit()]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);

    const logs = await prisma.cashDrawerShiftLog.count({
      where: { sessionId: opened.id, type: 'START' },
    });
    expect(logs).toBe(1);
    note(
      `two identical START logs at once: ${statuses.join(' + ')}, exactly 1 log written OK`,
    );
  });

  it('flags, gates and reminds about a drawer left open from a previous day', async () => {
    // Phiên đang mở (vừa có START ở test trước) được lùi về hôm qua: có người quên chốt két.
    const opened = await prisma.cashDrawerSession.findFirstOrThrow({
      where: { tenantId, status: 'OPEN' },
      select: { id: true, currentStaffId: true, businessDate: true },
    });
    const yesterday = new Date(
      opened.businessDate.getTime() - 24 * 60 * 60 * 1000,
    );
    await prisma.cashDrawerSession.update({
      where: { id: opened.id },
      data: { businessDate: yesterday },
    });

    const holder = await prisma.user.findUniqueOrThrow({
      where: { id: opened.currentStaffId },
      select: { phoneNumber: true },
    });
    const holderToken = (
      await loginOk({
        phoneNumber: holder.phoneNumber,
        password:
          holder.phoneNumber === PHONE_STAFF ? 'newpass123' : 'password123',
      })
    ).body.data.accessToken;

    const list = await http()
      .get('/cash-drawer-sessions/overdue')
      .set(auth())
      .expect(200);
    expect(list.body.data.map((s: any) => s.id)).toEqual([opened.id]);
    expect(list.body.data[0]).not.toHaveProperty('openingAmount');
    expect(list.body.data[0].branch.id).toBe(branchId);
    // Thu ngân chỉ có read_own vẫn thấy cảnh báo, kể cả khi không phải người giữ két.
    const staffToken = (
      await loginOk({ phoneNumber: PHONE_STAFF, password: 'newpass123' })
    ).body.data.accessToken;
    const staffList = await http()
      .get('/cash-drawer-sessions/overdue')
      .set(auth(staffToken))
      .expect(200);
    expect(staffList.body.data.map((s: any) => s.id)).toEqual([opened.id]);
    const detail = await http()
      .get(`/cash-drawer-sessions/${opened.id}`)
      .set(auth())
      .expect(200);
    expect(detail.body.data.overdue).toBe(true);
    note(
      'GET /cash-drawer-sessions/overdue + `overdue` flag on the session OK',
    );

    // Không mở két mới, không bàn giao trên két quá hạn.
    const blockedOpen = await http()
      .post('/cash-drawer-sessions')
      .set(auth())
      .send({ branchId, staffId, openingAmount: 100_000 })
      .expect(409);
    expect(blockedOpen.body.code).toBe('CASH_DRAWER_OVERDUE');
    expect(blockedOpen.body.sessionId).toBe(opened.id);
    const blockedHandover = await http()
      .post(`/cash-drawer-sessions/${opened.id}/shift-logs`)
      .set(auth(holderToken))
      .send({ type: 'END', amount: 500_000, nextStaffId: staffId })
      .expect(409);
    expect(blockedHandover.body.code).toBe('CASH_DRAWER_OVERDUE');
    await http()
      .get(`/cash-drawer-sessions/${opened.id}/handover-candidates`)
      .set(auth(holderToken))
      .expect(409);
    note(
      'overdue drawer: new open, handover and handover list refused with CASH_DRAWER_OVERDUE OK',
    );

    // Cron buổi sáng: một thông báo cho quản lý (không có manager thì chủ shop).
    await app.get(CashDrawerCronService).notifyOverdue();
    const reminders = await prisma.notification.findMany({
      where: { tenantId, type: 'CASH_DRAWER_OVERDUE', referenceId: opened.id },
      select: { recipientId: true, link: true },
    });
    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders[0].link).toBe(`/cash-drawers/${opened.id}`);
    note(`morning reminder: ${reminders.length} notification(s) OK`);

    // Lối ra duy nhất: END không bàn giao rồi chốt. Chốt muộn vẫn đối soát theo khoảng của phiên.
    await http()
      .post(`/cash-drawer-sessions/${opened.id}/shift-logs`)
      .set(auth(holderToken))
      .send({ type: 'END', amount: 500_000 })
      .expect(200);
    await http()
      .post(`/cash-drawer-sessions/${opened.id}/finalize`)
      .set(auth())
      .send({ finalAmount: 500_000 })
      .expect(200);
    const closed = await prisma.cashDrawerSession.findUniqueOrThrow({
      where: { id: opened.id },
      select: { createdAt: true, closedAt: true },
    });
    const late = await http()
      .get(`/cash-drawer-sessions/${opened.id}/reconciliation`)
      .set(auth())
      .expect(200);
    expect(new Date(late.body.data.window.start).getTime()).toBe(
      closed.createdAt.getTime(),
    );
    expect(new Date(late.body.data.window.end).getTime()).toBe(
      closed.closedAt!.getTime(),
    );
    const after = await http()
      .get('/cash-drawer-sessions/overdue')
      .set(auth())
      .expect(200);
    expect(after.body.data).toEqual([]);
    note('late close: END + finalize allowed, window = opened..closed OK');
  });

  it('refuses a staff account that belongs to no branch', async () => {
    // Thu ngân chưa gán chi nhánh không được thấy mọi két.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({
        permissions: [
          { resource: 'cash_drawers', action: 'read' },
          { resource: 'cash_drawers', action: 'report' },
        ],
      })
      .expect(200);

    const drifter = await http()
      .post('/users')
      .set(auth())
      .send({
        phoneNumber: '0987650004',
        email: 'staff3@smoke.example.com',
        roleId,
        branchId,
      })
      .expect(201);
    await http()
      .post(`/users/${drifter.body.data.id}/account`)
      .set(auth())
      .send({ newPassword: 'password123', reEnterPassword: 'password123' })
      .expect(201);

    // Gỡ phân công của họ.
    await prisma.user.update({
      where: { id: drifter.body.data.id },
      data: { locationId: null },
    });

    const login = await loginOk({
      phoneNumber: '0987650004',
      password: 'password123',
    });

    await http()
      .get('/cash-drawer-sessions')
      .set(auth(login.body.data.accessToken))
      .expect(403);
    note('unposted staff with cash_drawers:read listing tills: 403 OK');

    const anySession = await prisma.cashDrawerSession.findFirstOrThrow({
      where: { tenantId },
      select: { id: true },
    });
    await http()
      .get(`/cash-drawer-sessions/${anySession.id}`)
      .set(auth(login.body.data.accessToken))
      .expect(403);
    note('...and reading one by id: 403 OK');
  });

  it('refuses to discontinue a product that still has stock', async () => {
    const blocked = await http()
      .delete(`/products/${productId}`)
      .set(auth())
      .expect(400);
    expect(blocked.body.code).toBe('PRODUCT_HAS_STOCK');
    note('DELETE /products/:id with stock: 400 OK');
  });

  it('rosters shifts, merges slots and refuses overlaps', async () => {
    const template = await http()
      .post('/shift-templates')
      .set(auth())
      .send({ name: 'Ca sáng', startTime: '08:00', endTime: '12:00' })
      .expect(201);
    shiftTemplateId = template.body.data.id;
    // Cột `@db.Time` trả về Date; API giữ chuỗi HH:mm như cũ.
    expect(template.body.data.startTime).toBe('08:00');

    const night = await http()
      .post('/shift-templates')
      .set(auth())
      .send({ name: 'Ca đêm', startTime: '22:00', endTime: '06:00' })
      .expect(201);

    const rostered = await http()
      .post('/working-schedules/bulk')
      .set(auth())
      .send({
        schedules: [
          { userId: [staffId], shiftTemplateId, workDate: '2026-09-10' },
          // Cùng khung giờ, khác người - phải gộp thành một lịch, không phải hai.
          {
            userId: [secondStaffId],
            shiftTemplateId,
            workDate: '2026-09-10',
          },
        ],
      })
      .expect(201);
    expect(rostered.body.data).toHaveLength(1);
    expect(rostered.body.data[0].assignedUsers).toHaveLength(2);
    scheduleId = rostered.body.data[0].id;
    note(
      'bulk roster: two assignments on one slot merged into one schedule OK',
    );

    // 08:00 Việt Nam là 01:00 UTC - khoảng ca được dựng theo +07:00, không theo giờ server.
    expect(rostered.body.data[0].startAt).toContain('T01:00:00');

    // Ca đêm kết thúc vào ngày dương lịch kế tiếp.
    const nightRoster = await http()
      .post('/working-schedules/bulk')
      .set(auth())
      .send({
        schedules: [
          {
            userId: [staffId],
            shiftTemplateId: night.body.data.id,
            workDate: '2026-09-11',
          },
        ],
      })
      .expect(201);
    expect(nightRoster.body.data[0].endAt).toContain('2026-09-11T23:00');
    note('night shift 22:00–06:00 rolls endAt onto the next day OK');

    // Cùng người, khung giờ chồng lấn, ca khác → bị từ chối.
    const clash = await http()
      .post('/shift-templates')
      .set(auth())
      .send({ name: 'Ca chồng', startTime: '10:00', endTime: '14:00' })
      .expect(201);
    const overlap = await http()
      .post('/working-schedules/bulk')
      .set(auth())
      .send({
        schedules: [
          {
            userId: [staffId],
            shiftTemplateId: clash.body.data.id,
            workDate: '2026-09-10',
          },
        ],
      })
      .expect(409);
    expect(overlap.body.code).toBe('SCHEDULE_OVERLAP');
    note('overlapping shift for the same person: 409 OK');

    const listed = await http()
      .get('/working-schedules?startDate=2026-09-10&endDate=2026-09-10')
      .set(auth())
      .expect(200);
    expect(listed.body.pagination.total).toBe(1);
    // 2026-09-10 là thứ Năm và không phải ngày nghỉ.
    expect(listed.body.data[0].dayInfo.dayType).toBe('NORMAL');
    note('list: date range filter + dayInfo OK');

    await http()
      .delete(`/working-schedules/${scheduleId}/users/${secondStaffId}`)
      .set(auth())
      .expect(200);
    const afterRemoval = await http()
      .get(`/working-schedules/${scheduleId}`)
      .set(auth())
      .expect(200);
    expect(afterRemoval.body.data.assignedUsers).toHaveLength(1);
    note('remove one person from a shift OK');
  });

  it('grants shift-supervisor rights only while the shift is running', async () => {
    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = staffLogin.body.data.accessToken;

    // Role không có quyền phiếu kho nên bị từ chối.
    await http().get('/stock-movements').set(auth(staffToken)).expect(403);

    // Giao cho họ phụ trách một ca đang chạy ngay lúc này, tại chi nhánh của họ.
    const now = new Date();
    const live = await prisma.workingSchedule.create({
      data: {
        tenantId,
        managedById: staffId,
        shiftTemplateId,
        workDate: new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`),
        startAt: new Date(now.getTime() - 60 * 60 * 1000),
        endAt: new Date(now.getTime() + 60 * 60 * 1000),
        status: 'SCHEDULED',
        assignedUsers: { create: [{ userId: staffId }] },
      },
      select: { id: true },
    });

    // Cùng tài khoản, cùng token - quyền đến từ đồng hồ, không phải từ đăng nhập mới.
    const supervising = await http()
      .get('/stock-movements')
      .set(auth(staffToken))
      .expect(200);
    expect(supervising.body.success).toBe(true);
    note(
      'shift supervisor: stock_movement:read granted mid-shift on the same token OK',
    );

    // Đưa ca về quá khứ - quyền hết hạn theo đồng hồ, không có gì thu hồi nó.
    await prisma.workingSchedule.update({
      where: { id: live.id },
      data: {
        startAt: new Date(now.getTime() - 3 * 60 * 60 * 1000),
        endAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      },
    });
    await http().get('/stock-movements').set(auth(staffToken)).expect(403);
    note('...and gone the moment the shift ends OK');

    await prisma.workingScheduleUser.deleteMany({
      where: { scheduleId: live.id },
    });
    await prisma.workingSchedule.delete({ where: { id: live.id } });
  });

  it('manages the public holiday calendar', async () => {
    const created = await http()
      .post('/holidays')
      .set(auth())
      .send({ date: '2026-09-02', name: 'Quốc khánh' })
      .expect(201);
    expect(created.body.data.source).toBe('MANUAL');
    // Mọi thứ người tạo đều được đánh dấu, nên đồng bộ Google sẽ không bao giờ đụng vào.
    expect(created.body.data.isManuallyEdited).toBe(true);
    const holidayId = created.body.data.id;

    // Ngày lễ không trùng nhờ index một phần.
    await http()
      .post('/holidays')
      .set(auth())
      .send({ date: '2026-09-02', name: 'Trùng ngày' })
      .expect(409);

    // Định dạng khớp regex nhưng ngày đó không tồn tại.
    await http()
      .post('/holidays')
      .set(auth())
      .send({ date: '2026-02-31', name: 'Không có thật' })
      .expect(400);

    // Tắt ngày nghỉ là một route riêng; PATCH từ chối trường này luôn.
    const rejected = await http()
      .patch(`/holidays/${holidayId}`)
      .set(auth())
      .send({ isActive: false })
      .expect(400);
    expect(rejected.body.message).toBeTruthy();

    const toggled = await http()
      .patch(`/holidays/${holidayId}/status`)
      .set(auth())
      .send({ isActive: false })
      .expect(200);
    expect(toggled.body.data.isActive).toBe(false);

    const listed = await http()
      .get('/holidays?year=2026&isActive=false')
      .set(auth())
      .expect(200);
    expect(listed.body.pagination.total).toBe(1);
    expect(listed.body.data[0].id).toBe(holidayId);

    // Năm khác không được khớp với nó.
    const other = await http()
      .get('/holidays?year=2025')
      .set(auth())
      .expect(200);
    expect(other.body.pagination.total).toBe(0);

    await http().delete(`/holidays/${holidayId}`).set(auth()).expect(200);
    await http()
      .patch(`/holidays/${holidayId}/status`)
      .set(auth())
      .send({ isActive: true })
      .expect(404);
    note(
      'holidays: create/duplicate 409/bad date 400/status route/year filter/delete OK',
    );
  });

  // Kiểm vòng đời refresh token (cần Redis).
  it('issues, rotates and revokes a refresh token', async () => {
    const login = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);
    const first = login.body.data.refreshToken;
    expect(typeof first).toBe('string');

    const refreshed = await http()
      .post('/auth/refresh')
      .send({ refreshToken: first })
      .expect(200);
    expect(typeof refreshed.body.data.accessToken).toBe('string');
    const second = refreshed.body.data.refreshToken;
    expect(second).not.toBe(first);

    // Xoay vòng: token vừa dùng đã chết, nên replay (hoặc bản sao bị đánh cắp) sẽ thất bại.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: first })
      .expect(401);
    note('refresh: rotates and the spent token is refused (401) OK');

    // Access token mới thực sự dùng được.
    const me = await http()
      .get('/auth/me')
      .set(auth(refreshed.body.data.accessToken))
      .expect(200);
    expect(me.body.data.phoneNumber).toBe(PHONE_OWNER);

    await http()
      .post('/auth/logout')
      .set(auth(refreshed.body.data.accessToken))
      .send({ refreshToken: second })
      .expect(200);
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: second })
      .expect(401);
    note('logout: session revoked, its refresh token no longer works OK');
  });

  it('refuses a password change whose confirmation does not match', async () => {
    const login = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);

    const res = await http()
      .post('/auth/change-password')
      .set(auth(login.body.data.accessToken))
      .send({
        currentPassword: 'password123',
        newPassword: 'password456',
        reEnterPassword: 'different1',
      })
      .expect(400);
    expect(res.body.code).toBe('PASSWORD_CONFIRMATION_MISMATCH');

    // Mật khẩu không đổi: mật khẩu cũ vẫn đăng nhập được.
    await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);
  });

  it('ends every other session when the password changes', async () => {
    const a = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);
    const b = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);

    await http()
      .post('/auth/change-password')
      .set(auth(a.body.data.accessToken))
      .send({
        currentPassword: 'password123',
        newPassword: 'password123',
        reEnterPassword: 'password123',
      })
      .expect(201);

    // Cả hai phiên, không chỉ phiên kia: hệ cũ thu hồi theo userId.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: a.body.data.refreshToken })
      .expect(401);
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: b.body.data.refreshToken })
      .expect(401);
    note('change-password: every refresh token for the user revoked OK');
  });

  it('runs the forgot-password flow end to end', async () => {
    // Mã gửi tới email của tài khoản; tra theo số điện thoại hoặc email đều được.
    const sent = await http()
      .post('/auth/send-forgot-password-otp')
      .send({ identifier: EMAIL_OWNER })
      .expect(200);
    expect(sent.body.data.requiresOtp).toBe(true);
    expect(sent.body.data.sentTo).toMatch(/^ow\*\*\*@/);

    // DEV_BYPASS là lối thoát cho dev; ở đây NODE_ENV=test.
    const verified = await http()
      .post('/auth/verify-forgot-password-otp')
      .send({
        challengeToken: sent.body.data.challengeToken,
        otpCode: 'DEV_BYPASS',
      })
      .expect(200);
    const resetToken = verified.body.data.resetToken;
    expect(typeof resetToken).toBe('string');

    await http()
      .post('/auth/reset-password')
      .send({ token: resetToken, newPassword: 'password123' })
      .expect(200);
    // Reset token chỉ dùng được một lần.
    const reused = await http()
      .post('/auth/reset-password')
      .send({ token: resetToken, newPassword: 'password123' })
      .expect(400);
    expect(reused.body.code).toBe('RESET_TOKEN_USED');

    await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);

    // Access token không phải reset token, dù chữ ký hợp lệ đến đâu.
    const login = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_OWNER, password: 'password123' })
      .expect(201);
    await http()
      .post('/auth/reset-password')
      .send({ token: login.body.data.accessToken, newPassword: 'password123' })
      .expect(400);
    note(
      'forgot-password: otp → reset token → new password; access token refused OK',
    );
  });

  it('reports whether a phone number, email or shop name is taken', async () => {
    const taken = await http()
      .post('/auth/check-availability')
      .send({
        phoneNumber: PHONE_OWNER,
        email: EMAIL_OWNER,
        tenantName: TENANT_NAME,
      })
      .expect(200);
    expect(taken.body.data).toEqual({
      phoneNumberTaken: true,
      emailTaken: true,
      tenantNameTaken: true,
    });

    const free = await http()
      .post('/auth/check-availability')
      .send({
        phoneNumber: '0900000999',
        email: 'free@smoke.example.com',
        tenantName: 'Không tồn tại 26-08',
      })
      .expect(200);
    expect(free.body.data).toEqual({
      phoneNumberTaken: false,
      emailTaken: false,
      tenantNameTaken: false,
    });
    note('check-availability: all three fields reported OK');
  });

  // Chủ shop không đọc/sửa được tenant khác; dashboard chạy SQL viết tay trên Postgres thật.
  it('reports the shop dashboard off real sales', async () => {
    const overview = await http()
      .get('/stats/overview')
      .set(auth())
      .expect(200);
    expect(overview.body.data.revenue).toBeGreaterThan(0);
    expect(overview.body.data.orderCount).toBeGreaterThan(0);
    // aov = round(revenue / orderCount), tính lại ở đây thay vì tin tưởng.
    expect(overview.body.data.aov).toBe(
      Math.round(overview.body.data.revenue / overview.body.data.orderCount),
    );
    // Kỳ trước bằng 0 nên trả null.
    expect(overview.body.data.changePct.revenue).toBeNull();
    note('GET /stats/overview: revenue, AOV, null change-from-zero OK');

    // Chỉ một bucket là hôm nay ở TP.HCM.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date());
    const series = await http()
      .get('/stats/revenue?groupBy=day')
      .set(auth())
      .expect(200);
    expect(series.body.data.groupBy).toBe('day');
    expect(
      series.body.data.series.map((p: { bucket: string }) => p.bucket),
    ).toContain(today);
    const dayTotal = series.body.data.series.reduce(
      (sum: number, p: { revenue: number }) => sum + p.revenue,
      0,
    );
    expect(dayTotal).toBe(overview.body.data.revenue);
    note('GET /stats/revenue: local-day buckets sum to the overview total OK');

    const monthly = await http()
      .get('/stats/revenue?groupBy=month')
      .set(auth())
      .expect(200);
    expect(monthly.body.data.series[0].bucket).toBe(today.slice(0, 7));

    const byMethod = await http()
      .get('/stats/revenue-by-payment-method')
      .set(auth())
      .expect(200);
    expect(byMethod.body.data.breakdown.length).toBeGreaterThan(0);
    // Sắp xếp theo doanh thu giảm dần, như stage $sort cũ.
    const revenues = byMethod.body.data.breakdown.map(
      (row: { revenue: number }) => row.revenue,
    );
    expect([...revenues].sort((a: number, b: number) => b - a)).toEqual(
      revenues,
    );

    const byStaff = await http()
      .get('/stats/revenue-by-staff')
      .set(auth())
      .expect(200);
    expect(byStaff.body.data.staff.length).toBeGreaterThan(0);
    expect(
      byStaff.body.data.staff.reduce(
        (sum: number, row: { revenue: number }) => sum + row.revenue,
        0,
      ),
    ).toBe(overview.body.data.revenue);
    note('revenue-by-payment-method / -by-staff: both re-total to overview OK');

    const top = await http()
      .get('/stats/top-products?sortBy=revenue&limit=5')
      .set(auth())
      .expect(200);
    expect(top.body.data.sortBy).toBe('revenue');
    expect(top.body.data.products.length).toBeGreaterThan(0);
    expect(top.body.data.products[0].productName).toEqual(expect.any(String));
    const topRevenues = top.body.data.products.map(
      (row: { revenue: number }) => row.revenue,
    );
    expect([...topRevenues].sort((a: number, b: number) => b - a)).toEqual(
      topRevenues,
    );
    note('GET /stats/top-products: line revenue summed and ranked in SQL OK');

    // Dòng tiền: góc nhìn sổ của cùng các đơn bán. `flow=ORD` tách chúng theo tiền tố reference.
    const cash = await http().get('/stats/cashflow').set(auth()).expect(200);
    expect(cash.body.data.income).toBeGreaterThan(0);
    expect(cash.body.data.expense).toBeGreaterThan(0);
    expect(cash.body.data.net).toBe(
      cash.body.data.income - cash.body.data.expense,
    );

    // Đơn hoàn tiền ghi khoản chi có tiền tố ORD.
    const salesOnly = await http()
      .get('/stats/cashflow?flow=ORD')
      .set(auth())
      .expect(200);
    // Thừa / thiếu két (các phiên két ở trên) là thu chi thật nhưng không thuộc đơn nào.
    const drawerVariance = (category: string) =>
      (cash.body.data.byCategory as { category: string; total: number }[])
        .filter((row) => row.category === category)
        .reduce((sum, row) => sum + row.total, 0);
    expect(salesOnly.body.data.income).toBe(
      cash.body.data.income - drawerVariance('DRAWER_SURPLUS'),
    );
    expect(salesOnly.body.data.expense).toBeGreaterThan(0);
    // Dòng chi: hoàn đơn và hai khoản trả nợ NCC, cộng thiếu két.
    expect(cash.body.data.expense - salesOnly.body.data.expense).toBe(
      150_000 + drawerVariance('DRAWER_SHORTAGE'),
    );
    // Chuyển quỹ không nằm trong thu chi.
    expect(
      (cash.body.data.byCategory as { category: string }[]).some((row) =>
        row.category.startsWith('FUND_TRANSFER'),
      ),
    ).toBe(false);
    expect(cash.body.data.transferred).toBeGreaterThan(0);
    note('GET /stats/cashflow: flow=ORD selects the sales ledger OK');

    const transactions = await http()
      .get('/stats/cashflow/transactions?page=1&limit=5')
      .set(auth())
      .expect(200);
    expect(transactions.body.data.length).toBeGreaterThan(0);
    expect(transactions.body.pagination.total).toBeGreaterThan(0);
    note('GET /stats/cashflow/transactions: paginated, names resolved OK');

    const inventory = await http()
      .get('/stats/inventory?lowStockThreshold=1000')
      .set(auth())
      .expect(200);
    expect(inventory.body.data.skuCount).toBeGreaterThan(0);
    expect(inventory.body.data.stockValue).toBeGreaterThan(0);
    expect(inventory.body.data.lowStock.length).toBeGreaterThan(0);
    // Địa điểm đa hình được tách thành hai cột nullable - đúng một cột được set.
    const row = inventory.body.data.lowStock[0];
    expect(Boolean(row.branchId) !== Boolean(row.warehouseId)).toBe(true);
    expect(row.locationType).toBe(row.branchId ? 'BRANCH' : 'WAREHOUSE');
    note('GET /stats/inventory: valuation joins cost price, low-stock list OK');
  });

  it('scopes the dashboard by posting, and keeps the platform view for admins', async () => {
    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = staffLogin.body.data.accessToken;

    // Không có quyền báo cáo nào thì guard chặn dashboard trước khi chạy bất kỳ bước phạm vi nào.
    await http().get('/stats/overview').set(auth(staffToken)).expect(403);

    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({ permissions: [{ resource: 'reports', action: 'dashboard' }] })
      .expect(200);

    // Tài khoản được phân công chỉ xem được địa điểm của mình.
    await http()
      .get(`/stats/overview?branchId=${branchId}`)
      .set(auth(staffToken))
      .expect(200);
    await http()
      .get('/stats/overview?branchId=00000000-0000-4000-8000-000000000000')
      .set(auth(staffToken))
      .expect(403);
    note('stats scoping: own branch 200, another branch 403 OK');

    await http().get('/stats/admin/overview').set(auth()).expect(403);

    const adminLogin = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_ADMIN, password: 'password123' })
      .expect(201);
    const platform = await http()
      .get('/stats/admin/overview?groupBy=month')
      .set(auth(adminLogin.body.data.accessToken))
      .expect(200);

    expect(platform.body.data.tenants.total).toBeGreaterThan(0);
    expect(platform.body.data.revenue.groupBy).toBe('month');
    // Trạng thái ticket gộp thành hai nhóm.
    expect(platform.body.data.tickets.total).toBe(
      platform.body.data.tickets.open + platform.body.data.tickets.resolved,
    );
    // Tenant này đã được đặt SePay key trước đó, nên ít nhất một shop đã liên kết.
    expect(platform.body.data.sepay.linked).toBeGreaterThan(0);
    expect(platform.body.data.subscriptions.byStatus.TRIAL).toBeGreaterThan(0);
    note('GET /stats/admin/overview: TENANT_OWNER 403, admin sees platform OK');
  });

  it('rejects a backwards or unparseable stats range', async () => {
    const backwards = await http()
      .get('/stats/overview?fromDate=2026-03-31&toDate=2026-03-01')
      .set(auth())
      .expect(400);
    expect(backwards.body.success).toBe(false);

    await http()
      .get('/stats/overview?fromDate=not-a-date')
      .set(auth())
      .expect(400);
    await http().get('/stats/revenue?groupBy=week').set(auth()).expect(400);
    await http().get('/stats/cashflow?flow=NOPE').set(auth()).expect(400);
    note('stats validation: backwards range, bad date, bad enum all 400 OK');
  });

  // Kiểm luồng ticket hỗ trợ hai chiều.
  it('runs a support ticket from open to closed across both consoles', async () => {
    const adminLogin = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_ADMIN, password: 'password123' })
      .expect(201);
    const adminToken = adminLogin.body.data.accessToken;

    const opened = await http()
      .post('/tickets')
      .set(auth())
      .send({
        title: 'Máy in hoá đơn không kết nối',
        description: 'Sau khi cập nhật, máy in ở quầy 1 không nhận lệnh in.',
        priority: 'HIGH',
      })
      .expect(201);
    const ticketId = opened.body.data.id;
    // Không dùng kiểu `TK-<epoch><2 digits>` cũ - dùng cùng bộ sinh như mọi mã tham chiếu khác.
    expect(opened.body.data.ticketId).toMatch(/^TK[0-9A-F]{10}$/);
    expect(opened.body.data.status).toBe('OPEN');
    // Mô tả cũng là tin nhắn mở đầu, nên luồng tự đủ thông tin.
    expect(opened.body.data.messages).toHaveLength(1);
    expect(opened.body.data.messages[0].message).toContain('máy in ở quầy 1');
    note('POST /tickets: TK reference, status OPEN, opening message OK');

    // Thông báo cho admin là thông báo hệ thống.
    const systemRow = await prisma.notification.findFirst({
      where: { type: 'SYSTEM_TICKET_CREATED', referenceId: ticketId },
      select: { tenantId: true, recipientId: true },
    });
    expect(systemRow).toMatchObject({ tenantId: null, recipientId: null });
    note('ticket created: SYSTEM_TICKET_CREATED for the operators OK');

    const mine = await http().get('/tickets/my').set(auth()).expect(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].id).toBe(ticketId);

    await http().get('/admin/tickets').set(auth()).expect(403);
    note('TENANT_OWNER on /admin/tickets: 403 OK');

    const inbox = await http()
      .get('/admin/tickets?page=1&limit=10')
      .set(auth(adminToken))
      .expect(200);
    expect(inbox.body.data.some((t: { id: string }) => t.id === ticketId)).toBe(
      true,
    );
    expect(inbox.body.pagination.total).toBeGreaterThan(0);

    const answered = await http()
      .post(`/admin/tickets/${ticketId}/reply`)
      .set(auth(adminToken))
      .send({ message: 'Bạn thử rút nguồn máy in và cắm lại giúp mình nhé.' })
      .expect(200);
    expect(answered.body.data.status).toBe('IN_PROGRESS');
    expect(answered.body.data.messages).toHaveLength(2);
    note('admin reply: status IN_PROGRESS, 2 messages OK');

    // Khác với sự kiện mở, câu trả lời phải tới inbox của chủ shop.
    const owned = await prisma.notification.count({
      where: { type: 'TICKET_REPLIED', referenceId: ticketId, tenantId },
    });
    expect(owned).toBeGreaterThan(0);
    note('admin reply: TICKET_REPLIED lands in the owner inbox OK');

    const back = await http()
      .post(`/tickets/${ticketId}/my-reply`)
      .set(auth())
      .send({ message: 'Vẫn không được ạ.' })
      .expect(200);
    // Quay lại OPEN - luồng cần operator trả lời lần nữa.
    expect(back.body.data.status).toBe('OPEN');
    expect(back.body.data.messages).toHaveLength(3);
    note('shop reply: status back to OPEN, 3 messages OK');

    const closed = await http()
      .patch(`/admin/tickets/${ticketId}/close`)
      .set(auth(adminToken))
      .expect(200);
    expect(closed.body.data.status).toBe('CLOSED');

    await http()
      .post(`/tickets/${ticketId}/my-reply`)
      .set(auth())
      .send({ message: 'Cho hỏi thêm' })
      .expect(400);
    note('reply to a CLOSED ticket: 400 OK');

    // Chỉ xóa mềm và một phía: biến mất khỏi danh sách của shop, vẫn còn trong danh sách của operator.
    const removed = await http()
      .delete(`/tickets/${ticketId}`)
      .set(auth())
      .expect(200);
    expect(removed.body.data.isDeletedByTenant).toBe(true);

    const afterDelete = await http().get('/tickets/my').set(auth()).expect(200);
    expect(afterDelete.body.data).toHaveLength(0);

    const adminStillSees = await http()
      .get('/admin/tickets?page=1&limit=50')
      .set(auth(adminToken))
      .expect(200);
    expect(
      adminStillSees.body.data.some((t: { id: string }) => t.id === ticketId),
    ).toBe(true);
    note(
      'DELETE /tickets/:id: hidden from the shop, kept for the operators OK',
    );
  });

  // Kiểm quyền, phạm vi và CRUD của hội thoại AI (không gọi Gemini).
  it('keeps AI conversations private to the person who had them', async () => {
    const staffLogin = await loginOk({
      phoneNumber: PHONE_STAFF,
      password: 'newpass123',
    });
    const staffToken = staffLogin.body.data.accessToken;

    // Quyền trợ lý qua resource `ai_chat`.
    await http().get('/ai/conversations').set(auth(staffToken)).expect(403);
    await http()
      .post('/ai/chat')
      .set(auth(staffToken))
      .send({ message: 'doanh thu tháng này?' })
      .expect(403);
    note('ai: staff without ai_chat on /ai/chat and /ai/conversations 403 OK');

    // Seed trực tiếp: tạo qua /ai/chat sẽ gọi Gemini.
    const owner = await prisma.user.findFirst({
      where: { phoneNumber: PHONE_OWNER },
      select: { id: true },
    });
    const conversation = await prisma.aIChatHistory.create({
      data: {
        tenantId,
        userId: owner!.id,
        title: 'Doanh thu tháng 8',
        messages: [
          { role: 'user', parts: [{ text: 'doanh thu tháng này?' }] },
          { role: 'model', parts: [{ text: '12.000.000đ' }] },
        ],
      },
      select: { id: true },
    });

    const mine = await http().get('/ai/conversations').set(auth()).expect(200);
    expect(mine.body.pagination.total).toBe(1);
    // Danh sách chỉ có tiêu đề - nội dung được lấy từng hội thoại một.
    expect(mine.body.data[0]).not.toHaveProperty('messages');
    expect(mine.body.data[0].title).toBe('Doanh thu tháng 8');

    const detail = await http()
      .get(`/ai/conversations/${conversation.id}`)
      .set(auth())
      .expect(200);
    expect(detail.body.data.messages).toHaveLength(2);

    // Hội thoại thuộc về một người.
    await http()
      .patch(`/roles/${roleId}`)
      .set(auth())
      .send({
        permissions: [
          { resource: 'ai_chat', action: 'read' },
          { resource: 'ai_chat', action: 'delete' },
        ],
      })
      .expect(200);

    const staffList = await http()
      .get('/ai/conversations')
      .set(auth(staffToken))
      .expect(200);
    expect(staffList.body.pagination.total).toBe(0);
    await http()
      .get(`/ai/conversations/${conversation.id}`)
      .set(auth(staffToken))
      .expect(404);
    await http()
      .delete(`/ai/conversations/${conversation.id}`)
      .set(auth(staffToken))
      .expect(404);
    note(
      "ai: a colleague with ai_chat:read cannot reach someone else's thread OK",
    );

    const renamed = await http()
      .put(`/ai/conversations/${conversation.id}`)
      .set(auth())
      .send({ title: 'Báo cáo tháng 8' })
      .expect(200);
    expect(renamed.body.data.title).toBe('Báo cáo tháng 8');

    await http()
      .put(`/ai/conversations/${conversation.id}`)
      .set(auth())
      .send({ title: '   ' })
      .expect(400);

    await http()
      .delete(`/ai/conversations/${conversation.id}`)
      .set(auth())
      .expect(200);
    const after = await http().get('/ai/conversations').set(auth()).expect(200);
    expect(after.body.pagination.total).toBe(0);
    note('ai: rename / delete own conversation, blank title 400 OK');
  });

  // Feed admin chỉ hiện thông báo hệ thống.
  it('gives operators a system feed that cannot touch a shop inbox', async () => {
    const adminLogin = await http()
      .post('/auth/login')
      .send({ phoneNumber: PHONE_ADMIN, password: 'password123' })
      .expect(201);
    const adminToken = adminLogin.body.data.accessToken;

    await http().get('/admin/system-notifications').set(auth()).expect(403);

    const feed = await http()
      .get('/admin/system-notifications?page=1&limit=50')
      .set(auth(adminToken))
      .expect(200);
    expect(feed.body.pagination.total).toBeGreaterThan(0);
    // Feed không chứa thông báo riêng của shop.
    expect(
      feed.body.data.some(
        (row: { type: string }) => row.type === 'SYSTEM_TICKET_CREATED',
      ),
    ).toBe(true);
    for (const row of feed.body.data) {
      expect(row.tenantId).toBeNull();
      expect(row.recipientId).toBeNull();
    }
    note('GET /admin/system-notifications: paginated, null-pair rows only OK');

    // Admin không đụng được thông báo của shop.
    const shopRow = await prisma.notification.findFirst({
      where: { tenantId, type: 'TICKET_REPLIED' },
      select: { id: true },
    });
    await http()
      .patch(`/admin/system-notifications/${shopRow!.id}/read`)
      .set(auth(adminToken))
      .expect(404);
    await http()
      .delete(`/admin/system-notifications/${shopRow!.id}`)
      .set(auth(adminToken))
      .expect(404);
    const untouched = await prisma.notification.findUnique({
      where: { id: shopRow!.id },
      select: { isRead: true },
    });
    expect(untouched!.isRead).toBe(false);
    note("admin cannot mark-read or delete a shop's own notification: 404 OK");

    const target = feed.body.data.find(
      (row: { type: string }) => row.type === 'SYSTEM_TICKET_CREATED',
    );
    const read = await http()
      .patch(`/admin/system-notifications/${target.id}/read`)
      .set(auth(adminToken))
      .expect(200);
    expect(read.body.data.isRead).toBe(true);

    const all = await http()
      .patch('/admin/system-notifications/mark-all-read')
      .set(auth(adminToken))
      .expect(200);
    expect(all.body.success).toBe(true);
    note('mark-read / mark-all-read on the system feed OK');

    // Thông báo chung không hiện trong feed.
    const announced = await http()
      .post('/admin/notifications')
      .set(auth(adminToken))
      .send({
        title: 'Bảo trì hệ thống 02:00 ngày mai',
        description: 'Hệ thống sẽ tạm ngưng khoảng 15 phút để nâng cấp.',
        category: 'Maintenance',
        targetType: 'SELECTION',
        targetTenants: [tenantId],
      })
      .expect(201);
    expect(announced.body.message).toContain('chủ cửa hàng');
    expect(announced.body.data.targetTenants).toHaveLength(1);

    const outbox = await http()
      .get('/admin/notifications')
      .set(auth(adminToken))
      .expect(200);
    expect(outbox.body.pagination.total).toBe(1);
    expect(outbox.body.data[0].targetType).toBe('SELECTION');

    const feedAfter = await http()
      .get('/admin/system-notifications?page=1&limit=50')
      .set(auth(adminToken))
      .expect(200);
    expect(
      feedAfter.body.data.some(
        (row: { type: string }) => row.type === 'ANNOUNCEMENT',
      ),
    ).toBe(false);
    note('announcement: saved to the outbox, absent from the event feed OK');

    // targetType=SELECTION với tenant không phải uuid trả 400, không gửi âm thầm cho không ai.
    await http()
      .post('/admin/notifications')
      .set(auth(adminToken))
      .send({
        title: 'x',
        description: 'y',
        category: 'Security',
        targetType: 'SELECTION',
        targetTenants: ['not-a-uuid'],
      })
      .expect(400);
  });

  it('keeps a tenant owner out of the platform-level /tenants routes', async () => {
    const forbidden = await http().get('/tenants').set(auth()).expect(403);
    expect(forbidden.body.success).toBe(false);

    await http().get(`/tenants/${tenantId}`).set(auth()).expect(403);
    await http()
      .patch(`/tenants/${tenantId}`)
      .set(auth())
      .send({ name: 'hijacked' })
      .expect(403);
    await http().delete(`/tenants/${tenantId}`).set(auth()).expect(403);
    note('TENANT_OWNER on /tenants (list/read/update/delete): 403 OK');
  });

  // Kiểm envelope: danh sách phân trang phẳng, lỗi trả `success: false`.
  it('answers in the { success, message?, data } envelope', async () => {
    const list = await http()
      .get('/products?page=1&limit=5')
      .set(auth())
      .expect(200);
    expect(list.body.success).toBe(true);
    expect(Array.isArray(list.body.data)).toBe(true);
    expect(list.body.pagination.total).toBeGreaterThan(0);

    const missing = await http()
      .get('/products/00000000-0000-4000-8000-000000000000')
      .set(auth())
      .expect(404);
    expect(missing.body).toMatchObject({
      success: false,
      statusCode: 404,
      message: expect.any(String),
    });

    // Lỗi validation nằm trong `errors`.
    const invalid = await http()
      .post('/suppliers')
      .set(auth())
      .send({ supplierName: '' })
      .expect(400);
    expect(invalid.body.success).toBe(false);
    expect(Array.isArray(invalid.body.errors)).toBe(true);

    // Webhook SePay là @RawResponse() - body thuộc về SePay, không thuộc về ta.
    const webhook = await http()
      .post('/webhook/sepay/order')
      .send({ transferType: 'in' })
      .expect(200);
    expect(webhook.body).toEqual({
      success: false,
      message: 'Unknown API key or account',
    });
    note(
      'envelope: list merges, errors carry success:false, webhook stays raw OK',
    );
  });

  // Cuối suite: sổ tiền của tenant này đúng mọi bất biến (test/helpers/money-invariants.ts).
  it('leaves the money ledger consistent', async () => {
    await assertMoneyInvariants(prisma, tenantId);
  });
});
