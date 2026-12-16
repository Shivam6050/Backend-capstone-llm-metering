import { billingTransaction } from '../mongo';
import Stripe from 'stripe';
import { ENV } from '../config/env';
import { prisma } from '../db';

export const stripe = new Stripe(ENV.STRIPE_SECRET_KEY, { apiVersion: '2023-10-16', timeout: 5000 });

function checkoutReturnUrl(value: string | undefined, path: string) {
  const base = new URL(process.env.APP_BASE_URL || 'http://localhost:3000');
  const target = new URL(value || path, base);
  if (target.origin !== base.origin) throw new Error('Checkout return URL must use the application origin');
  return target.href;
}

export async function createCheckoutSession(tenantId: string, successUrl?: string, cancelUrl?: string) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  if (process.env.STRIPE_DEMO_MODE === 'true' && ENV.NODE_ENV !== 'production') {
    return { sessionId: 'demo_checkout', url: checkoutReturnUrl(successUrl, '/?checkout=demo'), demo: true };
  }
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRO_PRICE_ID || !process.env.STRIPE_WEBHOOK_SECRET) {
    throw new Error('Stripe checkout is unavailable until Stripe is configured');
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    client_reference_id: tenantId,
    ...(tenant.stripeCustomerId ? { customer: tenant.stripeCustomerId } : { customer_email: tenant.email }),
    subscription_data: { metadata: { tenantId } },
    line_items: [{ price: ENV.STRIPE_PRO_PRICE_ID, quantity: 1 }],
    success_url: checkoutReturnUrl(successUrl, '/?checkout=success'),
    cancel_url: checkoutReturnUrl(cancelUrl, '/?checkout=cancelled'),
  });
  if (!session.url) throw new Error('Stripe did not return a checkout URL');
  return { sessionId: session.id, url: session.url, demo: false };
}

export async function handleStripeWebhook(payload: Buffer, signature: string): Promise<{ status: number; message: string }> {
  if (!process.env.STRIPE_WEBHOOK_SECRET && ENV.NODE_ENV !== 'test') {
    return { status: 503, message: 'Stripe webhook is unavailable until configured' };
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, ENV.STRIPE_WEBHOOK_SECRET);
  } catch {
    return { status: 400, message: 'Webhook signature verification failed' };
  }
  const eventType = event.type;
  let subscriptionId: string | undefined;
  let tenantHint: string | undefined;
  if (eventType === 'checkout.session.completed') {
    const session = event.data.object;
    subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    tenantHint = session.client_reference_id || undefined;
  } else if (eventType === 'customer.subscription.created' || eventType === 'customer.subscription.updated' || eventType === 'customer.subscription.deleted') {
    subscriptionId = event.data.object.id;
    tenantHint = event.data.object.metadata?.tenantId;
  }
  if (!subscriptionId) return { status: 200, message: 'Event ignored' };
  const subId = subscriptionId;

  return billingTransaction(async (tx) => {
    // A duplicate delivery waits for the first transaction. Rollback makes the event retriable.
    if (await tx.processedWebhookEvent.findUnique({where:{id:event.id}}))
      return {status:200,message:'Event already processed'};
    await tx.processedWebhookEvent.create({data:{id:event.id,eventType}});

    const existing = await tx.subscription.findUnique({ where: { stripeSubscriptionId: subId } });
    const tenantId = existing?.tenantId || tenantHint;
    if (!tenantId) return { status: 200, message: 'Subscription has no tenant mapping' };
    await tx.tenant.update({where:{id:tenantId},data:{meterRevision:{increment:1}}});

    // Read Stripe's current state after locking so late deliveries cannot restore old status.
    const subscription = await stripe.subscriptions.retrieve(subId);
    if (subscription.metadata?.tenantId && subscription.metadata.tenantId !== tenantId) {
      throw new Error('Stripe subscription tenant mismatch');
    }
    const price = subscription.items.data.find((item) => item.price.id === ENV.STRIPE_PRO_PRICE_ID)?.price;
    if (!price) return { status: 200, message: 'Subscription price is outside the configured plan' };
    const data = {
      stripePriceId: price.id,
      status: subscription.status,
      currentPeriodStart: new Date(subscription.current_period_start * 1000),
      currentPeriodEnd: new Date(subscription.current_period_end * 1000),
    };
    await tx.subscription.upsert({
      where: { stripeSubscriptionId: subId },
      create: { ...data, tenantId, stripeSubscriptionId: subId },
      update: data,
    });
    const active = await tx.subscription.count({ where: { tenantId, status: { in: ['active', 'trialing'] } } });
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        planId: active ? 'Pro' : 'Free',
        status: active ? 'active' : subscription.status,
        stripeCustomerId: typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
      },
    });
    return { status: 200, message: 'Event processed successfully' };
  }).catch(async error => {
    if ((error as {code?:string}).code==='P2002' && await prisma.processedWebhookEvent.findUnique({where:{id:event.id}}))
      return {status:200,message:'Event already processed'};
    throw error;
  });
}
