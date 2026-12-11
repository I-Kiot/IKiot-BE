/** Điều khoản thanh toán của đơn (`orders.payment_terms`). */
export const PaymentTerms = {
  NORMAL: 'NORMAL',
  /** Bán nợ: khách nhận hàng rồi trả sau. */
  CREDIT: 'CREDIT',
} as const;

export type PaymentTerms = (typeof PaymentTerms)[keyof typeof PaymentTerms];

/** Loại bút toán công nợ khách; CHARGE / OPENING dương, PAYMENT / RETURN âm, ADJUST khác 0. */
export const CustomerDebtEntryType = {
  /** Nợ phát sinh lúc giao đơn công nợ. */
  CHARGE: 'CHARGE',
  /** Khách trả nợ. */
  PAYMENT: 'PAYMENT',
  /** Trả hàng làm nợ giảm. */
  RETURN: 'RETURN',
  /** Dư nợ đầu kỳ (chừa, chưa dùng). */
  OPENING: 'OPENING',
  /** Điều chỉnh tay (chừa, chưa dùng). */
  ADJUST: 'ADJUST',
} as const;

export type CustomerDebtEntryType =
  (typeof CustomerDebtEntryType)[keyof typeof CustomerDebtEntryType];
