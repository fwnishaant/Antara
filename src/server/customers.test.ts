import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/db/store';
import { CheckoutCustomerSchema, upsertCustomer } from '@/server/customers';

beforeEach(() => store.resetDemoData());

describe('CheckoutCustomerSchema', () => {
  const base = { name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' };

  it('accepts a valid Indian mobile number', () => {
    expect(CheckoutCustomerSchema.safeParse(base).success).toBe(true);
  });

  it('rejects malformed phones, emails and names', () => {
    expect(CheckoutCustomerSchema.safeParse({ ...base, phone: '12345' }).success).toBe(false);
    expect(CheckoutCustomerSchema.safeParse({ ...base, phone: '5876543210' }).success).toBe(false);
    expect(CheckoutCustomerSchema.safeParse({ ...base, email: 'not-an-email' }).success).toBe(false);
    expect(CheckoutCustomerSchema.safeParse({ ...base, name: 'A' }).success).toBe(false);
  });

  it('normalises email case and trims the name', () => {
    const parsed = CheckoutCustomerSchema.parse({ ...base, name: '  Asha  ', email: ' Asha@Example.COM ' });
    expect(parsed.name).toBe('Asha');
    expect(parsed.email).toBe('asha@example.com');
  });
});

describe('upsertCustomer', () => {
  it('creates a new shopper with zeroed metrics', () => {
    const before = store.getCustomers().length;
    const c = upsertCustomer({ name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' });
    expect(store.getCustomers().length).toBe(before + 1);
    expect(c).toMatchObject({
      name: 'Asha Verma',
      email: 'asha@example.com',
      phone: '9876543210',
      ordersCount: 0,
      lifetimeValue: 0,
      aiAttributedRevenue: 0,
      segment: 'New Shopper',
      priceSensitivity: 'medium',
      intentScore: 50,
    });
  });

  it('returns the same customer for the same email in any case and updates contact details', () => {
    const before = store.getCustomers().length;
    const first = upsertCustomer({ name: 'Asha Verma', email: 'asha@example.com', phone: '9876543210' });
    const second = upsertCustomer({ name: 'Asha V', email: 'ASHA@example.com', phone: '9123456789' });
    expect(second.id).toBe(first.id);
    expect(store.getCustomers().length).toBe(before + 1);
    expect(store.getCustomerById(first.id)).toMatchObject({ name: 'Asha V', phone: '9123456789' });
  });
});
