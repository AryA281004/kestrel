import type { NextFunction, Request, Response } from 'express';
import { PERSONAL_OWNER_ID } from './storage.ts';

export interface WorkspaceContext {
  ownerId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: WorkspaceContext;
    }
  }
}

export function attachPersonalWorkspace(req: Request, _res: Response, next: NextFunction): void {
  req.auth = {
    ownerId: PERSONAL_OWNER_ID,
  };
  next();
}
