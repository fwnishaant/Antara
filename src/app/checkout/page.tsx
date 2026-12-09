'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CreditCard, Lock, AlertTriangle, ShoppingBag } from 'lucide-react';
import { formatINR } from '@/lib/utils';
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
          name: 'ANTARA Store',
          description: 'Order payment',
          prefill: { name: customer.name, email: customer.email, contact: customer.phone },
          theme: { color: '#0f766e' },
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
      <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
        <Navbar />
        <main className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
          <ShoppingBag className="w-12 h-12 text-zinc-300 mx-auto" />
          <h1 className="text-base font-bold text-zinc-900">Your cart is empty</h1>
          <Link href="/shop" className="inline-flex px-5 py-2.5 rounded-xl bg-zinc-900 text-white font-bold text-xs">
            Browse Catalog Products
          </Link>
        </main>
      </div>
    );
  }

  const field = (key: keyof Customer, label: string, type: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`checkout-${key}`} className="text-zinc-400 block mb-1">
        {label}
      </label>
      <input
        id={`checkout-${key}`}
        type={type}
        value={customer[key]}
        onChange={(e) => setCustomer((c) => ({ ...c, [key]: e.target.value }))}
        className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 font-bold text-zinc-900"
        {...extra}
      />
    </div>
  );

  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#111318] font-sans pb-16">
      <Navbar />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-4">
          <div>
            <span className="text-xs font-mono font-bold uppercase tracking-widest text-teal-700">
              Razorpay Secured Checkout {liveMode === false && '· Demo Mode'}
            </span>
            <h1 className="text-2xl font-black text-zinc-900 tracking-tight">Review & Payment Authorization</h1>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
            <Lock className="w-4 h-4 text-emerald-600" />
            <span>Signature-verified payments</span>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
            {error}
          </div>
        )}
        {notice && !recovery && (
          <div className="p-3 rounded-xl bg-zinc-100 border border-zinc-200 text-xs font-medium text-zinc-700">{notice}</div>
        )}

        {/* Payment Failure Recovery Panel */}
        {recovery && (
          <div className="p-6 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase text-amber-800 font-mono flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Payment Failed — Recovery Agent Activated
              </span>
              <span className="text-xs font-bold text-amber-800 font-mono">Intent Score: {recovery.info.intentScore}%</span>
            </div>

            <p className="text-xs text-amber-900 leading-relaxed font-medium">
              The payment did not go through. The ANTARA Revenue Recovery Agent created a Razorpay Payment Link (
              {recovery.info.paymentLinkId}) for this order{liveMode ? ' and sent it to your email and phone' : ''}.
            </p>

            <div className="p-3.5 rounded-xl bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <span className="font-bold text-zinc-900 block">{recovery.info.incentiveOffer}</span>
                <span className="text-zinc-500 font-mono break-all">{recovery.info.paymentUrl}</span>
              </div>

              {liveMode ? (
                <a
                  href={recovery.info.paymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-xs hover:bg-emerald-700 text-center shrink-0"
                >
                  Open Payment Link
                </a>
              ) : (
                <button
                  onClick={handlePayRecoveryLink}
                  disabled={isProcessing}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-xs hover:bg-emerald-700 disabled:opacity-50 shrink-0"
                >
                  Pay via Recovery Link (simulated)
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-start">
          {/* Customer Details & Payment Options */}
          <div className="md:col-span-2 space-y-6">
            <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 shadow-subtle space-y-4">
              <h3 className="text-sm font-bold text-zinc-900">Customer Delivery Information</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-medium">
                {field('name', 'Full Name', 'text', { autoComplete: 'name' })}
                {field('email', 'Email Address', 'email', { autoComplete: 'email' })}
                {field('phone', 'Mobile Number (10 digits)', 'tel', { autoComplete: 'tel-national', inputMode: 'numeric', maxLength: 10 })}
              </div>
              {liveMode === false && (
                <p className="text-[11px] text-zinc-500">Demo mode: details are prefilled; no real payment is taken.</p>
              )}
            </div>

            {/* Payment Method Selector */}
            <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 shadow-subtle space-y-4">
              <h3 className="text-sm font-bold text-zinc-900">Preferred Payment Method</h3>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { id: 'upi', label: 'Razorpay UPI Instant' },
                  { id: 'card', label: 'Credit / Debit Card' },
                  { id: 'netbanking', label: 'NetBanking' },
                ].map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setPaymentMethod(m.id as typeof paymentMethod)}
                    className={`p-3 rounded-xl border text-xs font-bold transition-all text-center ${
                      paymentMethod === m.id
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-zinc-200 text-zinc-600 hover:border-zinc-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500">You can switch method inside the Razorpay window.</p>
            </div>
          </div>

          {/* Right Summary & Payment Execution Buttons */}
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 shadow-subtle space-y-6">
            <h3 className="text-sm font-extrabold text-zinc-900">Order Items</h3>

            <div className="space-y-2 text-xs">
              {!quote && <p className="font-mono text-zinc-500 animate-pulse">Calculating total...</p>}
              {quote?.lines.map((line) => (
                <div key={line.productId} className="flex items-center justify-between text-zinc-700">
                  <span className="truncate pr-2">
                    {productName(line.productId)} (x{line.quantity})
                  </span>
                  <span className="font-bold shrink-0">{formatINR(line.lineTotal)}</span>
                </div>
              ))}

              {quote && quote.discount > 0 && (
                <div className="flex items-center justify-between text-emerald-700 font-bold">
                  <span>AI Bundle Discount</span>
                  <span>−{formatINR(quote.discount)}</span>
                </div>
              )}

              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between text-sm font-black text-zinc-900">
                <span>Total Amount</span>
                <span>{quote ? formatINR(quote.total) : '—'}</span>
              </div>
            </div>

            <div className="space-y-3">
              <button
                onClick={handlePay}
                disabled={isProcessing || !quote}
                className="w-full py-3.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CreditCard className="w-4 h-4" />
                {isProcessing ? 'Processing Payment...' : quote ? `Pay ${formatINR(quote.total)}` : 'Pay'}
              </button>

              {liveMode === false && (
                <button
                  onClick={handleSimulateFailure}
                  disabled={isProcessing || !quote}
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 font-bold text-xs border border-amber-500/30 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  Simulate Payment Failure & Recovery
                </button>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
