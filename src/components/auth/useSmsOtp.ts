import { useCallback, useEffect, useRef } from 'react';
import { authApi } from '../../services/authApi';
import { normalizeDigits } from '../../utils/validators';

type SmsCredential = Credential & { code: string };
type SmsCredentialOptions = CredentialRequestOptions & { otp: { transport: ['sms'] } };

export function useSmsOtp(setCode: (code: string) => void) {
  const active = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const send = useCallback(async (mobile: string) => {
    stop();
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    const expiry = window.setTimeout(() => request.abort(), 130_000);
    signal.addEventListener('abort', () => window.clearTimeout(expiry), { once: true });

    // The browser must already be listening when the SMS arrives.
    const readSms = async () => {
      if (!window.isSecureContext || !('OTPCredential' in window) || !navigator.credentials) return null;
      try {
        const options: SmsCredentialOptions = { otp: { transport: ['sms'] }, signal };
        return await navigator.credentials.get(options) as SmsCredential | null;
      } catch {
        // Denied or unsupported. The input still supports typing and OS suggestions.
        return null;
      }
    };
    const credential = readSms();
    try {
      const response = await authApi.sendOTP(mobile);
      if (!signal.aborted) {
        setCode('');
        void credential.then(result => {
          if (signal.aborted) return;
          if (result?.code) {
            const code = normalizeDigits(result.code);
            if (/^\d{4}$/.test(code)) setCode(code);
          }
          request.abort();
        });
      }
      return response;
    } catch (error) {
      request.abort();
      throw error;
    }
  }, [setCode, stop]);

  return { send, stop };
}
