import { useEffect, useState } from 'react';
import { LoadingSkeleton } from './components/UiStates';
import { api } from './lib/api';
import { AdminLayout } from './pages/admin/AdminLayout';
import { StudentLayout } from './pages/student/StudentLayout';
import { WelcomeAuthPage } from './pages/WelcomeAuthPage';
import type { PublicConfig } from './types';

export default function App() {
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);
  const [studentToken, setStudentToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get<PublicConfig>('/api/public/config').catch(() => null),
      api
        .get<{ authenticated: boolean; email: string | null }>('/api/auth/admin-session')
        .catch(() => ({ authenticated: false, email: null })),
    ])
      .then(([cfg, adminSess]) => {
        if (!active) return;
        if (cfg) setPublicConfig(cfg);
        if (adminSess?.authenticated && adminSess.email) {
          setAdminEmail(adminSess.email);
        }
      })
      .finally(() => {
        if (active) setBooting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F5F8F5] flex items-center justify-center p-6">
        <div className="max-w-md w-full">
          <LoadingSkeleton rows={3} />
        </div>
      </div>
    );
  }

  if (adminEmail) {
    return (
      <AdminLayout
        adminEmail={adminEmail}
        onLogout={() => {
          setAdminEmail(null);
        }}
      />
    );
  }

  if (studentToken) {
    return (
      <StudentLayout
        token={studentToken}
        onLogout={() => {
          setStudentToken(null);
        }}
      />
    );
  }

  return (
    <WelcomeAuthPage
      publicConfig={publicConfig}
      onStudentAuth={(token) => {
        setAdminEmail(null);
        setStudentToken(token);
      }}
      onAdminAuth={(email) => {
        setStudentToken(null);
        setAdminEmail(email);
      }}
    />
  );
}
