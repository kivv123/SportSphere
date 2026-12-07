import React, { useEffect, useState, useCallback } from 'react';
import { apiRequest, setCsrfToken, setSessionToken } from './api/client';
import { Navbar } from './components/Navbar';
import { PublicHome } from './pages/PublicHome';
import { PublicCourtsPage, PublicClassesPage } from './pages/PublicPages';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { CustomerPortal } from './pages/CustomerPortal';
import { StaffPortal } from './pages/StaffPortal';
import { AdminPortal } from './pages/AdminPortal';
import { ErrorPage } from './pages/ErrorPages';
import type { Court, Membership, MembershipPlan, SportClass, User } from './types';

interface OverviewResponse {
  courts: Court[];
  plans: MembershipPlan[];
  classes: SportClass[];
  freeSlotsTodayBySport?: Record<string, number>;
  complexInfo: { name: string; address: string; phone: string; hours: string };
}

interface MeResponse {
  user: User | null;
  csrfToken: string | null;
  sessionToken?: string | null;
  membership: Membership | null;
}

export default function App() {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const [user, setUser] = useState<User | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPath(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const [meRes, ovRes] = await Promise.all([
        apiRequest<MeResponse>('/api/auth/me'),
        apiRequest<OverviewResponse>('/api/public/overview'),
      ]);
      setUser(meRes.user);
      setMembership(meRes.membership);
      setCsrfToken(meRes.csrfToken);
      if (meRes.user && meRes.sessionToken) {
        setSessionToken(meRes.sessionToken);
      } else if (!meRes.user) {
        setSessionToken(null);
      }
      setOverview(ovRes);
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear client state even if session already expired
    }
    setCsrfToken(null);
    setSessionToken(null);
    setUser(null);
    setMembership(null);
    navigate('/');
    await loadBootstrap();
  };

  const handleAuthSuccess = (payload: {
    user: User;
    csrfToken: string;
    sessionToken?: string;
    membership: Membership | null;
  }) => {
    setUser(payload.user);
    setMembership(payload.membership);
    setCsrfToken(payload.csrfToken);
    if (payload.sessionToken) {
      setSessionToken(payload.sessionToken);
    }
    if (payload.user.role === 'admin') {
      navigate('/admin');
    } else if (payload.user.role === 'staff') {
      navigate('/staff');
    } else {
      navigate('/customer');
    }
  };

  const renderContent = () => {
    if (!authReady || !overview) {
      return (
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-16 text-sm text-slate-500">
          Loading SportSphere...
        </div>
      );
    }

    if (path === '/') {
      return (
        <PublicHome
          courts={overview.courts}
          plans={overview.plans}
          classes={overview.classes}
          freeSlotsTodayBySport={overview.freeSlotsTodayBySport}
          complexInfo={overview.complexInfo}
          user={user}
          onNavigate={navigate}
        />
      );
    }

    if (path === '/courts') {
      return <PublicCourtsPage courts={overview.courts} user={user} onNavigate={navigate} />;
    }

    if (path === '/classes') {
      return (
        <PublicClassesPage
          classes={overview.classes}
          user={user}
          onNavigate={navigate}
          onRefresh={loadBootstrap}
        />
      );
    }

    if (path === '/login') {
      return <LoginPage onAuthSuccess={handleAuthSuccess} onNavigate={navigate} />;
    }

    if (path === '/register') {
      return <RegisterPage onAuthSuccess={handleAuthSuccess} onNavigate={navigate} />;
    }

    // Customer Portal routes
    if (path.startsWith('/customer')) {
      if (!user) {
        return <LoginPage onAuthSuccess={handleAuthSuccess} onNavigate={navigate} />;
      }
      const validCustomerPaths = [
        '/customer',
        '/customer/book',
        '/customer/bookings',
        '/customer/classes',
        '/customer/profile',
      ];
      const isCourtDetailRoute = /^\/customer\/book\/\d+$/.test(path);
      const sub = isCourtDetailRoute
        ? path
        : validCustomerPaths.includes(path)
          ? path
          : '/customer';
      return (
        <CustomerPortal
          user={user}
          membership={membership}
          subPath={sub}
          onNavigate={navigate}
          onUserUpdated={(u) => setUser(u)}
        />
      );
    }

    // Staff Portal routes (RBAC guard)
    if (path.startsWith('/staff')) {
      if (!user) {
        return <LoginPage onAuthSuccess={handleAuthSuccess} onNavigate={navigate} />;
      }
      if (user.role !== 'staff' && user.role !== 'admin') {
        return (
          <ErrorPage
            code="403"
            title="Staff Access Required"
            message="Your account is registered as a player. Only reception staff and administrators can access Staff Operations."
            onHome={() => navigate('/customer')}
          />
        );
      }
      const validStaffPaths = [
        '/staff',
        '/staff/book',
        '/staff/courts',
        '/staff/bookings',
        '/staff/equipment',
        '/staff/equipment/issue',
        '/staff/classes',
        '/staff/classes/create',
        '/staff/members',
        '/staff/members/upgrade',
      ];
      const isStaffCourtDetail = /^\/staff\/book\/\d+$/.test(path);
      const sub = isStaffCourtDetail
        ? path
        : validStaffPaths.includes(path)
          ? path
          : '/staff';
      return <StaffPortal user={user} subPath={sub} onNavigate={navigate} />;
    }

    // Admin Portal routes (RBAC guard)
    if (path.startsWith('/admin')) {
      if (!user) {
        return <LoginPage onAuthSuccess={handleAuthSuccess} onNavigate={navigate} />;
      }
      if (user.role !== 'admin') {
        return (
          <ErrorPage
            code="403"
            title="Administrator Access Required"
            message="Access denied. This section is restricted to SportSphere administrators."
            onHome={() => navigate(user.role === 'staff' ? '/staff' : '/customer')}
          />
        );
      }
      const validAdminPaths = [
        '/admin',
        '/admin/users',
        '/admin/courts',
        '/admin/memberships',
        '/admin/equipment',
        '/admin/classes',
        '/admin/reports',
        '/admin/audit',
      ];
      const sub = validAdminPaths.includes(path) ? path : '/admin';
      return <AdminPortal user={user} subPath={sub} onNavigate={navigate} onLogout={handleLogout} />;
    }

    if (path === '/403') {
      return (
        <ErrorPage
          code="403"
          title="Access Forbidden"
          message="You do not have permission to view that page."
          onHome={() => navigate('/')}
        />
      );
    }

    return (
      <ErrorPage
        code="404"
        title="Page Not Found"
        message="The SportSphere page you requested could not be found."
        onHome={() => navigate('/')}
      />
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F5F9] text-[#0B1F3A]">
      <Navbar
        user={user}
        currentPath={path}
        onNavigate={navigate}
        onLogout={handleLogout}
      />

      <main className="flex-1">{renderContent()}</main>

      <footer className="bg-[#0B1F3A] text-slate-400 border-t border-white/10 py-6 text-xs">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
          <span>SportSphere Yangon · Integrated Sports Complex Management System</span>
          <span>No. 48 Kabar Aye Pagoda Road, Bahan Township · Daily 06:00–22:00</span>
        </div>
      </footer>
    </div>
  );
}
