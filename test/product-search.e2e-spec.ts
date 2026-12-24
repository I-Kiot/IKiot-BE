import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { ProductService } from './../src/modules/products/products.service';

// Ô tìm hàng (GET /products/search) với Postgres thật.
describe('product search (GET /products/search)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let products: ProductService;

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const productName = 'Tủ tài liệu ba cánh TL-312';
  const variantName = 'Tủ tài liệu ba cánh TL-312 màu óc chó';
  let productId: string;

  /** Tạo một sản phẩm có đúng một phiên bản, trả về id sản phẩm. */
  async function seedProduct(ownerTenantId: string) {
    const product = await prisma.product.create({
      data: { tenantId: ownerTenantId, name: productName },
    });
    await prisma.productItem.create({
      data: {
        tenantId: ownerTenantId,
        productId: product.id,
        productName: variantName,
        productCode: 'PS-000001',
        sku: 'TTL-TL312-OC',
        retailPrice: 3200000,
        costPrice: 2000000,
      },
    });
    return product.id;
  }

  /** Tìm theo từ khoá, trả về id các sản phẩm khớp. */
  async function searchIds(q: string) {
    const result = await products.search(tenantId, { q, page: 1, limit: 20 });
    return result.data.map((product) => product.id);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    products = app.get(ProductService);

    await prisma.tenant.createMany({
      data: [
        { id: tenantId, name: 'product-search-e2e' },
        { id: otherTenantId, name: 'product-search-e2e-other' },
      ],
    });
    productId = await seedProduct(tenantId);
    await seedProduct(otherTenantId);
  });

  // Dọn xong mới đóng app, không thì jest treo.
  afterAll(async () => {
    try {
      if (prisma) {
        const where = { tenantId: { in: [tenantId, otherTenantId] } };
        await prisma.productItem.deleteMany({ where });
        await prisma.product.deleteMany({ where });
        await prisma.tenant.deleteMany({
          where: { id: { in: [tenantId, otherTenantId] } },
        });
      }
    } finally {
      await app?.close();
    }
  });

  it('finds a product by the full variant name', async () => {
    expect(await searchIds(variantName)).toEqual([productId]);
  });

  it('finds a product by a part of the variant name, ignoring case', async () => {
    expect(await searchIds('MÀU ÓC CHÓ')).toEqual([productId]);
  });

  it('still finds a product by its own name and by the start of its SKU', async () => {
    expect(await searchIds(productName)).toEqual([productId]);
    expect(await searchIds('TTL-TL312')).toEqual([productId]);
  });

  it('returns nothing for a keyword that matches nowhere', async () => {
    expect(await searchIds('màu gỗ sồi')).toEqual([]);
  });
});
