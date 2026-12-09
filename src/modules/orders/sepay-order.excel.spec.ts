import { SepayOrderService } from './sepay-order.service';
import { buildSepayQrUrl } from './tenant-banking';

// Sheet Excel "Orders" - SepayOrderService (UTC042-UTC053).
describe('Excel sheet Orders - SepayOrderService', () => {
  let prisma: { tenant: { findFirst: jest.Mock } };
  let service: SepayOrderService;

  beforeEach(() => {
    prisma = { tenant: { findFirst: jest.fn() } };
    service = new SepayOrderService(prisma as never, {} as never);
  });

  describe('generateOrderReference', () => {
    it('UTC042: starts with ORD, followed by hex, and differs between calls', () => {
      const a = service.generateOrderReference();
      const b = service.generateOrderReference();
      expect(a).toMatch(/^ORD[0-9A-F]{10}$/);
      expect(a).not.toBe(b);
    });
  });

  describe('buildSepayQrUrl', () => {
    const banking = {
      bankingBankName: 'MB',
      bankingAccountNumber: '0123456789',
      bankingAccountName: 'NGUYEN VAN A',
    };
    it('UTC043: builds the VietQR link from the shop bank account', () => {
      expect(buildSepayQrUrl(banking, 150000, 'ORD1A2B3C4D5E')).toBe(
        'https://img.vietqr.io/image/MB-0123456789-compact2.png?amount=150000&addInfo=ORD1A2B3C4D5E&accountName=NGUYEN%20VAN%20A',
      );
    });
    it('UTC044: the account name is URL-encoded', () => {
      const url = buildSepayQrUrl(
        { ...banking, bankingAccountName: 'Nguyễn Văn A' },
        1000,
        'ORD1',
      );
      expect(url).toContain(
        `accountName=${encodeURIComponent('Nguyễn Văn A')}`,
      );
    });
    it('UTC045: null banking fields give empty segments without throwing', () => {
      const url = buildSepayQrUrl(
        {
          bankingBankName: null,
          bankingAccountNumber: null,
          bankingAccountName: null,
        },
        1000,
        'ORD1',
      );
      expect(url).toBe(
        'https://img.vietqr.io/image/--compact2.png?amount=1000&addInfo=ORD1&accountName=',
      );
    });
  });

  describe('extractOrderReference', () => {
    it('UTC046: finds the reference inside free text', () => {
      expect(
        service.extractOrderReference('Thanh toan ORD1A2B3C4D5E cam on'),
      ).toBe('ORD1A2B3C4D5E');
    });
    it('UTC047: is case-insensitive and accepts the 6-hex legacy format', () => {
      expect(service.extractOrderReference('thanh toan ord1a2b3c')).toBe(
        'ORD1A2B3C',
      );
    });
    it('UTC048: four hex characters are too short', () => {
      expect(service.extractOrderReference('ORD1A2B')).toBeNull();
    });
    it('UTC049: at most ten hex characters are taken', () => {
      expect(service.extractOrderReference('ORD1A2B3C4D5E6F7')).toBe(
        'ORD1A2B3C4D5E',
      );
    });
    it.each([['chuyen khoan'], [''], [undefined]])(
      'UTC050: no reference in %p gives null',
      (content) => {
        expect(service.extractOrderReference(content)).toBeNull();
      },
    );
  });

  describe('findTenantByWebhookKey', () => {
    it('UTC051: a known key resolves to the tenant id', async () => {
      prisma.tenant.findFirst.mockResolvedValue({ id: 'T1' });
      await expect(service.findTenantByWebhookKey('key-1')).resolves.toEqual({
        id: 'T1',
      });
      expect(prisma.tenant.findFirst).toHaveBeenCalledWith({
        where: { bankingSepayWebhookApiKey: 'key-1' },
        select: { id: true },
      });
    });
    it('UTC052: an unknown key resolves to null', async () => {
      prisma.tenant.findFirst.mockResolvedValue(null);
      await expect(
        service.findTenantByWebhookKey('unknown'),
      ).resolves.toBeNull();
    });
    it('UTC053: an empty key resolves to null without a query', async () => {
      await expect(service.findTenantByWebhookKey('')).resolves.toBeNull();
      expect(prisma.tenant.findFirst).not.toHaveBeenCalled();
    });
  });
});

// UTC054-UTC060 (completeSepayOrder) đã bỏ: tiền SePay giờ đi qua processSepayTransfer
// (sepay-settlement.ts) trên bảng payments, test cũ mock order.updateMany + cashFlow.create không
// còn đúng. Các tình huống này nằm ở test/sepay-qr-expiry.e2e-spec.ts ("webhook đơn quầy").
