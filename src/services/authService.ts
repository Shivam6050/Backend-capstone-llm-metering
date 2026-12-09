import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../db';
import { ENV } from '../config/env';

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters');
  }
  return secret;
}
const JWT_EXPIRES_IN = '7d';

export interface UserPayload {
  userId: string;
  name: string;
  email: string;
}

export async function hashPassword(password: string): Promise<string> {
  return await bcrypt.hash(password, 10);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return await bcrypt.compare(password, hash);
}

export function generateToken(payload: UserPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

export function verifyToken(token: string): UserPayload | null {
  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (typeof payload !== 'string' && typeof payload.userId === 'string'
      && typeof payload.name === 'string' && typeof payload.email === 'string') {
      return { userId: payload.userId, name: payload.name, email: payload.email };
    }
    return null;
  } catch (err) {
    return null;
  }
}

export async function createUser(name: string, email: string, passwordPlain: string) {
  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (existing) {
    const error: any = new Error('An account with this email already exists. Please sign in instead.');
    error.code = 'EMAIL_ALREADY_EXISTS';
    throw error;
  }

  const passwordHash = await hashPassword(passwordPlain);
  const user = await prisma.user.create({
    data: {
      name,
      email: email.toLowerCase(),
      passwordHash,
    },
  });

  // New users start with zero subscriptions — they add their own via the dashboard
  return user;
}

export async function loginUser(email: string, passwordPlain: string) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) {
    const error: any = new Error('User does not exist. Please sign up first.');
    error.code = 'USER_NOT_FOUND';
    throw error;
  }

  const isMatch = await comparePassword(passwordPlain, user.passwordHash);
  if (!isMatch) {
    const error: any = new Error('Incorrect password. Please check your password and try again.');
    error.code = 'INCORRECT_PASSWORD';
    throw error;
  }

  return user;
}
