import React, { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { SportSphereLogo } from './Icons';
import type { User } from '../types';

interface NavLinkItem {
  label: string;
  path: string;
}

interface NavbarProps {
  user: User | null;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export function Navbar({ user, currentPath, onNavigate, onLogout }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks: NavLinkItem[] = user
    ? user.role === 'admin'
      ? [
          { label: 'Overview', path: '/admin' },
          { label: 'Courts', path: '/admin/courts' },
          { label: 'Users', path: '/admin/users' },
          { label: 'Reports', path: '/admin/reports' },
          { label: 'Public Site', path: '/' },
        ]
      : user.role === 'staff'
        ? [
            { label: "Today's Schedule", path: '/staff' },
            { label: 'Walk-In Book', path: '/staff/book' },
            { label: 'Fields', path: '/staff/courts' },
            { label: 'Equipment', path: '/staff/equipment' },
            { label: 'Classes', path: '/staff/classes' },
            { label: 'Members', path: '/staff/members' },
          ]
        : [
            { label: 'Dashboard', path: '/customer' },
            { label: 'Book Court', path: '/customer/book' },
            { label: 'My Bookings', path: '/customer/bookings' },
            { label: 'Classes', path: '/customer/classes' },
          ]
    : [
        { label: 'Home', path: '/' },
        { label: 'Book Court', path: '/courts' },
        { label: 'Classes', path: '/classes' },
        { label: 'Sign In', path: '/login' },
      ];

  const handleNav = (path: string) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#0B1F3A] border-b border-white/10">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element Brand wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleNav('/');
          }}
          className="focus-visible:outline-2 focus-visible:outline-[#C6FF00] rounded"
          aria-label="SportSphere Home"
        >
          <SportSphereLogo dark />
        </a>

        {/* Zone 2: 4-5 concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Primary Navigation">
          {navLinks.map((item) => {
            const active =
              currentPath === item.path ||
              (item.path === '/customer/book' && currentPath.startsWith('/customer/book/')) ||
              (item.path === '/staff/book' && currentPath.startsWith('/staff/book/')) ||
              (item.path === '/staff/equipment' && currentPath.startsWith('/staff/equipment/')) ||
              (item.path === '/staff/classes' && currentPath.startsWith('/staff/classes/')) ||
              (item.path === '/staff/members' && currentPath.startsWith('/staff/members/'));
            return (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  handleNav(item.path);
                }}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 focus-visible:outline-2 focus-visible:outline-[#C6FF00] ${
                  active
                    ? 'text-[#C6FF00] border-[#C6FF00]'
                    : 'text-slate-200 border-transparent hover:text-white hover:border-white/40'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="hidden md:flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 min-h-[40px] rounded bg-white/10 hover:bg-white/20 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6FF00]"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleNav('/register')}
              className="px-4 py-2 min-h-[40px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
            >
              Create Account
            </button>
          )}
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#C6FF00]"
        >
          {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="md:hidden bg-[#0B1F3A] border-t border-white/10 px-4 py-4 space-y-2">
          {navLinks.map((item) => {
            const active =
              currentPath === item.path ||
              (item.path === '/customer/book' && currentPath.startsWith('/customer/book/')) ||
              (item.path === '/staff/book' && currentPath.startsWith('/staff/book/')) ||
              (item.path === '/staff/equipment' && currentPath.startsWith('/staff/equipment/')) ||
              (item.path === '/staff/classes' && currentPath.startsWith('/staff/classes/')) ||
              (item.path === '/staff/members' && currentPath.startsWith('/staff/members/'));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNav(item.path)}
                className={`w-full text-left px-3 min-h-[44px] rounded text-sm font-medium flex items-center ${
                  active ? 'bg-white/10 text-[#C6FF00]' : 'text-slate-100 hover:bg-white/5'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <div className="pt-2 border-t border-white/10">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onLogout();
                }}
                className="w-full min-h-[44px] rounded bg-white/10 text-white text-sm font-semibold"
              >
                Sign Out ({user.full_name})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('/register')}
                className="w-full min-h-[44px] rounded bg-[#C6FF00] text-[#0B1F3A] text-sm font-bold"
              >
                Create Account & Book
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
