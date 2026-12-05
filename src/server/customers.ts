import 'server-only';
import { z } from 'zod';
import { repo } from '@/server/repo';
import type { Customer } from '@/types';

export const CheckoutCustomerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  // 10-digit Indian mobile number (Razorpay payment links send SMS to it).
  phone: z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number'),
});

export type CheckoutCustomer = z.infer<typeof CheckoutCustomerSchema>;

/** Finds the shopper by email (case-insensitive) or creates them; contact details are refreshed. */
export async function upsertCustomer(input: CheckoutCustomer): Promise<Customer> {
  const now = new Date().toISOString();
  const existing = await repo.findCustomerByEmail(input.email);

  if (existing) {
    await repo.updateCustomer(existing.id, { name: input.name, phone: input.phone, lastActive: now });
    return await repo.getCustomerById(existing.id) as Customer;
  }

  return await repo.addCustomer({
    name: input.name,
    email: input.email,
    phone: input.phone,
    intentScore: 50,
    lifetimeValue: 0,
    ordersCount: 0,
    averageOrderValue: 0,
    priceSensitivity: 'medium',
    viewedProductIds: [],
    cartItemIds: [],
    lastActive: now,
    segment: 'New Shopper',
    aiAttributedRevenue: 0,
  });
}
