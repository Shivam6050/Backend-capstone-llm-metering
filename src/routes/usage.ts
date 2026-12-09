import { requireTenant } from '../middleware/tenantAuth';
import { Router, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middleware/security';
import { getTenantMonthlyUsage, getMultiProviderUsage } from '../services/quotaService';

const usageRouter = Router();

async function handleGetUsage(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const tenantId = req.tenantId;

  if (!tenantId) {
    return res.status(400).json({
      success: false,
      error: 'MISSING_TENANT_ID',
      message: 'tenantId is required either as a query parameter (e.g. ?tenantId=tenant_free) or X-Tenant-ID header.',
    });
  }

  try {
    const summary = await getTenantMonthlyUsage(tenantId);
    return res.status(200).json({
      success: true,
      tenantId: summary.tenantId,
      plan: summary.plan,
      status: summary.status,
      periodStart: summary.periodStart,
      periodEnd: summary.periodEnd,
      used: summary.used,
      limits: summary.limits,
      cost: summary.cost,
    });
  } catch (error) {
    return next(error);
  }
}

async function handleGetMultiProviderUsage(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const tenantId = req.tenantId;

  if (!tenantId) {
    return res.status(400).json({
      success: false,
      error: 'MISSING_TENANT_ID',
      message: 'tenantId is required.',
    });
  }

  try {
    const multiSummary = await getMultiProviderUsage(tenantId);
    return res.status(200).json({
      success: true,
      ...multiSummary,
    });
  } catch (error) {
    return next(error);
  }
}

// Support both /api/v1/usage and /usage
usageRouter.get('/api/v1/usage', requireTenant, handleGetUsage);
usageRouter.get('/usage', requireTenant, handleGetUsage);

// Support multi-provider usage endpoint
usageRouter.get('/api/v1/providers/usage', requireTenant, handleGetMultiProviderUsage);
usageRouter.get('/providers/usage', requireTenant, handleGetMultiProviderUsage);

export { usageRouter };
