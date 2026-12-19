import type { AuthSessionData, OtpRequestResult } from '@udaan/shared';
import { api } from './client';

export const requestOtp = (phone: string) =>
  api<OtpRequestResult>('/v1/auth/otp/request', { body: { phone } });

export const verifyOtp = (phone: string, otp: string) =>
  api<AuthSessionData>('/v1/auth/otp/verify', { body: { phone, otp } });
