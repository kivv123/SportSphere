import React, { useState } from 'react';
import { apiRequest, ApiError, setCsrfToken, setSessionToken } from '../api/client';
import type { Membership, User } from '../types';

interface AuthSuccessPayload {
  user: User;
  csrfToken: string;
  sessionToken?: string;
  membership: Membership | null;
}

export function LoginPage({
  onAuthSuccess,
  onNavigate,
}: {
  onAuthSuccess: (payload: AuthSuccessPayload) => void;
  onNavigate: (path: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiRequest<AuthSuccessPayload>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setCsrfToken(data.csrfToken);
      if (data.sessionToken) setSessionToken(data.sessionToken);
      onAuthSuccess(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 flex justify-center">
      <div className="w-full max-w-md bg-white border border-[#DDE4EE] rounded-xl p-6 sm:p-8 space-y-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold uppercase text-[#0B1F3A]">
            Sign In to SportSphere
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Access court reservations, memberships, classes, or staff tools.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={submitLogin} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-[#0B1F3A] mb-1">
              Email Address
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@sportsphere.mm"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm focus:outline-2 focus:outline-[#0B1F3A]"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-[#0B1F3A] mb-1"
            >
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm focus:outline-2 focus:outline-[#0B1F3A]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] font-bold text-sm uppercase tracking-wide cursor-pointer"
          >
            {loading ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <p className="text-center text-sm text-slate-600">
          New player?{' '}
          <button
            type="button"
            onClick={() => onNavigate('/register')}
            className="font-semibold text-[#0B1F3A] underline cursor-pointer"
          >
            Create a customer account
          </button>
        </p>
      </div>
    </div>
  );
}

export function RegisterPage({
  onAuthSuccess,
  onNavigate,
}: {
  onAuthSuccess: (payload: AuthSuccessPayload) => void;
  onNavigate: (path: string) => void;
}) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiRequest<AuthSuccessPayload>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ full_name: fullName, email, phone, password }),
      });
      setCsrfToken(data.csrfToken);
      if (data.sessionToken) setSessionToken(data.sessionToken);
      onAuthSuccess(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 flex justify-center">
      <div className="w-full max-w-md bg-white border border-[#DDE4EE] rounded-xl p-6 sm:p-8 space-y-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold uppercase text-[#0B1F3A]">
            Create Player Account
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            No membership needed — register once to book courts and enrol in classes.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="reg-name" className="block text-sm font-medium text-[#0B1F3A] mb-1">
              Full Name
            </label>
            <input
              id="reg-name"
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Kyaw Zin Oo"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="reg-email" className="block text-sm font-medium text-[#0B1F3A] mb-1">
              Email Address
            </label>
            <input
              id="reg-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="player@example.mm"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="reg-phone" className="block text-sm font-medium text-[#0B1F3A] mb-1">
              Phone Number
            </label>
            <input
              id="reg-phone"
              type="tel"
              required
              minLength={7}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+95 9 000 4500"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="reg-pass" className="block text-sm font-medium text-[#0B1F3A] mb-1">
              Password (min 6 characters)
            </label>
            <input
              id="reg-pass"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a secure password"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] font-bold text-sm uppercase tracking-wide cursor-pointer"
          >
            {loading ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>

        <p className="text-center text-sm text-slate-600">
          Already registered?{' '}
          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="font-semibold text-[#0B1F3A] underline cursor-pointer"
          >
            Sign in instead
          </button>
        </p>
      </div>
    </div>
  );
}