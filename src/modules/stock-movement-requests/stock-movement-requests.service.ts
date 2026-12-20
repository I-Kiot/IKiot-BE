import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from '../inventories/inventories.service';
import type { LotTrace } from '../inventories/lot-allocation';
import { StockUnitLedger } from '../stock-units/stock-unit-ledger.service';
import type { UnitPick } from '../stock-units/stock-unit-ledger.service';
import { parseManufacturerSerials } from '../stock-units/serial-code';
import { groupPinnedLots } from '../stock-units/unit-allocation';
import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';
import { actualStockOf } from '../inventories/low-stock';
import { NotificationService } from '../notifications/notifications.service';
import { StockMovementNotificationTemplates } from '../notifications/templates/stock-movement.templates';
import { SupplierService } from '../suppliers/suppliers.service';
import {
  LOCATION_SELECT,
  resolveLocations,
} from '../../common/dto/location-ref.dto';
import type { LocationEnd } from '../../common/dto/location-ref.dto';
import { isReturnDirection } from '../../common/constants/location-type';
import {
  ImportSource,
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from '../../common/constants/inventory-ledger';
import { paginate, skipFor } from '../../common/utils/pagination';
import type { AuthUser } from '../../common/types/auth-user.type';
import {
  canActAt,
  isPostedAt,
  postingOf,
} from '../../common/utils/location-access';
import {
  FINAL_MOVEMENT_STATUSES,
  MovementStatus,
  MovementType,
} from './stock-movement.constants';
import {
  CreateStockMovementDto,
  MovementItemDto,
  QueryStockMovementDto,
  ReceiveMovementDto,
  ShipMovementDto,
  UpdateMovementDetailsDto,
} from './dto/stock-movement.dto';
import type { Inventory, Prisma } from '../../../generated/prisma/client';
import { ErrorCode } from '../../common/errors/error-codes';
import { SupplierDebtRefType } from '../../common/constants/supplier-debt';
import { toDong } from '../../common/utils/money';
import { withNestedProfile } from '../../common/utils/user-profile';
import { assertHoldsStock } from '../inventories/stockable';

/** Người trong payload của phiếu: nested qua `withNestedProfile` ở `toResponse`. */
const PERSON_SELECT = {
  id: true,
  phoneNumber: true,
  email: true,
  profileFirstName: true,
  profileLastName: true,
} as const;

const DETAIL_INCLUDE = {
  details: {
    select: {
      id: true,
      productItemId: true,
      quantity: true,
      importPrice: true,
      receivedQuantity: true,
      // Số lỗi của phiếu nhập xưởng.
      defectQuantity: true,
      note: true,
      productItem: {
        select: {
          id: true,
          sku: true,
          productName: true,
          productCode: true,
          itemType: true,
          trackingMode: true,
        },
      },
      // Chiếc đi theo dòng phiếu chuyển (chỉ SKU SERIAL mới có).
      units: {
        select: {
          unitId: true,
          scanned: true,
          shippedAt: true,
          receivedAt: true,
          lostAt: true,
          cancelledAt: true,
          unit: { select: { serialCode: true, unitNo: true } },
        },
        orderBy: { unit: { unitNo: 'asc' } },
      },
    },
  },
  fromSupplier: { select: { id: true, supplierName: true } },
  fromLocation: LOCATION_SELECT,
  toLocation: LOCATION_SELECT,
  createdBy: { select: PERSON_SELECT },
  // Ai đã mở / xuất / nhận / duyệt / huỷ phiếu: các cột này chỉ do chính bước đó ghi (xem `claim`).
  shippedBy: { select: PERSON_SELECT },
  receivedBy: { select: PERSON_SELECT },
  approvedBy: { select: PERSON_SELECT },
  cancelledBy: { select: PERSON_SELECT },
} as const satisfies Prisma.StockMovementRequestInclude;

type MovementRow = Prisma.StockMovementRequestGetPayload<{
  include: typeof DETAIL_INCLUDE;
}>;

/** Service phiếu kho: tồn và trạng thái đổi chung transaction. */
@Injectable()
export class StockMovementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly notifications: NotificationService,
    private readonly suppliers: SupplierService,
    private readonly units: StockUnitLedger,
  ) {}

  async findAll(user: AuthUser, query: QueryStockMovementDto) {
    const tenantId = this.tenantOf(user);
    const where: Prisma.StockMovementRequestWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.movementType) where.movementType = query.movementType;
    if (query.importSource) where.importSource = query.importSource;

    // Tài khoản nhân viên thấy phiếu chạm tới địa điểm của mình, ở cả hai đầu.
    const own = this.postingOf(user);
    if (own) {
      if (!own.locationId) {
        // Không được phân công nơi nào: so khớp trực tiếp cột sẽ âm thầm khớp các dòng null.
        return paginate([], 0, query.page, query.limit);
      }
      where.OR = [
        { fromLocationId: own.locationId },
        { toLocationId: own.locationId },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.stockMovementRequest.findMany({
        where,
        include: DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: skipFor(query.page, query.limit),
        take: query.limit,
      }),
      this.prisma.stockMovementRequest.count({ where }),
    ]);

    return paginate(
      await this.withReceivedUnits(rows.map((row) => this.toResponse(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async findOne(user: AuthUser, id: string) {
    const request = await this.findRow(this.tenantOf(user), id);
    // Xem được từ cả hai đầu: bên gửi và bên nhận đều cần thấy.
    if (
      !this.canActAt(user, this.source(request)) &&
      !this.canActAt(user, this.destination(request))
    ) {
      throw new ForbiddenException({
        code: ErrorCode.STOCK_MOVEMENT_READ_DENIED,
        message: 'You are not allowed to view this stock movement',
      });
    }
    const [response] = await this.withReceivedUnits([this.toResponse(request)]);
    return response;
  }

  async create(user: AuthUser, dto: CreateStockMovementDto) {
    const tenantId = this.tenantOf(user);
    this.assertNoDuplicateItems(dto.details);

    // Kiểm hai đầu phiếu trong một truy vấn.
    const fromId = this.resolveSourceId(user, dto);
    const ends = await resolveLocations(this.prisma, tenantId, [
      fromId,
      dto.toLocationId,
    ]);
    const from = fromId ? ends.get(fromId)! : null;
    const to = dto.toLocationId ? ends.get(dto.toLocationId)! : null;
    // IMPORT không có nguồn nên lọc theo đích; bỏ qua thì nhân viên có thể nhập hàng vào kho bất kỳ.
    if (dto.movementType === MovementType.IMPORT) {
      if (to) this.assertCanActAt(user, to);
    } else if (this.isTransferType(dto.movementType)) {
      // Bên gửi hoặc bên nhận đều tạo được phiếu chuyển.
      if (!this.canActAt(user, from) && !this.canActAt(user, to)) {
        throw new ForbiddenException({
          code: ErrorCode.STOCK_MOVEMENT_LOCATION_DENIED,
          message:
            'A transfer must be raised from either its source or its destination',
        });
      }
    } else if (from) {
      // ADJUST đếm tồn tại một nơi, nên chỉ lập tại đó.
      this.assertCanActAt(user, from);
    }
    this.assertEndpointsValid(dto.movementType, from, to);

    const details = await this.prepareLines(
      tenantId,
      dto.movementType,
      from,
      dto.details,
    );

    const totalPrice =
      dto.movementType === MovementType.ADJUST ? 0 : this.totalOf(details);

    if (dto.movementType === MovementType.IMPORT) {
      // Hàng của xưởng chỉ về qua yêu cầu sản xuất (contract §3).
      const supplier = await this.suppliers.requireForImport(
        tenantId,
        dto.fromSupplierId,
        ImportSource.SUPPLIER,
      );
      this.suppliers.assertCreditHeadroom(supplier, totalPrice);
    }

    // IMPORT và ADJUST không có gì để chọn và đóng gói, nên mở ở PENDING.
    const status =
      dto.movementType === MovementType.IMPORT ||
      dto.movementType === MovementType.ADJUST
        ? MovementStatus.PENDING
        : MovementStatus.DRAFT;

    const created = await this.prisma.stockMovementRequest.create({
      data: {
        tenantId,
        movementType: dto.movementType,
        // Phiếu nhập phải có nguồn.
        importSource:
          dto.movementType === MovementType.IMPORT
            ? ImportSource.SUPPLIER
            : null,
        status,
        note: dto.note,
        createdById: user.userId,
        totalPrice,
        fromSupplierId: dto.fromSupplierId,
        fromLocationId: from?.id ?? null,
        toLocationId: to?.id ?? null,
        details: { create: details },
      },
      include: DETAIL_INCLUDE,
    });

    // Báo bên gửi khi bên nhận xin hàng.
    const pulledIn =
      this.isTransferType(created.movementType) &&
      this.isPostedAt(user, this.destination(created)) &&
      !this.isPostedAt(user, this.source(created));

    await this.notifyMovement(created, user.userId, {
      ...(pulledIn
        ? StockMovementNotificationTemplates.requested(created.id)
        : StockMovementNotificationTemplates.created(
            created.id,
            created.movementType,
          )),
      ...this.createdAudience(created.movementType),
    });

    return this.toResponse(created);
  }

  /** Thay các dòng. Chỉ được khi phiếu còn đang soạn. */
  async updateDetails(
    user: AuthUser,
    id: string,
    dto: UpdateMovementDetailsDto,
  ) {
    const tenantId = this.tenantOf(user);
    const request = await this.findRow(tenantId, id);
    this.assertNoDuplicateItems(dto.details);

    const isTransfer = this.isTransferType(request.movementType);

    if (isTransfer) {
      this.assertStatus(request, [MovementStatus.OPENING]);
      // Hai đầu vẫn sửa được danh sách khi phiếu còn mở.
      if (
        !this.canActAt(user, this.source(request)) &&
        !this.canActAt(user, this.destination(request))
      ) {
        throw new ForbiddenException({
          code: ErrorCode.STOCK_MOVEMENT_WRITE_DENIED,
          message: 'You are not allowed to edit this stock movement',
        });
      }
    } else {
      this.assertStatus(request, [MovementStatus.PENDING]);
      const end =
        request.movementType === MovementType.IMPORT
          ? this.destination(request)
          : this.source(request);
      this.assertCanActAt(user, end);
    }

    const details = await this.prepareLines(
      tenantId,
      request.movementType,
      this.source(request),
      dto.details,
    );

    const totalPrice =
      request.movementType === MovementType.ADJUST ? 0 : this.totalOf(details);

    if (request.movementType === MovementType.IMPORT) {
      const supplier = await this.suppliers.requireForImport(
        tenantId,
        request.fromSupplierId,
        ImportSource.SUPPLIER,
      );
      this.suppliers.assertCreditHeadroom(supplier, totalPrice);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // Chiếm phiếu trước khi thay dòng.
      await this.claim(tx, tenantId, id, [request.status], { totalPrice });
      await tx.stockMovementRequestItem.deleteMany({
        where: { requestId: id },
      });
      return tx.stockMovementRequest.update({
        where: { id },
        data: { details: { create: details } },
        include: DETAIL_INCLUDE,
      });
    });

    return this.toResponse(updated);
  }

  /** DRAFT → OPENING: nơi gửi bắt đầu soạn hàng. */
  async open(user: AuthUser, id: string) {
    const request = await this.findRow(this.tenantOf(user), id);
    this.assertCanActAt(user, this.source(request));
    this.assertStatus(request, [MovementStatus.DRAFT]);
    await this.assertSourceStock(this.prisma, request);

    return this.toResponse(
      await this.setStatus(
        this.tenantOf(user),
        id,
        [MovementStatus.DRAFT],
        MovementStatus.OPENING,
      ),
    );
  }

  /** OPENING → CLOSED: soạn xong, danh sách chốt. */
  async close(user: AuthUser, id: string) {
    const request = await this.findRow(this.tenantOf(user), id);
    this.assertCanActAt(user, this.source(request));
    this.assertStatus(request, [MovementStatus.OPENING]);
    if (request.details.length === 0) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_EMPTY,
        message: 'A stock movement with no items cannot be closed',
      });
    }
    await this.assertSourceStock(this.prisma, request);

    return this.toResponse(
      await this.setStatus(
        this.tenantOf(user),
        id,
        [MovementStatus.OPENING],
        MovementStatus.CLOSED,
      ),
    );
  }

  /** → IN_TRANSIT: hàng rời kho thật, nên trừ nguồn và đổi trạng thái chung một transaction. */
  async ship(user: AuthUser, id: string, dto?: ShipMovementDto) {
    const tenantId = this.tenantOf(user);
    const request = await this.findRow(tenantId, id);
    this.assertCanActAt(user, this.source(request));
    this.assertStatus(request, [MovementStatus.CLOSED, MovementStatus.PENDING]);
    // Lý do như `receive`, sớm hơn: hàng rời nguồn tại đây, và dòng combo sau đó không bao giờ nhận được.
    assertHoldsStock(request.details.map((line) => line.productItem));

    const isTransfer = this.isTransferType(request.movementType);
    const scannedSerials = (dto?.serials ?? []).map((s) => s.trim());
    if (scannedSerials.length > 0 && !isTransfer) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Serials can only be scanned when shipping a transfer',
      });
    }

    const { shipped, crossings } = await this.prisma.$transaction(
      async (tx) => {
        // Chiếm phiếu trước khi trừ kho: hai lần "xuất" cùng lúc thì chỉ một lần trừ.
        await this.claim(
          tx,
          tenantId,
          id,
          [MovementStatus.CLOSED, MovementStatus.PENDING],
          {
            status: MovementStatus.IN_TRANSIT,
            shippedById: user.userId,
            shippedAt: new Date(),
          },
        );
        const lowStock: (Inventory | null)[] = [];

        if (isTransfer) {
          const from = this.source(request)!;
          const serial = await this.units.serialItemIds(
            tx,
            tenantId,
            request.details.map((line) => line.productItemId),
          );
          const bySku = await this.groupSerials(
            tx,
            tenantId,
            scannedSerials,
            request.details.map((line) => line.productItemId),
          );
          const now = new Date();
          for (const line of request.details) {
            const quantity = Number(line.quantity);
            const label = line.productItem.sku ?? line.productItemId;
            // SKU theo dõi từng chiếc: chọn chiếc (quét + tự chọn) rồi rút đúng lô của chúng.
            const pick = serial.has(line.productItemId)
              ? await this.units.takeUnits(tx, {
                  tenantId,
                  productItemId: line.productItemId,
                  locationId: from.id,
                  quantity,
                  serials: bySku.get(line.productItemId),
                  pool: 'SHELF',
                  label,
                })
              : null;
            // Trừ tồn có kiểm tra.
            const after = await this.inventory.deductStock(tx, {
              tenantId,
              productItemId: line.productItemId,
              locationId: from.id,
              quantity,
              label,
              pinnedLots: pick?.pinnedLots,
              ledger: {
                type: InventoryTxType.TRANSFER_OUT,
                referenceType: InventoryRefType.STOCK_MOVEMENT,
                referenceId: request.id,
                createdById: user.userId,
              },
            });
            if (pick) {
              await this.units.leave(tx, pick, {
                type: UnitEventType.TRANSFER_OUT,
                toStatus: UnitStatus.IN_TRANSIT,
                ref: { type: InventoryRefType.STOCK_MOVEMENT, id: request.id },
                actorId: user.userId,
              });
              await tx.stockMovementItemUnit.createMany({
                data: pick.units.map((u) => ({
                  itemId: line.id,
                  unitId: u.id,
                  scanned: u.scanned,
                  shippedAt: now,
                })),
              });
            }
            lowStock.push(this.inventory.lowStockCrossing(after, -quantity));
          }
        }

        return {
          shipped: await this.reload(tx, id),
          crossings: lowStock,
        };
      },
    );

    await this.inventory.notifyLowStock(crossings);
    await this.notifyMovement(shipped, user.userId, {
      ...StockMovementNotificationTemplates.inTransit(shipped.id),
      toActions: ['receive'],
    });

    return this.toResponse(shipped);
  }

  /** Nhận hàng: tăng tồn theo số thực nhận; phiếu nhập thì tăng công nợ NCC. */
  async receive(user: AuthUser, id: string, dto: ReceiveMovementDto) {
    const tenantId = this.tenantOf(user);
    const request = await this.findRow(tenantId, id);
    this.assertCanActAt(user, this.destination(request));
    const receivableStatuses = this.receivableStatuses(
      user,
      request.movementType,
    );
    this.assertStatus(request, receivableStatuses);
    // Chặn combo / dịch vụ.
    assertHoldsStock(request.details.map((line) => line.productItem));

    const receivedByItem = new Map(
      dto.details.map((line) => [line.productItemId, line.receivedQuantity]),
    );
    const missing = request.details.find(
      (line) => !receivedByItem.has(line.productItemId),
    );
    if (missing) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_RECEIVED_QTY_REQUIRED,
        message: `The received quantity is missing for ${missing.productItem.sku ?? missing.productItemId}`,
      });
    }

    // Không nhận quá số đã gửi.
    const over = request.details.find(
      (line) =>
        (receivedByItem.get(line.productItemId) ?? 0) > Number(line.quantity),
    );
    if (over) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_RECEIVED_QTY_EXCEEDS,
        message: `The received quantity for ${over.productItem.sku ?? over.productItemId} exceeds the ${Number(over.quantity)} on the movement`,
      });
    }

    // Serial nhận chỉ dành cho phiếu chuyển; SKU có quét thì số chiếc phải bằng số thực nhận.
    const scannedSerials = (dto.serials ?? []).map((s) => s.trim());
    if (
      scannedSerials.length > 0 &&
      request.movementType === MovementType.IMPORT
    ) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Serials cannot be scanned when receiving a supplier import',
      });
    }

    // Serial hãng chỉ có ở phiếu nhập NCC; mỗi dòng không quá số thực nhận, và không mã nào lặp giữa các dòng.
    const lineSerials = new Map<string, string[]>();
    for (const line of dto.details) {
      if (!line.manufacturerSerials?.length) continue;
      if (request.movementType !== MovementType.IMPORT) {
        throw new BadRequestException({
          code: ErrorCode.VALIDATION_FAILED,
          message: 'Manufacturer serials only apply to a supplier import',
        });
      }
      const parsed = parseManufacturerSerials(line.manufacturerSerials);
      if (parsed.length > line.receivedQuantity) {
        throw new BadRequestException({
          code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
          message: `${parsed.length} serials for ${line.receivedQuantity} received`,
          max: line.receivedQuantity,
        });
      }
      if (parsed.length > 0) lineSerials.set(line.productItemId, parsed);
    }
    parseManufacturerSerials([...lineSerials.values()].flat());

    const totalReceived = [...receivedByItem.values()].reduce(
      (sum, quantity) => sum + quantity,
      0,
    );
    if (totalReceived === 0) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_RECEIVE_EMPTY,
        message:
          'An empty receipt is not allowed: at least one item must have a received quantity above 0',
      });
    }

    const to = this.destination(request)!;
    const isTransferType = this.isTransferType(request.movementType);
    const { received, creditWarning } = await this.prisma.$transaction(
      async (tx) => {
        // Chiếm phiếu trước khi ghi tồn và công nợ.
        await this.claim(tx, tenantId, id, receivableStatuses, {
          status: MovementStatus.RECEIVED,
          receivedById: user.userId,
          receivedAt: new Date(),
        });
        let importCost = 0;
        const serial = await this.units.serialItemIds(
          tx,
          tenantId,
          request.details.map((line) => line.productItemId),
        );
        const bySku = await this.groupSerials(
          tx,
          tenantId,
          scannedSerials,
          request.details.map((line) => line.productItemId),
        );
        const unitRef = {
          type: InventoryRefType.STOCK_MOVEMENT,
          id: request.id,
        };

        for (const line of request.details) {
          const quantity = receivedByItem.get(line.productItemId) ?? 0;
          await tx.stockMovementRequestItem.update({
            where: { id: line.id },
            data: { receivedQuantity: quantity },
          });

          const serialLine = serial.has(line.productItemId);
          const scanned = bySku.get(line.productItemId) ?? [];
          if (scanned.length > 0 && scanned.length !== quantity) {
            throw new BadRequestException({
              code: ErrorCode.STOCK_UNIT_COUNT_MISMATCH,
              message: `${scanned.length} serials scanned for ${line.productItem.sku ?? line.productItemId} but ${quantity} received`,
            });
          }
          // Chiếc đang chuyển của dòng: chia thành chiếc nhận và chiếc thất lạc.
          const split =
            serialLine && isTransferType
              ? await this.splitTransitUnits(tx, line.id, quantity, scanned)
              : null;

          if (quantity > 0) {
            const ledger = {
              referenceType: InventoryRefType.STOCK_MOVEMENT,
              referenceId: request.id,
              createdById: user.userId,
            };
            if (request.movementType === MovementType.IMPORT) {
              importCost += toDong(quantity * Number(line.importPrice ?? 0));
              // Mỗi dòng nhập là một lô theo giá nhập.
              const opened = await this.inventory.openLot(tx, {
                tenantId,
                productItemId: line.productItemId,
                locationId: to.id,
                quantity,
                unitCost:
                  line.importPrice === null
                    ? undefined
                    : Number(line.importPrice),
                sourceType: LotSourceType.SUPPLIER,
                supplierId: request.fromSupplierId,
                importItemId: line.id,
                ledger: { ...ledger, type: InventoryTxType.IMPORT },
              });
              // SKU theo dõi từng chiếc: mỗi chiếc nhập vào là một bản ghi RECEIVE.
              if (serialLine) {
                await this.units.mint(tx, {
                  tenantId,
                  productItemId: line.productItemId,
                  lotId: opened.lotId,
                  locationId: to.id,
                  quantity,
                  isSellable: true,
                  type: UnitEventType.RECEIVE,
                  ref: unitRef,
                  actorId: user.userId,
                  autoAssigned: true,
                  manufacturerSerials: lineSerials.get(line.productItemId),
                });
              } else if (lineSerials.has(line.productItemId)) {
                throw this.serialsNotTracked(line.productItem.sku);
              }
            } else {
              // Hàng chuyển về thành lô con của lô nguồn.
              const trace: LotTrace = { placed: [] };
              const origins = groupPinnedLots(
                (split?.received ?? []).map((row) => row.unit),
              );
              await this.inventory.returnDrawn(tx, {
                tenantId,
                productItemId: line.productItemId,
                toLocationId: to.id,
                quantity,
                drawnBy: {
                  referenceType: InventoryRefType.STOCK_MOVEMENT,
                  referenceId: request.id,
                },
                ledger: { ...ledger, type: InventoryTxType.TRANSFER_IN },
                ifNeverDrawn: { sourceType: LotSourceType.OPENING },
                pinnedOrigins: origins.length > 0 ? origins : undefined,
                trace: serialLine ? trace : undefined,
              });
              if (serialLine) {
                await this.units.restore(tx, {
                  tenantId,
                  productItemId: line.productItemId,
                  candidates: (split?.received ?? []).map((row) => ({
                    id: row.unitId,
                  })),
                  trace,
                  toLocationId: to.id,
                  isSellable: true,
                  type: UnitEventType.TRANSFER_IN,
                  countTransfer: true,
                  ref: unitRef,
                  actorId: user.userId,
                });
              }
            }
          }

          if (split) {
            await this.settleTransitUnits(tx, {
              tenantId,
              user,
              request,
              productItemId: line.productItemId,
              split,
              from: this.source(request)!,
              note: dto.note,
            });
          }
        }

        if (isTransferType) {
          await this.recordTransferLoss(
            tx,
            user,
            request,
            receivedByItem,
            dto.note,
          );
        }

        const warning =
          request.movementType === MovementType.IMPORT && request.fromSupplierId
            ? await this.suppliers.charge(
                tx,
                tenantId,
                request.fromSupplierId,
                importCost,
                request.details
                  .filter(
                    (line) => (receivedByItem.get(line.productItemId) ?? 0) > 0,
                  )
                  .map((line) => line.productItemId),
                {
                  actorId: user.userId,
                  type: SupplierDebtRefType.STOCK_MOVEMENT,
                  id: request.id,
                },
              )
            : null;

        return {
          received: await this.reload(tx, id),
          creditWarning: warning,
        };
      },
    );

    if (request.fromSupplierId) {
      await this.suppliers.notifyCreditWarning(
        tenantId,
        user.userId,
        request.fromSupplierId,
        creditWarning,
      );
    }

    await this.notifyMovement(received, user.userId, {
      ...StockMovementNotificationTemplates.received(received.id),
      notifyCreator: true,
      fromActions: ['read'],
      toActions: ['read'],
    });

    const [response] = await this.withReceivedUnits([
      this.toResponse(received),
    ]);
    return response;
  }

  /** Áp số kiểm kê; từ chối nếu ra tồn âm. */
  async approveAdjust(user: AuthUser, id: string) {
    const tenantId = this.tenantOf(user);
    const request = await this.findRow(tenantId, id);
    this.assertCanActAt(user, this.source(request));

    if (request.movementType !== MovementType.ADJUST) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_NOT_ADJUST,
        message: 'Only a stocktake can be approved this way',
      });
    }
    this.assertStatus(request, [MovementStatus.PENDING]);
    assertHoldsStock(request.details.map((line) => line.productItem));

    const from = this.source(request)!;
    await this.assertCountIsCurrent(tenantId, from.id, request);
    const changes = request.details.map((line) => {
      if (line.receivedQuantity === null) {
        throw new BadRequestException({
          code: ErrorCode.STOCK_MOVEMENT_COUNTED_QTY_REQUIRED,
          message: `The counted quantity is missing for ${line.productItem.sku ?? line.productItemId}`,
        });
      }
      return {
        productItemId: line.productItemId,
        label: line.productItem.sku ?? line.productItemId,
        delta: Number(line.receivedQuantity) - Number(line.quantity),
      };
    });

    if (changes.every((change) => change.delta === 0)) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_NO_ADJUSTMENT,
        message:
          'Nothing to adjust: the counted quantity matches the system for every item',
      });
    }

    const { completed, crossings } = await this.prisma.$transaction(
      async (tx) => {
        await this.claim(tx, tenantId, id, [MovementStatus.PENDING], {
          status: MovementStatus.COMPLETED,
          approvedById: user.userId,
          approvedAt: new Date(),
        });
        const lowStock: (Inventory | null)[] = [];
        const serial = await this.units.serialItemIds(
          tx,
          tenantId,
          changes.map((change) => change.productItemId),
        );
        const unitRef = {
          type: InventoryRefType.STOCK_MOVEMENT,
          id: request.id,
        };

        for (const change of changes) {
          if (change.delta === 0) continue;

          if (change.delta < 0) {
            const current = await tx.inventory.findFirst({
              where: {
                tenantId,
                productItemId: change.productItemId,
                locationId: from.id,
              },
              select: { stock: true, lockedStock: true },
            });
            const stock = current?.stock ?? 0;
            const locked = current?.lockedStock ?? 0;
            if (stock + change.delta < 0) {
              throw new BadRequestException({
                code: ErrorCode.STOCK_MOVEMENT_ADJUST_NEGATIVE,
                message: `The adjustment takes ${change.label} below 0 in stock (${stock} on hand, adjustment ${change.delta})`,
              });
            }
            // Hàng đã đóng gói cho đơn không kiểm giảm được.
            if (stock - locked + change.delta < 0) {
              throw new BadRequestException({
                code: ErrorCode.STOCK_MOVEMENT_ADJUST_LOCKED,
                message: `Cannot reduce ${change.label} by ${-change.delta}: ${stock - locked} on the shelf, ${locked} packed for orders`,
                errors: [
                  {
                    label: change.label,
                    reduceBy: -change.delta,
                    onShelf: stock - locked,
                    locked,
                  },
                ],
              });
            }
          }

          // Thừa thì mở lô mới, thiếu thì rút lô FIFO.
          const key = {
            tenantId,
            productItemId: change.productItemId,
            locationId: from.id,
          };
          const ledger = {
            type: InventoryTxType.ADJUST,
            referenceType: InventoryRefType.STOCK_MOVEMENT,
            referenceId: request.id,
            createdById: user.userId,
          };
          const isSerial = serial.has(change.productItemId);
          let after: Inventory;
          if (change.delta > 0) {
            const opened = await this.inventory.openLot(tx, {
              ...key,
              quantity: change.delta,
              sourceType: LotSourceType.ADJUSTMENT,
              ledger,
            });
            after = opened.inventory;
            // Kiểm thừa: sinh chiếc COUNT_FOUND cho phần tìm thấy.
            if (isSerial) {
              await this.units.mint(tx, {
                tenantId,
                productItemId: change.productItemId,
                lotId: opened.lotId,
                locationId: from.id,
                quantity: change.delta,
                isSellable: true,
                type: UnitEventType.COUNT_FOUND,
                ref: unitRef,
                actorId: user.userId,
                autoAssigned: true,
              });
            }
          } else {
            // Kiểm thiếu: tự chọn chiếc, rút đúng lô của chúng rồi đánh dấu thất lạc.
            const pick = isSerial
              ? await this.units.takeUnits(tx, {
                  tenantId,
                  productItemId: change.productItemId,
                  locationId: from.id,
                  quantity: -change.delta,
                  pool: 'SHELF',
                  label: change.label,
                })
              : null;
            after = await this.inventory.deductStock(tx, {
              ...key,
              quantity: -change.delta,
              label: change.label,
              pinnedLots: pick?.pinnedLots,
              ledger,
            });
            if (pick) {
              await this.units.leave(tx, pick, {
                type: UnitEventType.COUNT_MISSING,
                toStatus: UnitStatus.LOST,
                ref: unitRef,
                actorId: user.userId,
              });
            }
          }
          lowStock.push(this.inventory.lowStockCrossing(after, change.delta));
        }

        return {
          completed: await this.reload(tx, id),
          crossings: lowStock,
        };
      },
    );

    await this.inventory.notifyLowStock(crossings);
    return this.toResponse(completed);
  }

  /**
   * Tồn kho đầu kỳ của hàng vừa tạo (file nhập hàng hoá): mỗi địa điểm một phiếu ADJUST
   * đã COMPLETED, ghi trong transaction của người gọi. Đi qua phiếu để mọi thay đổi tồn kho
   * đều có chứng từ - cùng quy tắc với `approveAdjust`, chỉ khác là hệ thống đang ghi 0 nên
   * không cần đếm lại hay chờ duyệt. Người gọi kiểm quyền và địa điểm trước.
   */
  async recordOpeningStock(
    tx: Prisma.TransactionClient,
    args: {
      tenantId: string;
      actorId: string;
      note: string;
      lines: {
        locationId: string;
        productItemId: string;
        quantity: number;
        /** Serial hãng cho các chiếc đầu của dòng (SKU theo dõi serial); phần còn lại tự sinh mã. */
        manufacturerSerials?: readonly string[];
      }[];
    },
  ): Promise<string[]> {
    const byLocation = new Map<
      string,
      {
        productItemId: string;
        quantity: number;
        manufacturerSerials?: readonly string[];
      }[]
    >();
    for (const line of args.lines) {
      if (line.quantity <= 0) continue;
      const list = byLocation.get(line.locationId) ?? [];
      list.push({
        productItemId: line.productItemId,
        quantity: line.quantity,
        manufacturerSerials: line.manufacturerSerials,
      });
      byLocation.set(line.locationId, list);
    }

    const ids: string[] = [];
    const now = new Date();
    for (const [locationId, lines] of byLocation) {
      const movement = await tx.stockMovementRequest.create({
        data: {
          tenantId: args.tenantId,
          movementType: MovementType.ADJUST,
          status: MovementStatus.COMPLETED,
          note: args.note,
          createdById: args.actorId,
          approvedById: args.actorId,
          approvedAt: now,
          totalPrice: 0,
          fromLocationId: locationId,
          // Hàng mới chưa có ở đâu: hệ thống ghi 0, đếm được `quantity`.
          details: {
            create: lines.map((line) => ({
              productItemId: line.productItemId,
              quantity: 0,
              receivedQuantity: line.quantity,
            })),
          },
        },
        select: { id: true },
      });
      const serial = await this.units.serialItemIds(
        tx,
        args.tenantId,
        lines.map((line) => line.productItemId),
      );
      for (const line of lines) {
        const opened = await this.inventory.openLot(tx, {
          tenantId: args.tenantId,
          locationId,
          productItemId: line.productItemId,
          quantity: line.quantity,
          sourceType: LotSourceType.OPENING,
          ledger: {
            type: InventoryTxType.ADJUST,
            referenceType: InventoryRefType.STOCK_MOVEMENT,
            referenceId: movement.id,
            createdById: args.actorId,
          },
        });
        // SKU đã theo dõi từng chiếc thì sinh chiếc OPENING cho tồn đầu kỳ.
        if (serial.has(line.productItemId)) {
          await this.units.mint(tx, {
            tenantId: args.tenantId,
            productItemId: line.productItemId,
            lotId: opened.lotId,
            locationId,
            quantity: line.quantity,
            isSellable: true,
            type: UnitEventType.OPENING,
            ref: { type: InventoryRefType.STOCK_MOVEMENT, id: movement.id },
            actorId: args.actorId,
            autoAssigned: true,
            manufacturerSerials: line.manufacturerSerials,
          });
        }
      }
      ids.push(movement.id);
    }
    return ids;
  }

  /** Huỷ phiếu, trả lại hàng đã rời kho. */
  async cancel(user: AuthUser, id: string) {
    const tenantId = this.tenantOf(user);
    const request = await this.findRow(tenantId, id);

    // Hai đầu đều huỷ được.
    if (
      !this.canActAt(user, this.source(request)) &&
      !this.canActAt(user, this.destination(request))
    ) {
      throw new ForbiddenException({
        code: ErrorCode.STOCK_MOVEMENT_CANCEL_DENIED,
        message: 'You are not allowed to cancel this stock movement',
      });
    }
    if (FINAL_MOVEMENT_STATUSES.includes(request.status)) {
      throw new ConflictException({
        code: ErrorCode.STOCK_MOVEMENT_CANCEL_STATUS_INVALID,
        message: `A stock movement cannot be cancelled while it is ${request.status}`,
      });
    }

    const shouldReturnStock =
      request.status === MovementStatus.IN_TRANSIT &&
      this.isTransferType(request.movementType);

    const cancelled = await this.prisma.$transaction(async (tx) => {
      // Chiếm phiếu trước khi trả hàng về nguồn.
      await this.claim(tx, tenantId, id, [request.status], {
        status: MovementStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledById: user.userId,
      });
      if (shouldReturnStock) {
        const from = this.source(request)!;
        const serial = await this.units.serialItemIds(
          tx,
          tenantId,
          request.details.map((line) => line.productItemId),
        );
        // Trả về đúng các lô đã rời.
        for (const line of request.details) {
          const serialLine = serial.has(line.productItemId);
          const open = serialLine
            ? await this.openTransitUnits(tx, line.id)
            : [];
          const origins = groupPinnedLots(open.map((row) => row.unit));
          const trace: LotTrace = { placed: [] };
          await this.inventory.returnDrawn(tx, {
            tenantId,
            productItemId: line.productItemId,
            toLocationId: from.id,
            quantity: Number(line.quantity),
            drawnBy: {
              referenceType: InventoryRefType.STOCK_MOVEMENT,
              referenceId: request.id,
            },
            ledger: {
              type: InventoryTxType.TRANSFER_IN,
              referenceType: InventoryRefType.STOCK_MOVEMENT,
              referenceId: request.id,
              createdById: user.userId,
              note: 'Huỷ phiếu đang vận chuyển',
            },
            ifNeverDrawn: { sourceType: LotSourceType.OPENING },
            pinnedOrigins: origins.length > 0 ? origins : undefined,
            trace: serialLine ? trace : undefined,
          });
          if (serialLine) {
            // Chiếc về lô gốc, không tính một lần chuyển.
            await this.units.restore(tx, {
              tenantId,
              productItemId: line.productItemId,
              candidates: open.map((row) => ({ id: row.unitId })),
              trace,
              toLocationId: from.id,
              isSellable: true,
              type: UnitEventType.TRANSFER_CANCELLED,
              ref: { type: InventoryRefType.STOCK_MOVEMENT, id: request.id },
              actorId: user.userId,
              note: 'Huỷ phiếu đang vận chuyển',
            });
            await tx.stockMovementItemUnit.updateMany({
              where: { id: { in: open.map((row) => row.id) } },
              data: { cancelledAt: new Date() },
            });
          }
        }
      }

      return this.reload(tx, id);
    });

    await this.notifyMovement(cancelled, user.userId, {
      ...StockMovementNotificationTemplates.cancelled(cancelled.id),
      notifyCreator: true,
      fromActions: ['read'],
      toActions: ['read'],
    });

    return this.toResponse(cancelled);
  }

  /** Chiếc đang chuyển của một dòng phiếu: chưa nhận, chưa thất lạc, chưa huỷ; xếp theo thứ tự FIFO. */
  private async openTransitUnits(tx: Prisma.TransactionClient, itemId: string) {
    const rows = await tx.stockMovementItemUnit.findMany({
      where: { itemId, receivedAt: null, lostAt: null, cancelledAt: null },
      select: {
        id: true,
        unitId: true,
        unit: {
          select: {
            id: true,
            lotId: true,
            unitNo: true,
            serialCode: true,
            lot: { select: { receivedAt: true } },
          },
        },
      },
    });
    return rows.sort(
      (a, b) =>
        a.unit.lot.receivedAt.getTime() - b.unit.lot.receivedAt.getTime() ||
        a.unit.lotId.localeCompare(b.unit.lotId) ||
        a.unit.unitNo - b.unit.unitNo,
    );
  }

  /** Chia chiếc đang chuyển của dòng thành chiếc nhận (theo serial quét, hoặc tự chọn FIFO) và chiếc không nhận. */
  private async splitTransitUnits(
    tx: Prisma.TransactionClient,
    itemId: string,
    receivedQuantity: number,
    scanned: readonly string[],
  ) {
    const open = await this.openTransitUnits(tx, itemId);
    let received: typeof open;
    if (scanned.length > 0) {
      const byCode = new Map(open.map((row) => [row.unit.serialCode, row]));
      received = scanned.map((code) => {
        const row = byCode.get(code);
        if (!row) {
          throw new ConflictException({
            code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE,
            message: `Serial ${code} is not in transit on this line`,
          });
        }
        return row;
      });
    } else {
      received = open.slice(0, receivedQuantity);
    }
    const taken = new Set(received.map((row) => row.id));
    return { received, lost: open.filter((row) => !taken.has(row.id)) };
  }

  /** Ghi nhận phần chiếc của dòng đã nhận: chiếc nhận có `receivedAt`, chiếc còn lại thất lạc (LOST, `lostAt`). */
  private async settleTransitUnits(
    tx: Prisma.TransactionClient,
    args: {
      tenantId: string;
      user: AuthUser;
      request: MovementRow;
      productItemId: string;
      split: Awaited<ReturnType<StockMovementService['splitTransitUnits']>>;
      from: LocationEnd;
      note?: string;
    },
  ): Promise<void> {
    const now = new Date();
    if (args.split.received.length > 0) {
      await tx.stockMovementItemUnit.updateMany({
        where: { id: { in: args.split.received.map((row) => row.id) } },
        data: { receivedAt: now },
      });
    }
    if (args.split.lost.length === 0) return;
    const pick: UnitPick = {
      tenantId: args.tenantId,
      productItemId: args.productItemId,
      locationId: args.from.id,
      fromStatus: UnitStatus.IN_TRANSIT,
      pinnedLots: [],
      units: args.split.lost.map((row) => ({
        id: row.unit.id,
        unitNo: row.unit.unitNo,
        serialCode: row.unit.serialCode,
        lotId: row.unit.lotId,
        locationId: null,
        storageNodeId: null,
        scanned: true,
      })),
    };
    await this.units.leave(tx, pick, {
      type: UnitEventType.TRANSFER_LOSS,
      toStatus: UnitStatus.LOST,
      ref: { type: InventoryRefType.STOCK_MOVEMENT, id: args.request.id },
      actorId: args.user.userId,
      note: args.note,
    });
    await tx.stockMovementItemUnit.updateMany({
      where: { id: { in: args.split.lost.map((row) => row.id) } },
      data: { lostAt: now },
    });
  }

  /** Gom serial quét theo SKU: mã không tồn tại, trùng, hoặc thuộc SKU không có trên phiếu thì báo lỗi. */
  private serialsNotTracked(sku: string | null) {
    return new BadRequestException({
      code: ErrorCode.STOCK_UNIT_SERIAL_NOT_TRACKED,
      message: `${sku ?? 'This item'} is not tracked per unit, so it takes no manufacturer serials`,
    });
  }

  private async groupSerials(
    tx: Prisma.TransactionClient,
    tenantId: string,
    serials: readonly string[],
    allowedItemIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const bySku = new Map<string, string[]>();
    if (serials.length === 0) return bySku;
    const seen = new Set<string>();
    const dup = serials.filter((code) => seen.size === seen.add(code).size);
    if (dup.length > 0) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
        message: `Duplicate serials: ${[...new Set(dup)].join(', ')}`,
      });
    }
    const rows = await tx.stockUnit.findMany({
      where: { tenantId, serialCode: { in: [...serials] } },
      select: { serialCode: true, productItemId: true },
    });
    const itemOf = new Map(rows.map((r) => [r.serialCode, r.productItemId]));
    const allowed = new Set(allowedItemIds);
    for (const code of serials) {
      const itemId = itemOf.get(code);
      if (!itemId) {
        throw new NotFoundException({
          code: ErrorCode.STOCK_UNIT_NOT_FOUND,
          message: `Serial ${code} not found`,
        });
      }
      if (!allowed.has(itemId)) {
        throw new BadRequestException({
          code: ErrorCode.STOCK_UNIT_WRONG_ITEM,
          message: `Serial ${code} does not belong to any item on this movement`,
        });
      }
      bySku.set(itemId, [...(bySku.get(itemId) ?? []), code]);
    }
    return bySku;
  }

  /** Ghi `TRANSFER_LOSS` cho phần nhận thiếu: hàng đã rời nơi gửi nhưng không về nơi nhận. */
  private async recordTransferLoss(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    request: MovementRow,
    receivedByItem: ReadonlyMap<string, number>,
    note?: string,
  ): Promise<void> {
    const from = this.source(request)!;
    for (const line of request.details) {
      const sent = Number(line.quantity);
      const received = receivedByItem.get(line.productItemId) ?? 0;
      const short = sent - received;
      if (short <= 0) continue;

      const out = await tx.inventoryTransaction.findFirst({
        where: {
          tenantId: request.tenantId,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: request.id,
          productItemId: line.productItemId,
          type: InventoryTxType.TRANSFER_OUT,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { lotId: true, unitCost: true },
      });
      if (!out) continue;
      const shelf = await tx.inventory.findFirst({
        where: {
          tenantId: request.tenantId,
          locationId: from.id,
          productItemId: line.productItemId,
        },
        select: { stock: true },
      });
      // Số lượng 0: tồn đã trừ ở `TRANSFER_OUT`, dòng này chỉ ghi lại phần thất lạc.
      await tx.inventoryTransaction.create({
        data: {
          tenantId: request.tenantId,
          locationId: from.id,
          productItemId: line.productItemId,
          type: InventoryTxType.TRANSFER_LOSS,
          quantity: 0,
          balanceAfter: shelf?.stock ?? 0,
          unitCost: out.unitCost,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: request.id,
          note: `Thiếu ${short}: xuất ${sent}, nhận ${received}${note ? `. ${note}` : ''}`,
          createdById: user.userId,
          lotId: out.lotId,
        },
      });
    }
  }

  /** Tồn lúc duyệt phải còn bằng số hệ thống đã chụp lúc lập phiếu, nếu không số đếm đã cũ. */
  private async assertCountIsCurrent(
    tenantId: string,
    locationId: string,
    request: MovementRow,
  ): Promise<void> {
    const rows = await this.prisma.inventory.findMany({
      where: {
        tenantId,
        locationId,
        productItemId: {
          in: request.details.map((line) => line.productItemId),
        },
      },
      select: { productItemId: true, stock: true },
    });
    const stockByItem = new Map(
      rows.map((row) => [row.productItemId, row.stock]),
    );
    const stale = request.details
      .map((line) => ({
        label: line.productItem.sku ?? line.productItemId,
        recorded: Number(line.quantity),
        current: stockByItem.get(line.productItemId) ?? 0,
      }))
      .filter((line) => line.recorded !== line.current);
    if (stale.length === 0) return;
    throw new ConflictException({
      code: ErrorCode.STOCK_MOVEMENT_ADJUST_STALE,
      message: `Stock changed since this stocktake was raised - ${stale
        .map((line) => `${line.label}: ${line.recorded} -> ${line.current}`)
        .join('; ')}. Update the system quantities and recount`,
      errors: stale,
    });
  }

  // ─── Chuẩn bị dòng ───

  /** Dòng nhập cần giá và số lượng, giá nhập không vượt giá bán lẻ. */
  private async prepareImportLines(tenantId: string, lines: MovementItemDto[]) {
    const items = await this.itemsById(tenantId, lines);

    return lines.map((line) => {
      const item = items.get(line.productItemId)!;
      if (!line.quantity || line.quantity <= 0) {
        throw new BadRequestException({
          code: ErrorCode.QUANTITY_MUST_BE_POSITIVE,
          message: `The quantity must be greater than 0 for ${item.sku ?? item.id}`,
        });
      }
      if (!line.importPrice || line.importPrice <= 0) {
        throw new BadRequestException({
          code: ErrorCode.IMPORT_PRICE_MUST_BE_POSITIVE,
          message: `The import price must be greater than 0 for ${item.sku ?? item.id}`,
        });
      }
      if (line.importPrice > Number(item.retailPrice)) {
        throw new BadRequestException({
          code: ErrorCode.IMPORT_PRICE_ABOVE_RETAIL,
          message: `The import price cannot exceed the retail price (${Number(item.retailPrice)}) for ${item.sku ?? item.id}`,
        });
      }
      return {
        productItemId: line.productItemId,
        quantity: line.quantity,
        importPrice: line.importPrice,
        note: line.note,
      };
    });
  }

  /** Dòng xuất/trả: giá mặc định là giá vốn, nguồn phải đủ hàng. */
  private async prepareTransferLines(
    tenantId: string,
    from: LocationEnd,
    lines: MovementItemDto[],
  ) {
    const items = await this.itemsById(tenantId, lines);

    const prepared = lines.map((line) => {
      const item = items.get(line.productItemId)!;
      if (!line.quantity || line.quantity <= 0) {
        throw new BadRequestException({
          code: ErrorCode.QUANTITY_MUST_BE_POSITIVE,
          message: `The quantity must be greater than 0 for ${item.sku ?? item.id}`,
        });
      }
      return {
        productItemId: line.productItemId,
        quantity: line.quantity,
        importPrice: line.importPrice ?? Number(item.costPrice),
        note: line.note,
      };
    });

    await this.assertStockCovers(this.prisma, tenantId, from, prepared);
    return prepared;
  }

  /** Dòng kiểm kê: số kiểm đếm và số hệ thống. */
  private async prepareAdjustLines(
    tenantId: string,
    from: LocationEnd,
    lines: MovementItemDto[],
  ) {
    const items = await this.itemsById(tenantId, lines);
    const stock = await this.prisma.inventory.findMany({
      where: {
        tenantId,
        locationId: from.id,
        productItemId: { in: lines.map((line) => line.productItemId) },
      },
      select: { productItemId: true, stock: true },
    });
    const stockByItem = new Map(
      stock.map((row) => [row.productItemId, row.stock]),
    );

    return lines.map((line) => {
      const item = items.get(line.productItemId)!;
      if (line.receivedQuantity === undefined) {
        throw new BadRequestException({
          code: ErrorCode.STOCK_MOVEMENT_COUNTED_QTY_REQUIRED,
          message: `A counted quantity is required for ${item.sku ?? item.id}`,
        });
      }
      return {
        productItemId: line.productItemId,
        quantity: line.quantity ?? stockByItem.get(line.productItemId) ?? 0,
        receivedQuantity: line.receivedQuantity,
        note: line.note,
      };
    });
  }

  private async itemsById(tenantId: string, lines: MovementItemDto[]) {
    const ids = [...new Set(lines.map((line) => line.productItemId))];
    const items = await this.prisma.productItem.findMany({
      where: { tenantId, id: { in: ids } },
      select: {
        id: true,
        sku: true,
        retailPrice: true,
        costPrice: true,
        itemType: true,
      },
    });
    if (items.length !== ids.length) {
      throw new NotFoundException({
        code: ErrorCode.PRODUCT_ITEM_NOT_FOUND,
        message: 'Product item not found',
      });
    }
    // Đọc dòng phiếu.
    assertHoldsStock(items);
    return new Map(items.map((item) => [item.id, item]));
  }

  // ─── Kiểm tra ───

  private assertNoDuplicateItems(lines: MovementItemDto[]): void {
    const ids = lines.map((line) => line.productItemId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_DUPLICATE_ITEM,
        message: 'An item may appear only once on a stock movement',
      });
    }
  }

  /** Trạng thái người này được nhận hàng: đơn nhập chưa vận chuyển chỉ chủ shop nhận được. */
  private receivableStatuses(user: AuthUser, movementType: string): string[] {
    const isLocationStaff = this.postingOf(user) !== null;
    if (movementType === MovementType.IMPORT && !isLocationStaff) {
      return [MovementStatus.PENDING, MovementStatus.IN_TRANSIT];
    }
    return [MovementStatus.IN_TRANSIT];
  }

  private assertStatus(request: MovementRow, allowed: readonly string[]): void {
    if (!allowed.includes(request.status)) {
      throw new ConflictException({
        code: ErrorCode.STOCK_MOVEMENT_STATUS_INVALID,
        message: `This action is only valid while the movement is ${allowed.join(' or ')} (currently ${request.status})`,
      });
    }
  }

  /** Kiểm các trường bắt buộc theo loại phiếu. */
  private assertEndpointsValid(
    movementType: string,
    from: LocationEnd | null,
    to: LocationEnd | null,
  ): void {
    if (movementType === MovementType.IMPORT) {
      if (!to)
        throw new BadRequestException({
          code: ErrorCode.STOCK_MOVEMENT_DESTINATION_REQUIRED,
          message: 'An import must have a destination location',
        });
    } else {
      if (!from)
        throw new BadRequestException({
          code: ErrorCode.STOCK_MOVEMENT_SOURCE_REQUIRED,
          message: 'This movement must have a source location',
        });
      if (movementType === MovementType.ADJUST) {
        // Kiểm kê không có nơi nhận.
        if (to) {
          throw new BadRequestException({
            code: ErrorCode.STOCK_MOVEMENT_ADJUST_HAS_DESTINATION,
            message: 'A stocktake has no destination location',
          });
        }
      } else {
        if (!to)
          throw new BadRequestException({
            code: ErrorCode.STOCK_MOVEMENT_DESTINATION_REQUIRED,
            message: 'This movement must have a destination location',
          });
        this.assertTransferMakesSense(movementType, from, to);
      }
    }
  }

  /** Dựng dòng theo loại phiếu. */
  private async prepareLines(
    tenantId: string,
    movementType: string,
    from: LocationEnd | null,
    lines: MovementItemDto[],
  ) {
    if (movementType === MovementType.IMPORT) {
      return this.prepareImportLines(tenantId, lines);
    }
    if (!from)
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_SOURCE_REQUIRED,
        message: 'This movement must have a source location',
      });
    return movementType === MovementType.ADJUST
      ? this.prepareAdjustLines(tenantId, from, lines)
      : this.prepareTransferLines(tenantId, from, lines);
  }

  /** Phiếu chuyển phải đến nơi khác; chiều trả hàng thì dùng RETURN. */
  private assertTransferMakesSense(
    movementType: string,
    from: LocationEnd,
    to: LocationEnd,
  ): void {
    if (from.id === to.id) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_SAME_LOCATION,
        message: 'The source and destination locations must be different',
      });
    }
    if (
      movementType === MovementType.EXPORT &&
      isReturnDirection(from.type, to.type)
    ) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_SHOULD_BE_RETURN,
        message:
          'Moving stock from a branch back to a warehouse must use a RETURN, not an EXPORT',
      });
    }
  }

  /** Nguồn phải đủ hàng cho mọi dòng. */
  private async assertSourceStock(
    client: Prisma.TransactionClient | PrismaService,
    request: MovementRow,
  ): Promise<void> {
    if (
      request.movementType !== MovementType.EXPORT &&
      request.movementType !== MovementType.RETURN
    ) {
      return;
    }
    await this.assertStockCovers(
      client,
      request.tenantId,
      this.source(request)!, // phiếu xuất/trả luôn có nguồn
      request.details.map((line) => ({
        productItemId: line.productItemId,
        quantity: Number(line.quantity),
      })),
    );
  }

  private async assertStockCovers(
    client: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    from: LocationEnd,
    lines: { productItemId: string; quantity: number }[],
  ): Promise<void> {
    if (lines.length === 0) return;

    const rows = await client.inventory.findMany({
      where: {
        tenantId,
        locationId: from.id,
        productItemId: { in: lines.map((line) => line.productItemId) },
      },
      select: { productItemId: true, stock: true, lockedStock: true },
    });
    // Chỉ hàng trên kệ được chuyển.
    const stockByItem = new Map(
      rows.map((row) => [row.productItemId, actualStockOf(row)]),
    );

    for (const line of lines) {
      const available = stockByItem.get(line.productItemId) ?? 0;
      if (line.quantity > available) {
        throw new BadRequestException({
          code: ErrorCode.INSUFFICIENT_STOCK,
          message: `A quantity of ${line.quantity} exceeds the ${available} on the shelf at the source location`,
        });
      }
    }
  }

  // ─── Quyền ───

  private tenantOf(user: AuthUser): string {
    if (!user.tenantId) {
      throw new ForbiddenException({
        code: ErrorCode.ACCOUNT_HAS_NO_TENANT,
        message: 'This account does not belong to any shop',
      });
    }
    return user.tenantId;
  }

  /** Nơi nhân viên được gán, null nếu làm được mọi nơi. */
  private postingOf(user: AuthUser): { locationId: string | null } | null {
    return postingOf(user);
  }

  /** Người dùng có được thao tác tại địa điểm này không. */
  private canActAt(user: AuthUser, location: LocationEnd | null): boolean {
    return canActAt(user, location);
  }

  /** Phiếu chuyển giữa hai địa điểm của mình. */
  private isTransferType(movementType: string): boolean {
    return (
      movementType === MovementType.EXPORT ||
      movementType === MovementType.RETURN
    );
  }

  /** Có đúng nơi người dùng làm việc không. */
  private isPostedAt(user: AuthUser, location: LocationEnd | null): boolean {
    return isPostedAt(user, location);
  }

  /** Thiếu địa điểm thì từ chối. */
  private assertCanActAt(user: AuthUser, location: LocationEnd | null): void {
    if (!this.canActAt(user, location)) {
      throw new ForbiddenException({
        code: ErrorCode.STOCK_MOVEMENT_LOCATION_DENIED,
        message: 'You can only work on stock movements at your own location',
      });
    }
  }

  /** Nguồn trừ hàng: nhân viên bỏ trống thì lấy nơi được gán. */
  private resolveSourceId(
    user: AuthUser,
    dto: CreateStockMovementDto,
  ): string | null {
    if (dto.movementType === MovementType.IMPORT) return null;
    if (dto.fromLocationId) return dto.fromLocationId;

    const own = this.postingOf(user);
    if (!own?.locationId) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_MOVEMENT_SOURCE_REQUIRED,
        message: 'This movement must have a source location (fromLocationId)',
      });
    }
    return own.locationId;
  }

  /** Nơi xuất của phiếu, null với phiếu nhập. */
  private source(request: MovementRow): LocationEnd | null {
    return request.fromLocation;
  }

  /** Nơi nhận của phiếu, null với phiếu kiểm kê. */
  private destination(request: MovementRow): LocationEnd | null {
    return request.toLocation;
  }

  // ─── Tiện ích ───

  private async findRow(tenantId: string, id: string): Promise<MovementRow> {
    const request = await this.prisma.stockMovementRequest.findFirst({
      where: { id, tenantId },
      include: DETAIL_INCLUDE,
    });
    if (!request)
      throw new NotFoundException({
        code: ErrorCode.STOCK_MOVEMENT_NOT_FOUND,
        message: 'Stock movement not found',
      });
    return request;
  }

  /** Đổi trạng thái đơn thuần (mở, chốt) bằng lệnh chiếm có điều kiện, trong transaction. */
  private setStatus(
    tenantId: string,
    id: string,
    from: readonly string[],
    status: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.claim(tx, tenantId, id, from, { status });
      return this.reload(tx, id);
    });
  }

  /** Chiếm phiếu theo trạng thái hiện tại, đầu mọi transaction đổi phiếu. */
  private async claim(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    from: readonly string[],
    data: Prisma.StockMovementRequestUncheckedUpdateManyInput,
  ): Promise<void> {
    const claimed = await tx.stockMovementRequest.updateMany({
      where: { id, tenantId, status: { in: [...from] } },
      data,
    });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: ErrorCode.STOCK_MOVEMENT_CONFLICT,
        message:
          'The stock movement has just been changed by someone else, please reload',
      });
    }
  }

  private reload(tx: Prisma.TransactionClient, id: string) {
    return tx.stockMovementRequest.findUniqueOrThrow({
      where: { id },
      include: DETAIL_INCLUDE,
    });
  }

  private totalOf(lines: { quantity: number; importPrice?: number }[]): number {
    return lines.reduce(
      (sum, line) => sum + line.quantity * (line.importPrice ?? 0),
      0,
    );
  }

  /** Ai cần biết khi phiếu mới được lập: nơi phải làm bước tiếp theo. */
  private createdAudience(movementType: string): {
    fromActions?: readonly string[];
    toActions?: readonly string[];
  } {
    // Phiếu nhập do nơi nhận chờ hàng.
    if (movementType === MovementType.IMPORT) {
      return { toActions: ['receive'] };
    }
    // Kiểm kê chờ người duyệt tại nơi kiểm.
    if (movementType === MovementType.ADJUST) {
      return { fromActions: ['approve'] };
    }
    // Phiếu chuyển do nơi gửi soạn hàng.
    return { fromActions: ['update', 'approve'] };
  }

  /**
   * Báo người liên quan sau khi xong, bỏ người thao tác.
   * `fromActions` / `toActions`: báo đầu gửi / đầu nhận, gồm nhân viên có một trong các quyền `stock_movement` đó.
   */
  private async notifyMovement(
    request: MovementRow,
    actorId: string,
    options: {
      type: string;
      title: string;
      description: string;
      link?: string;
      notifyCreator?: boolean;
      fromActions?: readonly string[];
      toActions?: readonly string[];
    },
  ): Promise<void> {
    const { notifyCreator, fromActions, toActions, ...content } = options;
    const tenantId = request.tenantId;

    const recipients: string[] = [];
    if (notifyCreator) recipients.push(request.createdById);
    if (fromActions) {
      recipients.push(
        ...(await this.notifications.transactionRecipients({
          tenantId,
          resource: 'stock_movement',
          actions: fromActions,
          locationIds: [request.fromLocationId],
        })),
      );
    }
    if (toActions) {
      recipients.push(
        ...(await this.notifications.transactionRecipients({
          tenantId,
          resource: 'stock_movement',
          actions: toActions,
          locationIds: [request.toLocationId],
        })),
      );
    }

    await this.notifications.notify({
      tenantId,
      recipientIds: recipients.filter((id) => id !== actorId),
      referenceId: request.id,
      ...content,
    });
  }

  /**
   * Phiếu nhập (NCC / xưởng) không có bản ghi chiếc theo dòng như phiếu chuyển: chiếc sinh ra lúc nhận và chỉ
   * gắn với dòng qua lô (`inventory_lots.import_item_id`). Nạp chúng vào `units` của dòng để xem lại serial.
   * Một query cho cả trang; chiếc đã chuyển sang lô con vẫn giữ `import_item_id` của lô gốc.
   */
  private async withReceivedUnits<
    T extends {
      movementType: string;
      details: { id: string; trackingMode?: string; units: any[] }[];
    },
  >(responses: T[]): Promise<T[]> {
    const lineIds = responses
      .filter((r) => r.movementType === 'IMPORT')
      .flatMap((r) => r.details)
      .filter((d) => d.trackingMode === 'SERIAL' && d.units.length === 0)
      .map((d) => d.id);
    if (lineIds.length === 0) return responses;
    const rows = await this.prisma.stockUnit.findMany({
      where: { lot: { importItemId: { in: lineIds } } },
      select: {
        id: true,
        serialCode: true,
        serialSource: true,
        receivedAt: true,
        lot: { select: { importItemId: true } },
      },
      orderBy: { unitNo: 'asc' },
    });
    const byLine = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = row.lot.importItemId;
      if (!key) continue;
      byLine.set(key, [...(byLine.get(key) ?? []), row]);
    }
    for (const response of responses) {
      for (const line of response.details) {
        const found = byLine.get(line.id);
        if (!found) continue;
        line.units = found.map((u) => ({
          unitId: u.id,
          serialCode: u.serialCode,
          // `scanned` = có người nhập / quét serial hãng; mã hệ thống sinh thì FE ghi "Tự gán".
          scanned: u.serialSource === 'MANUFACTURER',
          shippedAt: u.receivedAt,
          receivedAt: u.receivedAt,
          lostAt: null,
          cancelledAt: null,
        }));
      }
    }
    return responses;
  }

  /** Đổi phiếu sang dạng response. */
  private toResponse(request: MovementRow) {
    const {
      fromLocationId,
      toLocationId,
      totalPrice,
      details,
      createdBy,
      shippedBy,
      receivedBy,
      approvedBy,
      cancelledBy,
      ...rest
    } = request;

    return {
      ...rest,
      // User lồng `profile`.
      createdBy: createdBy ? withNestedProfile(createdBy) : createdBy,
      shippedBy: shippedBy ? withNestedProfile(shippedBy) : null,
      receivedBy: receivedBy ? withNestedProfile(receivedBy) : null,
      approvedBy: approvedBy ? withNestedProfile(approvedBy) : null,
      cancelledBy: cancelledBy ? withNestedProfile(cancelledBy) : null,
      totalPrice: Number(totalPrice),
      details: details.map(({ units, ...line }) => ({
        ...line,
        trackingMode: line.productItem.trackingMode,
        units: units.map((row) => ({
          unitId: row.unitId,
          serialCode: row.unit.serialCode,
          scanned: row.scanned,
          shippedAt: row.shippedAt,
          receivedAt: row.receivedAt,
          lostAt: row.lostAt,
          cancelledAt: row.cancelledAt,
        })),
        quantity: Number(line.quantity),
        importPrice:
          line.importPrice === null ? null : Number(line.importPrice),
        receivedQuantity:
          line.receivedQuantity === null ? null : Number(line.receivedQuantity),
      })),
    };
  }
}
