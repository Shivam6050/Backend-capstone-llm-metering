import { Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';

export const validateRequest = (schema: z.ZodObject) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
        headers: req.headers,
      });
      if ("body" in validated) req.body = validated.body;
      return next();
    } catch (error) {
      if (error instanceof ZodError) {
        const firstMessage = error.issues[0]?.message || 'Invalid request payload or parameters';
        return res.status(400).json({
          success: false,
          error: 'VALIDATION_ERROR',
          message: firstMessage,
          details: error.issues.map((e) => ({
            field: e.path.join('.'),
            message: e.message,
          })),
        });
      }
      return res.status(400).json({
        success: false,
        error: 'BAD_REQUEST',
        message: 'Malformed request',
      });
    }
  };
};
