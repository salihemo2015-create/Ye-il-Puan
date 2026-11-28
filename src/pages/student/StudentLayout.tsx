import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  FlaskConical,
  Gift,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Recycle,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { StudentBadges } from './StudentBadges';
import { StudentClassCompetition } from './StudentClassCompetition';
import { StudentHistory } from './StudentHistory';
import { StudentImpactLab } from './StudentImpactLab';
import { StudentMissions } from './StudentMissions';
import { StudentOverview, type StudentDashboardPayload } from './StudentOverview';
import { StudentRewards } from './StudentRewards';

type StudentTab = 'overview' | 'missions' | 'badges' | 'rewards' | 'competition' | 'impact' | 'history';

const NAV_ITEMS: Array<{ id: StudentTab; label: string; shortLabel: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Genel Bakış', shortLabel: 'Özet', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'missions', label: 'Görevler', shortLabel: 'Görevler', icon: <Target className="w-4 h-4" /> },
  { id: 'badges', label: 'Rozetlerim', shortLabel: 'Rozetler', icon: <Award className="w-4 h-4" /> },
  { id: 'rewards', label: 'Ödül Mağazası', shortLabel: 'Ödüller', icon: <Gift className="w-4 h-4" /> },
  { id: 'competition', label: 'Sınıf Yarışması', shortLabel: 'Sıralama', icon: <Trophy className="w-4 h-4" /> },
  { id: 'impact', label: 'Karbon Laboratuvarı', shortLabel: 'Karbon Lab', icon: <FlaskConical className="w-4 h-4" /> },
  { id: 'history', label: 'Geçmişim / Profil', shortLabel: 'Profil', icon: <History className="w-4 h-4" /> },
];

export const StudentLayout: React.FC<{ token: string; onLogout: () => void }> = ({ token, onLogout }) => {
  const [tab, setTab] = useState<StudentTab>('overview');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dashboard, setDashboard] = useState<StudentDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = () => {
    setLoading(true);
    setError(null);
    api
      .get<StudentDashboardPayload>('/api/student/dashboard', token)
      .then(setDashboard)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          onLogout();
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Öğrenci verisi yüklenemedi.');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboard();
  }, [token]);

  const rfid = dashboard?.rfid;

  return (
    <div className="min-h-screen bg-[#F5F8F5] text-[#19372A] flex">
      {/* Desktop Sabit Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 bg-white border-r border-[#DCE7DE] sticky top-0 h-screen">
        <div className="p-5 border-b border-[#DCE7DE] flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#123E2C] text-white flex items-center justify-center shrink-0">
            <Recycle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-sm text-[#123E2C] truncate">YEŞİL PUAN V2</div>
            <div className="text-[11px] text-[#718277] truncate">Öğrenci Paneli</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Öğrenci menüsü">
          {NAV_ITEMS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${
                  active
                    ? 'bg-[#E8F5EC] text-[#123E2C] font-semibold'
                    : 'text-[#718277] hover:bg-[#F5F8F5] hover:text-[#19372A]'
                }`}
              >
                <span className={active ? 'text-[#178653]' : ''}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#DCE7DE]">
          {dashboard && (
            <div className="mb-3 px-1">
              <div className="text-xs font-bold text-[#19372A] truncate">{dashboard.profile.full_name}</div>
              <div className="text-[11px] text-[#718277] truncate">
                {dashboard.profile.class_name || 'Sınıf Yok'} · {dashboard.summary.balance} Puan
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-[#DCE7DE] text-xs font-semibold text-[#19372A] hover:bg-[#F5F8F5]"
          >
            <LogOut className="w-3.5 h-3.5" />
            Çıkış Yap
          </button>
        </div>
      </aside>

      {/* Mobil + Masaüstü Ana İçerik */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-8">
        {/* Mobil Üst Bar */}
        <header className="lg:hidden sticky top-0 z-20 bg-white border-b border-[#DCE7DE] px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#123E2C] text-white flex items-center justify-center shrink-0">
              <Recycle className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-sm text-[#123E2C] truncate">YEŞİL PUAN V2</span>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label="Menüyü aç"
            className="p-2 rounded-lg border border-[#DCE7DE] text-[#19372A]"
          >
            {drawerOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </header>

        {/* Mobil Açılır Menü */}
        {drawerOpen && (
          <div className="lg:hidden bg-white border-b border-[#DCE7DE] px-4 py-3 space-y-1 z-20">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium ${
                  tab === item.id ? 'bg-[#E8F5EC] text-[#123E2C] font-semibold' : 'text-[#718277]'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-[#D95757]"
            >
              <LogOut className="w-4 h-4" />
              Çıkış Yap
            </button>
          </div>
        )}

        <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          {/* RFID Kart Durumu Uyarısı */}
          {rfid && rfid.status !== 'approved' && (
            <div className="bg-[#E9A23B]/15 border border-[#E9A23B]/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-[#E9A23B] shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-[#19372A]">
                    {rfid.status === 'pending'
                      ? 'Kart eşleşmesi yönetici onayı bekliyor'
                      : rfid.status === 'rejected'
                        ? 'RFID kart başvurunuz reddedildi'
                        : 'RFID kartınız iptal edildi'}
                  </div>
                  <p className="text-xs text-[#718277] mt-0.5">
                    Kart UID ({rfid.uid_masked}) yönetici tarafından onaylanana kadar makine üzerinden puan
                    kazanılamaz.
                    {rfid.rejection_reason ? ` Gerekçe: ${rfid.rejection_reason}` : ''}
                  </p>
                </div>
              </div>
              {rfid.status !== 'pending' && (
                <button
                  type="button"
                  onClick={() => setTab('history')}
                  className="px-3.5 py-2 rounded-xl bg-white border border-[#DCE7DE] text-xs font-semibold text-[#19372A] shrink-0 self-start sm:self-auto"
                >
                  Yeni Kart Başvurusu Yap
                </button>
              )}
            </div>
          )}

          {tab === 'overview' && (
            loading ? (
              <LoadingSkeleton rows={6} />
            ) : error ? (
              <ErrorBanner message={error} onRetry={loadDashboard} />
            ) : dashboard ? (
              <StudentOverview data={dashboard} onNavigate={(t) => setTab(t as StudentTab)} />
            ) : null
          )}
          {tab === 'missions' && <StudentMissions token={token} />}
          {tab === 'badges' && <StudentBadges token={token} />}
          {tab === 'rewards' && <StudentRewards token={token} onBalanceChange={loadDashboard} />}
          {tab === 'competition' && <StudentClassCompetition token={token} />}
          {tab === 'impact' && <StudentImpactLab token={token} />}
          {tab === 'history' && <StudentHistory token={token} />}
        </main>
      </div>

      {/* Mobil Alt Navigasyon (5 ana öğe — 360px uyumlu) */}
      <nav
        aria-label="Mobil alt menü"
        className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-[#DCE7DE] grid grid-cols-5 h-16 z-20"
      >
        {(
          [
            NAV_ITEMS[0],
            NAV_ITEMS[1],
            NAV_ITEMS[5],
            NAV_ITEMS[3],
            NAV_ITEMS[6],
          ] as typeof NAV_ITEMS
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
                active ? 'text-[#178653]' : 'text-[#718277]'
              }`}
            >
              {item.icon}
              <span className="truncate max-w-[64px]">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
