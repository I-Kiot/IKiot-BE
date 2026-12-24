import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../../common/email/email.service';
import {
  InvoiceStatus,
  InvoiceType,
} from '../../common/constants/invoice-status';
import { invoiceViewUrl } from './invoice-link';

/** Chờ giữa các lần kiểm tra xem transaction phát hành đã commit chưa. */
const RETRY_DELAYS_MS = [1_500, 4_000, 10_000, 30_000];
/** Số hoá đơn đã gửi được nhớ trong tiến trình để một hoá đơn không bị gửi hai lần. */
const REMEMBERED = 5_000;

/**
 * Gửi hoá đơn điện tử cho khách ngay sau khi hoá đơn được phát hành.
 *
 * `InvoiceService.issueForOrder` chạy bên trong transaction của route đơn hàng, nên không gửi ngay được:
 * link sẽ trỏ vào hoá đơn chưa commit, hoặc vào hoá đơn bị cuốn lại. `schedule` chỉ hẹn giờ, mỗi lần tới giờ
 * đọc lại hoá đơn bằng kết nối riêng và chỉ gửi khi nó đã `ISSUED`. Lần chưa thấy thì hẹn tiếp, hết lượt thì bỏ.
 *
 * Không có cột "đã gửi" (không đổi database) nên hẹn giờ nằm trong bộ nhớ: tiến trình khởi động lại giữa
 * chừng thì email của hoá đơn đó không được gửi, và nhân viên vẫn gửi link bằng tay được từ màn Hoá đơn.
 */
@Injectable()
export class InvoiceMailService {
  private readonly logger = new Logger(InvoiceMailService.name);
  private readonly handled = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  schedule(invoiceId: string): void {
    if (process.env.NODE_ENV === 'test') return;
    this.attempt(invoiceId, 0);
  }

  private attempt(invoiceId: string, tries: number): void {
    const delay = RETRY_DELAYS_MS[tries];
    if (delay === undefined) return;
    const timer = setTimeout(() => {
      void this.run(invoiceId).then((settled) => {
        if (!settled) this.attempt(invoiceId, tries + 1);
      });
    }, delay);
    timer.unref();
  }

  /** `true` khi không cần thử lại (đã gửi, không có gì để gửi, hoặc lỗi không đáng thử lại). */
  private async run(invoiceId: string): Promise<boolean> {
    if (this.handled.has(invoiceId)) return true;
    try {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: {
          type: true,
          status: true,
          invoiceNumber: true,
          issuedAt: true,
          total: true,
          tenant: { select: { name: true } },
          order: {
            select: { customer: { select: { name: true, email: true } } },
          },
        },
      });
      // Chưa thấy ISSUED: transaction có thể chưa commit, thử lại sau.
      if (invoice?.status !== InvoiceStatus.ISSUED) return false;
      this.remember(invoiceId);
      const customer = invoice.order.customer;
      const viewUrl = invoiceViewUrl(invoiceId);
      if (
        invoice.type !== InvoiceType.SALE ||
        !customer.email ||
        !invoice.invoiceNumber ||
        !invoice.issuedAt ||
        !viewUrl
      ) {
        return true;
      }
      await this.email.sendInvoiceEmail(customer.email, {
        shopName: invoice.tenant.name,
        customerName: customer.name,
        invoiceNumber: invoice.invoiceNumber,
        total: Number(invoice.total),
        issuedAt: invoice.issuedAt,
        viewUrl,
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Invoice email for ${invoiceId} failed`,
        error instanceof Error ? error.stack : error,
      );
      return true;
    }
  }

  private remember(invoiceId: string): void {
    if (this.handled.size >= REMEMBERED) {
      for (const oldest of this.handled) {
        this.handled.delete(oldest);
        break;
      }
    }
    this.handled.add(invoiceId);
  }
}
