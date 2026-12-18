import { invoiceViewToken, readInvoiceViewToken } from './invoice-link';

const ID = '3f2b8a0e-1c4d-4e5f-9a6b-7c8d9e0f1a2b';

describe('invoice view link', () => {
  it('reads back the invoice id it was made for', () => {
    expect(readInvoiceViewToken(invoiceViewToken(ID, 'k'), 'k')).toBe(ID);
  });

  it('rejects a token signed with another key', () => {
    expect(readInvoiceViewToken(invoiceViewToken(ID, 'k1'), 'k2')).toBeNull();
  });

  it('rejects a token whose id was swapped for another invoice', () => {
    const other = '4a3c9b1f-2d5e-4f60-8b7c-8d9e0f1a2b3c';
    const forged = `${other}.${invoiceViewToken(ID, 'k').split('.')[1]}`;
    expect(readInvoiceViewToken(forged, 'k')).toBeNull();
  });

  it('rejects malformed tokens', () => {
    for (const token of [
      '',
      'abc',
      `${ID}`,
      `${ID}.`,
      `not-a-uuid.xxxxxxxxxxxxxxxxxxxxxx`,
    ]) {
      expect(readInvoiceViewToken(token, 'k')).toBeNull();
    }
  });
});
