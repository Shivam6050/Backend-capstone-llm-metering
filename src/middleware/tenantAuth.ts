import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './security';
import { requireUserAuth } from './authMiddleware';
import { prisma } from '../db';

export function requireTenant(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  return requireUserAuth(req, res, () => {
    const user = req.user!;
    const requestedTenant = req.tenantId;
    if (requestedTenant && requestedTenant !== user.userId) {
      return res.status(403).json({ success: false, error: 'TENANT_ACCESS_DENIED' });
    }

    prisma.tenant.upsert({
      where: { id: user.userId },
      create: { id: user.userId, name: user.name, email: user.email, planId: 'Free' },
      update: {},
    }).then(() => {
      req.tenantId = user.userId;
      next();
    }).catch(next);
  });
}
