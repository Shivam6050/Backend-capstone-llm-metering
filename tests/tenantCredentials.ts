import { generateToken } from '../src/services/authService';

export function tenantCredentials(userId: string) {
  return `Bearer ${generateToken({ userId, name: userId, email: `${userId}@test.example` })}`;
}
