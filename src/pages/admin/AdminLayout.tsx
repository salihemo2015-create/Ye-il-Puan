import React, { useState } from 'react';
import {
  Activity,
  Award,
  Cpu,
  FileSpreadsheet,
  FlaskConical,
  Gift,
  GraduationCap,
  History,
  LogOut,
  Menu,
  Recycle,
  Target,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { AdminBadges } from './AdminBadges';
import { AdminClasses } from './AdminClasses';
import { AdminEventsHistory } from './AdminEventsHistory';
import { AdminHardwareSettings } from './AdminHardwareSettings';
import { AdminImpactFactors } from './AdminImpactFactors';
import { AdminMissions } from './AdminMissions';
import { AdminOverviewMachine } from './AdminOverviewMachine';
import { AdminReportsSettings } from './AdminReportsSettings';
import { AdminRewards } from './AdminRewards';
import { AdminStudentsRfid } from './AdminStudentsRfid';
import { AdminVoiceStudio } from './AdminVoiceStudio';

type AdminTab =
  | 'overview'
  | 'students'
  | 'classes'
  | 'events'
  | 'missions'
  | 'badges'
  | 'rewards'
  | 'factors'
  | 'hardware'
  | 'voice'
  | 'reports';

const ADMIN_NAV: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Genel Bakış / Makine Kontrolü', icon: <Activity className="w-4 h-4" /> },
  { id: 'students', label: 'Öğrenciler & RFID Onayları', icon: <Users className="w-4 h-4" /> },
  { id: 'classes', label: 'Sınıflar & Yarışma', icon: <GraduationCap className="w-4 h-4" /> },
  { id: 'events', label: 'İşlem Geçmişi', icon: <History className="w-4 h-4" /> },
  { id: 'missions', label: 'Görev Yönetimi', icon: <Target className="w-4 h-4" /> },
  { id: 'badges', label: 'Rozet Kuralları', icon: <Award className="w-4 h-4" /> },
  { id: 'rewards', label: 'Ödül Mağazası & Talepler', icon: <Gift className="w-4 h-4" /> },
  { id: 'factors', label: 'Karbon Faktörleri (CO₂e)', icon: <FlaskConical className="w-4 h-4" /> },
  { id: 'hardware', label: 'Donanım / Kamera Ayarları', icon: <Cpu className="w-4 h-4" /> },
  { id: 'voice', label: 'Ses Stüdyosu (AI & Kayıt)', icon: <Volume2 className="w-4 h-4" /> },
  { id: 'reports', label: 'Raporlar & Sistem Ayarları', icon: <FileSpreadsheet className="w-4 h-4" /> },
];

export const AdminLayout: React.FC<{ adminEmail: string; onLogout: () => void }> = ({
  adminEmail,
  onLogout,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = async () => {
    await api.post('/api/auth/admin-logout').catch(() => undefined);
    onLogout();
  };

  return (
    <div className="min-h-screen bg-[#F5F8F5] text-[#19372A] flex">
      {/* Masaüstü Orman Yeşili Sidebar (Orijinal YEŞİL PUAN kimliği) */}
      <aside className="hidden lg:flex flex-col w-72 shrink-0 bg-[#123E2C] text-white sticky top-0 h-screen">
        <div className="p-5 border-b border-white/15 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#29B56F] text-white flex items-center justify-center shrink-0">
            <Recycle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-sm tracking-tight truncate">YEŞİL PUAN</div>
            <div className="text-[11px] text-[#E8F5EC]/75 truncate">Yönetici &amp; Makine Kontrolü</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Yönetici menüsü">
          {ADMIN_NAV.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-colors text-left ${
                  active
                    ? 'bg-[#178653] text-white font-semibold'
                    : 'text-[#E8F5EC]/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/15">
          <div className="text-xs text-[#E8F5EC]/80 truncate mb-2.5">{adminEmail}</div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            Yönetici Çıkışı
          </button>
        </div>
      </aside>

      {/* Ana Alan */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobil Üst Çubuk */}
        <header className="lg:hidden sticky top-0 z-20 bg-[#123E2C] text-white px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#29B56F] text-white flex items-center justify-center shrink-0">
              <Recycle className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-sm truncate">YEŞİL PUAN · Yönetici</span>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label="Yönetici menüsünü aç"
            className="p-2 rounded-lg bg-white/10 text-white"
          >
            {drawerOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </header>

        {drawerOpen && (
          <div className="lg:hidden bg-[#123E2C] text-white px-4 py-3 space-y-1 z-20 border-t border-white/15">
            {ADMIN_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium ${
                  tab === item.id ? 'bg-[#178653] text-white font-semibold' : 'text-[#E8F5EC]/80'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#F5B5B5]"
            >
              <LogOut className="w-4 h-4" />
              Yönetici Çıkışı
            </button>
          </div>
        )}

        <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {tab === 'overview' && <AdminOverviewMachine onNavigate={(t) => setTab(t as AdminTab)} />}
          {tab === 'students' && <AdminStudentsRfid />}
          {tab === 'classes' && <AdminClasses />}
          {tab === 'events' && <AdminEventsHistory />}
          {tab === 'missions' && <AdminMissions />}
          {tab === 'badges' && <AdminBadges />}
          {tab === 'rewards' && <AdminRewards />}
          {tab === 'factors' && <AdminImpactFactors />}
          {tab === 'hardware' && <AdminHardwareSettings />}
          {tab === 'voice' && <AdminVoiceStudio />}
          {tab === 'reports' && <AdminReportsSettings />}
        </main>
      </div>
    </div>
  );
};
