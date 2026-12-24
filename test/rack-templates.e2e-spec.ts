import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { RackTemplatesService } from './../src/modules/warehouse-layouts/rack-templates.service';
import { ErrorCode } from './../src/common/errors/error-codes';

/** Kiểm CRUD mẫu kệ trên Postgres thật. */
describe('Rack templates – RackTemplatesService', () => {
  let prisma: PrismaService;
  let service: RackTemplatesService;
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();

  const dto = {
    name: 'Kệ pallet 2x3',
    rackType: 'SELECTIVE_PALLET' as const,
    bays: 2,
    levels: 3,
    slotsPerBay: 2,
    bayWidth: 2.7,
    depth: 1.1,
    levelHeights: [1.5, 1.2, 1],
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [RackTemplatesService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(RackTemplatesService);
    await prisma.tenant.createMany({
      data: [
        { id: tenantId, name: 'rack-tpl-e2e' },
        { id: otherTenantId, name: 'rack-tpl-e2e-other' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.rackTemplate.deleteMany({
      where: { tenantId: { in: [tenantId, otherTenantId] } },
    });
    await prisma.tenant.deleteMany({
      where: { id: { in: [tenantId, otherTenantId] } },
    });
    await prisma.$disconnect();
  });

  it('creates, lists, updates and soft-deletes a template', async () => {
    const created = await service.create(tenantId, dto);
    expect(created).toMatchObject({ sides: 1, status: 'ACTIVE', bays: 2 });
    expect(await service.findAll(tenantId)).toHaveLength(1);

    const updated = await service.update(tenantId, created.id, {
      sides: 2,
      binCapacity: 6,
    });
    expect(updated).toMatchObject({ sides: 2, binCapacity: 6, levels: 3 });

    await service.remove(tenantId, created.id);
    expect(await service.findAll(tenantId)).toHaveLength(0);
    await expect(
      service.update(tenantId, created.id, { color: '#112233' }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.RACK_TEMPLATE_NOT_FOUND },
    });
  });

  it('refuses a duplicate name in one shop but allows it in another', async () => {
    await service.create(tenantId, dto);
    await expect(service.create(tenantId, dto)).rejects.toMatchObject({
      status: 409,
      response: { code: ErrorCode.RACK_TEMPLATE_NAME_TAKEN },
    });
    await expect(service.create(otherTenantId, dto)).resolves.toBeDefined();
  });

  it('frees the name after a delete', async () => {
    const again = await service.create(tenantId, { ...dto, name: 'Tạm' });
    await service.remove(tenantId, again.id);
    await expect(
      service.create(tenantId, { ...dto, name: 'Tạm' }),
    ).resolves.toBeDefined();
  });

  it('rejects specs the generator would refuse, including after a merge', async () => {
    const invalid = { response: { code: ErrorCode.RACK_TEMPLATE_INVALID } };
    await expect(
      service.create(tenantId, { ...dto, name: 'Sai', levelHeights: [1] }),
    ).rejects.toMatchObject(invalid);
    const ok = await service.create(tenantId, { ...dto, name: 'Đúng' });
    await expect(
      service.update(tenantId, ok.id, { levels: 5 }),
    ).rejects.toMatchObject(invalid);
  });

  it('does not touch another shop template', async () => {
    const t = await service.create(otherTenantId, {
      ...dto,
      name: 'Của shop khác',
    });
    await expect(service.remove(tenantId, t.id)).rejects.toMatchObject({
      response: { code: ErrorCode.RACK_TEMPLATE_NOT_FOUND },
    });
  });
});
