'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CreditCard, Lock, AlertTriangle, ShoppingBag } from 'lucide-react';
import { formatINR } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Status } from '@/components/ui/Status';
import { Segmented } from '@/components/ui/Segmented';
import { Navbar } from '@/components/layout/Navbar';
import { useApi } from '@/lib/api/hooks';
import { ApiError, apiGet, apiSend } from '@/lib/api/client';
import { getSessionId } from '@/lib/session';
import { trackEvent } from '@/lib/api/track';
import { loadCart, writeCart, type CartLine } from '@/lib/cart';
import { loadRazorpayCheckout, openRazorpayCheckout, type RazorpaySuccessResponse } from '@/lib/razorpay/checkout-script';
import type { Order, Product } from '@/types';

interface Quote {
  lines: Array<{ productId: string; quantity: number; unitPrice: number; lineTotal: number }>;
  subtotal: number;
  discount: number;
  total: number;
}

interface CheckoutResult {
  orderId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: 'INR';
  keyId: string;
  mode: 'live' | 'demo';
}

interface Recovery {
  paymentLinkId: string;
  paymentUrl: string;
  incentiveOffer: string;
  intentScore: number;
}

interface Customer {
  name: string;
  email: string;
  phone: string;
}

const DEMO_CUSTOMER: Customer = { name: 'Demo Shopper', email: 'shopper@example.com', phone: '9876543210' };
const EMPTY_CUSTOMER: Customer = { name: '', email: '', phone: '' };

function validateCustomer(c: Customer): string | null {
  if (c.name.trim().length < 2) return 'Please enter your full name.';
  if (!/^\S+@\S+\.\S+$/.test(c.email.trim())) return 'Please enter a valid email address.';
  if (!/^[6-9]\d{9}$/.test(c.phone)) return 'Please enter a 10-digit Indian mobile number.';
  return null;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');

export default function CheckoutPage() {
  const router = useRouter();
  const { data: products } = useApi<Product[]>('/api/products', { refreshMs: 30000 });
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [liveMode, setLiveMode] = useState<boolean | null>(null);
  const [customer, setCustomer] = useState<Customer>(EMPTY_CUSTOMER);
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ orderId: string; info: Recovery } | null>(null);
  // One Razorpay order per cart + customer: retries after a dismiss or failure reuse it.
  const lastCheckout = useRef<{ key: string; result: CheckoutResult } | null>(null);

  useEffect(() => {
    const cart = loadCart();
    setLines(cart);
    if (cart.length > 0) trackEvent('CHECKOUT_STARTED', { itemsCount: cart.length });

    fetch('/api/health')
      .then((res) => res.json())
      .then((health) => {
        const live = !!health?.mode?.razorpayLive;
        setLiveMode(live);
        if (!live) setCustomer((c) => (c.name || c.email || c.phone ? c : DEMO_CUSTOMER));
      })
      .catch(() => setLiveMode(false));
  }, []);

  const linesKey = JSON.stringify(lines ?? []);
  useEffect(() => {
    const current: CartLine[] = JSON.parse(linesKey);
    if (current.length === 0) return;
    apiSend<Quote>('/api/cart/quote', 'POST', { lines: current })
      .then(setQuote)
      .catch((err) => setError(errorMessage(err)));
  }, [linesKey]);

  const productName = (id: string) => products?.find((p) => p.id === id)?.name ?? id;

  const finishSuccessfully = (orderId: string) => {
    writeCart([]);
    router.push(`/order-success?orderId=${encodeURIComponent(orderId)}`);
  };

  const getCheckout = async (): Promise<CheckoutResult> => {
    const key = JSON.stringify({ lines, customer });
    if (lastCheckout.current?.key === key) return lastCheckout.current.result;
    const result = await apiSend<CheckoutResult>('/api/payments/create-order', 'POST', { lines, customer, sessionId: getSessionId() });
    lastCheckout.current = { key, result };
    return result;
  };

  const verifyAndFinish = async (payment: RazorpaySuccessResponse) => {
    const verified = await apiSend<{ order: Order }>('/api/payments/verify', 'POST', payment);
    finishSuccessfully(verified.order.id);
  };

  // Live mode: Razorpay's webhook creates the recovery link; poll the order until it appears.
  const waitForRecoveryLink = async (orderId: string) => {
    for (let attempt = 0; attempt < 15; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const order = await apiGet<Order>(`/api/orders/${orderId}`);
        if (order.recovery) {
          setRecovery({ orderId, info: order.recovery });
          return;
        }
        if (order.recoverySkipped) {
          // Holdout shopper: no Recovery Agent link is coming.
          setNotice('Payment failed. Your cart is saved — please try again.');
          setIsProcessing(false);
          return;
        }
      } catch {
        // keep polling
      }
    }
  };

  const handlePay = async () => {
    const invalid = validateCustomer(customer);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setNotice(null);
    setIsProcessing(true);

    try {
      const checkout = await getCheckout();

      if (checkout.mode === 'demo') {
        const payment = await apiSend<RazorpaySuccessResponse>('/api/payments/simulate', 'POST', {
          outcome: 'success',
          razorpayOrderId: checkout.razorpayOrderId,
        });
        await verifyAndFinish(payment);
        return;
      }

      await loadRazorpayCheckout();
      openRazorpayCheckout(
        {
          key: checkout.keyId,
          order_id: checkout.razorpayOrderId,
          amount: checkout.amountPaise,
          currency: checkout.currency,
          name: 'Antara Store',
          description: 'Order payment',
          prefill: { name: customer.name, email: customer.email, contact: customer.phone },
          theme: { color: '#131311' },
          handler: (payment) => {
            verifyAndFinish(payment).catch((err) => {
              setError(errorMessage(err));
              setIsProcessing(false);
            });
          },
          modal: {
            ondismiss: () => {
              setIsProcessing(false);
              setNotice('Payment window closed. Your cart is saved — you can try again.');
            },
          },
        },
        () => {
          setNotice('Payment failed. Our Recovery Agent is preparing a secure payment link for you…');
          void waitForRecoveryLink(checkout.orderId);
        }
      );
    } catch (err) {
      setError(errorMessage(err));
      setIsProcessing(false);
    }
  };

  const handleSimulateFailure = async () => {
    const invalid = validateCustomer(customer);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setIsProcessing(true);
    try {
      const checkout = await getCheckout();
      const failed = await apiSend<{ order: Order; recovery: Recovery | null }>('/api/payments/simulate', 'POST', {
        outcome: 'failure',
        razorpayOrderId: checkout.razorpayOrderId,
      });
      if (!failed.recovery) {
        // Holdout shopper: the experiment's control group gets no Recovery Agent link.
        setNotice('Payment failed. Your cart is saved — please try again.');
        return;
      }
      setRecovery({ orderId: failed.order.id, info: failed.recovery });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePayRecoveryLink = async () => {
    if (!recovery) return;
    setIsProcessing(true);
    try {
      const paid = await apiSend<{ order: Order }>('/api/payments/simulate', 'POST', {
        outcome: 'link_paid',
        paymentLinkId: recovery.info.paymentLinkId,
      });
      finishSuccessfully(paid.order.id);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'ORDER_NOT_FOUND' ? 'This recovery link is no longer valid.' : errorMessage(err));
      setIsProcessing(false);
    }
  };

  if (lines !== null && lines.length === 0) {
    return (
      <div className="min-h-screen bg-paper text-ink pb-16">
        <Navbar />
        <main className="mx-auto max-w-md px-4 py-24 text-center">
          <ShoppingBag className="mx-auto h-8 w-8 text-zinc-300" strokeWidth={1.5} />
          <h1 className="mt-4 text-2xl font-light tracking-[-0.02em]">Your cart is empty</h1>
          <p className="mt-2 text-sm text-zinc-600">Add something from the shop to check out.</p>
          <Button variant="ink" href="/shop" className="mt-6">
            Browse the shop
          </Button>
        </main>
      </div>
    );
  }

  const field = (key: keyof Customer, label: string, type: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`checkout-${key}`} className="mb-2 block text-[13px] text-zinc-600">
        {label}
      </label>
      <input
        id={`checkout-${key}`}
        type={type}
        value={customer[key]}
        onChange={(e) => setCustomer((c) => ({ ...c, [key]: e.target.value }))}
        className="h-11 w-full rounded-xl border border-ink/10 bg-paper px-4 text-sm text-ink transition-colors focus:border-ink/30 focus:outline-none"
        {...extra}
      />
    </div>
  );

  return (
    <div className="min-h-screen bg-paper text-ink pb-16">
      <Navbar />

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <div className="flex flex-col justify-between gap-4 pb-2 sm:flex-row sm:items-end">
          <div>
            <span className="text-[13px] text-zinc-500">Checkout{liveMode === false && ' · demo mode'}</span>
            <h1 className="mt-2 text-[32px] font-light leading-tight tracking-[-0.02em] sm:text-[40px]">Review and pay</h1>
          </div>
          <span className="inline-flex items-center gap-2 text-[13px] text-zinc-600">
            <Lock className="h-4 w-4" strokeWidth={1.5} />
            Payments go through Razorpay and are signature-checked
          </span>
        </div>

        {error && (
          <div role="alert" className="rounded-2xl bg-clay-50 px-5 py-4 text-sm text-clay-800">
            {error}
          </div>
        )}
        {notice && !recovery && <div className="rounded-2xl bg-stone px-5 py-4 text-sm text-zinc-700">{notice}</div>}

        {recovery && (
          <Card tone="stone" className="space-y-4 p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Status tone="warn">The payment did not go through</Status>
              <span className="font-mono text-[12px] text-zinc-500">intent {recovery.info.intentScore}%</span>
            </div>
            <p className="max-w-2xl text-sm leading-relaxed text-zinc-700">
              The recovery agent made a Razorpay payment link ({recovery.info.paymentLinkId}) for this order
              {liveMode ? ' and sent it to your email and phone' : ''}.
            </p>
            <div className="flex flex-col justify-between gap-4 rounded-2xl bg-paper p-5 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <span className="block text-sm text-ink">{recovery.info.incentiveOffer}</span>
                <span className="mt-1 block break-all font-mono text-[12px] text-zinc-500">{recovery.info.paymentUrl}</span>
              </div>
              {liveMode ? (
                <Button variant="ink" href={recovery.info.paymentUrl} className="shrink-0">
                  Open the payment link
                </Button>
              ) : (
                <Button variant="ink" onClick={handlePayRecoveryLink} disabled={isProcessing} className="shrink-0">
                  Pay through the link (simulated)
                </Button>
              )}
            </div>
          </Card>
        )}

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1fr_380px]">
          <div className="space-y-3">
            <Card className="space-y-5 p-6 sm:p-8">
              <h2 className="text-lg font-normal tracking-[-0.01em]">Delivery details</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {field('name', 'Full name', 'text', { autoComplete: 'name' })}
                {field('email', 'Email', 'email', { autoComplete: 'email' })}
                {field('phone', 'Mobile number (10 digits)', 'tel', { autoComplete: 'tel-national', inputMode: 'numeric', maxLength: 10 })}
              </div>
              {liveMode === false && (
                <p className="text-[13px] text-zinc-500">Demo mode: the details are filled in for you and no real payment is taken.</p>
              )}
            </Card>

            <Card className="space-y-5 p-6 sm:p-8">
              <h2 className="text-lg font-normal tracking-[-0.01em]">Payment method</h2>
              <Segmented
                value={paymentMethod}
                onChange={(v) => setPaymentMethod(v)}
                options={[
                  { value: 'upi', label: 'UPI' },
                  { value: 'card', label: 'Card' },
                  { value: 'netbanking', label: 'Net banking' },
                ]}
              />
              <p className="text-[13px] text-zinc-500">You can switch method inside the Razorpay window.</p>
            </Card>
          </div>

          <Card tone="stone" className="space-y-6 p-6 sm:p-8 lg:sticky lg:top-[128px]">
            <h2 className="text-lg font-normal tracking-[-0.01em]">Your order</h2>
            <div className="space-y-3 text-sm">
              {!quote && <p className="text-[13px] text-zinc-500">Working out the total…</p>}
              {quote?.lines.map((line) => (
                <div key={line.productId} className="flex items-start justify-between gap-4">
                  <span className="text-zinc-700">
                    {productName(line.productId)}
                    {line.quantity > 1 && <span className="text-zinc-500"> ×{line.quantity}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{formatINR(line.lineTotal)}</span>
                </div>
              ))}
              {quote && quote.discount > 0 && (
                <div className="flex items-center justify-between text-forest-700">
                  <span>Bundle discount</span>
                  <span className="tabular-nums">−{formatINR(quote.discount)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between border-t border-ink/10 pt-4">
                <span>Total</span>
                <span className="text-2xl font-light tabular-nums">{quote ? formatINR(quote.total) : '—'}</span>
              </div>
            </div>

            <div className="space-y-2">
              <Button variant="ink" size="lg" onClick={handlePay} disabled={isProcessing || !quote} className="w-full">
                <CreditCard className="h-4 w-4" strokeWidth={1.5} />
                {isProcessing ? 'Processing payment…' : quote ? `Pay ${formatINR(quote.total)}` : 'Pay'}
              </Button>
              {liveMode === false && (
                <Button variant="line" onClick={handleSimulateFailure} disabled={isProcessing || !quote} className="w-full">
                  <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />
                  Fail this payment, then recover it
                </Button>
              )}
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
