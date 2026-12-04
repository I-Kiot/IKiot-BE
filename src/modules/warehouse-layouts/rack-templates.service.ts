import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  CreateRackTemplateDto,
  UpdateRackTemplateDto,
} from './dto/rack-template.dto';
import { RackSpec, validateRackSpec } from './rack-generator';

const DELETED = 'DELETED';

/** Mẫu kệ dùng lại được của shop. */
@Injectable()
export class RackTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Danh sách mẫu còn dùng, theo tên. */
  findAll(tenantId: string) {
    return this.prisma.rackTemplate.findMany({
      where: { tenantId, status: { not: DELETED } },
      orderBy: { name: 'asc' },
    });
  }

  async create(tenantId: string, dto: CreateRackTemplateDto) {
    const spec: RackSpec = {
      rackType: dto.rackType,
      bays: dto.bays,
      levels: dto.levels,
      slotsPerBay: dto.slotsPerBay ?? 1,
      bayWidth: dto.bayWidth,
      depth: dto.depth,
      levelHeights: dto.levelHeights,
      sides: dto.sides ?? 1,
      binCapacity: dto.binCapacity ?? null,
    };
    validateRackSpec(spec);
    return this.guardDuplicate(() =>
      this.prisma.rackTemplate.create({
        data: {
          tenantId,
          name: dto.name,
          ...spec,
          binCapacity: spec.binCapacity ?? null,
          color: dto.color ?? null,
        },
      }),
    );
  }

  async update(tenantId: string, id: string, dto: UpdateRackTemplateDto) {
    const current = await this.getOrThrow(tenantId, id);
    const spec: RackSpec = {
      rackType: (dto.rackType ?? current.rackType) as RackSpec['rackType'],
      bays: dto.bays ?? current.bays,
      levels: dto.levels ?? current.levels,
      slotsPerBay: dto.slotsPerBay ?? current.slotsPerBay,
      bayWidth: dto.bayWidth ?? current.bayWidth,
      depth: dto.depth ?? current.depth,
      levelHeights: dto.levelHeights ?? current.levelHeights,
      sides: dto.sides ?? current.sides,
      binCapacity:
        dto.binCapacity !== undefined ? dto.binCapacity : current.binCapacity,
    };
    validateRackSpec(spec);
    return this.guardDuplicate(() =>
      this.prisma.rackTemplate.update({
        where: { id },
        data: {
          name: dto.name ?? current.name,
          ...spec,
          color: dto.color !== undefined ? dto.color : current.color,
        },
      }),
    );
  }

  /** Xoá mềm: đổi trạng thái và nhả tên để shop tạo lại mẫu cùng tên; kệ đã đặt giữ rackSpec riêng. */
  async remove(tenantId: string, id: string) {
    const current = await this.getOrThrow(tenantId, id);
    return this.prisma.rackTemplate.update({
      where: { id },
      data: { status: DELETED, name: `${current.name}#${id.slice(0, 8)}` },
    });
  }

  private async getOrThrow(tenantId: string, id: string) {
    const found = await this.prisma.rackTemplate.findFirst({
      where: { id, tenantId, status: { not: DELETED } },
    });
    if (!found) {
      throw new NotFoundException({
        code: ErrorCode.RACK_TEMPLATE_NOT_FOUND,
        message: 'Rack template not found',
      });
    }
    return found;
  }

  /** Tên mẫu trùng trong shop (unique tenantId + name) thì trả 409. */
  private async guardDuplicate<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'P2002') {
        throw new ConflictException({
          code: ErrorCode.RACK_TEMPLATE_NAME_TAKEN,
          message: 'A rack template with this name already exists',
        });
      }
      throw error;
    }
  }
}
