import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Leaf,
  Lock,
  Mail,
  Recycle,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ClassItem, PublicConfig } from '../types';

type AuthMode = 'student_login' | 'student_register' | 'student_reset' | 'admin_login';

interface WelcomeAuthPageProps {
  publicConfig: PublicConfig | null;
  onStudentAuth: (token: string) => void;
  onAdminAuth: (email: string) => void;
}

export const WelcomeAuthPage: React.FC<WelcomeAuthPageProps> = ({
  publicConfig,
  onStudentAuth,
  onAdminAuth,
}) => {
  const [mode, setMode] = useState<AuthMode>('student_login');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classesLoading, setClassesLoading] = useState(false);

  // Student Login
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Student Register
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPasswordConfirm, setRegPasswordConfirm] = useState('');
  const [classId, setClassId] = useState('');
  const [uidRaw, setUidRaw] = useState('');

  // Reset Password
  const [resetEmail, setResetEmail] = useState('');

  // Admin Login / Bootstrap
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [adminNeedsBootstrap, setAdminNeedsBootstrap] = useState(
    Boolean(publicConfig?.adminNeedsBootstrap)
  );

  const [submitting, setSubmitting] = useState(false);
  const [resendingConfirmation, setResendingConfirmation] = useState(false);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    setAdminNeedsBootstrap(Boolean(publicConfig?.adminNeedsBootstrap));
  }, [publicConfig]);

  useEffect(() => {
    let active = true;
    setClassesLoading(true);
    api
      .get<{ classes: ClassItem[] }>('/api/public/classes')
      .then((res) => {
        if (!active) return;
        setClasses(res.classes);
        if (res.classes.length > 0 && !classId) {
          setClassId(res.classes[0].id);
        }
      })
      .catch(() => {
        if (active) setClasses([]);
      })
      .finally(() => {
        if (active) setClassesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg(null);
    setInfoMsg(null);
    setAuthErrorCode(null);
    setPendingConfirmationEmail(null);
    setLoginPassword('');
    setRegPassword('');
    setRegPasswordConfirm('');
    setAdminPassword('');
    setAdminPasswordConfirm('');
  };

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || resendingConfirmation) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setAuthErrorCode(null);
    if (!loginEmail.trim() || !loginPassword) {
      setErrorMsg('E-posta ve şifre alanlarını doldurun.');
      return;
    }
    setSubmitting(true);
    try {
      const normalizedEmail = loginEmail.trim().toLowerCase();
      const res = await api.post<{ access_token: string }>('/api/auth/student-login', {
        email: normalizedEmail,
        password: loginPassword,
      });
      setLoginPassword('');
      onStudentAuth(res.access_token);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setAuthErrorCode(err.code);
        if (err.code === 'EMAIL_NOT_CONFIRMED') {
          setPendingConfirmationEmail(loginEmail.trim().toLowerCase());
        }
      } else {
        setErrorMsg('Oturum açılamadı.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendConfirmation = async (targetEmail?: string) => {
    const emailToUse = (targetEmail || pendingConfirmationEmail || loginEmail || regEmail).trim().toLowerCase();
    if (!emailToUse) {
      setErrorMsg('Önce kayıt olduğunuz e-posta adresini girin.');
      return;
    }
    setResendingConfirmation(true);
    setErrorMsg(null);
    try {
      const res = await api.post<{ message: string }>('/api/auth/student-resend-confirmation', {
        email: emailToUse,
      });
      setInfoMsg(res.message);
      setAuthErrorCode(null);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Doğrulama e-postası gönderilemedi.');
      if (err instanceof ApiError) setAuthErrorCode(err.code);
    } finally {
      setResendingConfirmation(false);
    }
  };

  const handleStudentRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || resendingConfirmation) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setAuthErrorCode(null);
    setPendingConfirmationEmail(null);

    if (fullName.trim().length < 3) {
      setErrorMsg('Ad soyad en az 3 karakter olmalıdır.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      setErrorMsg('Geçerli bir e-posta adresi girin.');
      return;
    }
    if (regPassword.length < 8) {
      setErrorMsg('Şifre en az 8 karakter olmalıdır.');
      return;
    }
    if (regPassword !== regPasswordConfirm) {
      setErrorMsg('Girilen şifreler birbiriyle eşleşmiyor.');
      return;
    }
    if (!classId) {
      setErrorMsg('Lütfen sınıfınızı seçin.');
      return;
    }
    if (uidRaw.replace(/[^a-zA-Z0-9]/g, '').length < 4) {
      setErrorMsg('Geçerli bir RFID kart UID kodu girin (en az 4 karakter).');
      return;
    }

    setSubmitting(true);
    try {
      const normalizedEmail = regEmail.trim().toLowerCase();
      const res = await api.post<{
        access_token: string | null;
        email_confirmation_required: boolean;
      }>('/api/auth/student-register', {
        fullName: fullName.trim(),
        email: normalizedEmail,
        password: regPassword,
        classId,
        uidRaw: uidRaw.trim(),
      });

      setRegPassword('');
      setRegPasswordConfirm('');
      setLoginPassword('');

      if (res.email_confirmation_required || !res.access_token) {
        setLoginEmail(normalizedEmail);
        setPendingConfirmationEmail(normalizedEmail);
        setInfoMsg(
          'Kaydınız oluşturuldu. E-posta doğrulama bağlantısını onayladıktan sonra giriş yapabilirsiniz; RFID kartınız da yönetici onayı bekliyor.'
        );
        setMode('student_login');
      } else {
        onStudentAuth(res.access_token);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setAuthErrorCode(err.code);
        if (err.code === 'EMAIL_EXISTS_UNCONFIRMED' || err.code === 'EMAIL_NOT_CONFIRMED') {
          const normalizedEmail = regEmail.trim().toLowerCase();
          setPendingConfirmationEmail(normalizedEmail);
          setLoginEmail(normalizedEmail);
          setMode('student_login');
        } else if (err.code === 'INVALID_CREDENTIALS') {
          setLoginEmail(regEmail.trim().toLowerCase());
          setMode('student_login');
        }
      } else {
        setErrorMsg('Kayıt işlemi başarısız.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!resetEmail.trim()) {
      setErrorMsg('E-posta adresinizi girin.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/api/auth/student-reset-password', {
        email: resetEmail.trim(),
      });
      setInfoMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Sıfırlama isteği gönderilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!adminEmail.trim() || !adminPassword) {
      setErrorMsg('Yönetici e-posta ve şifresini girin.');
      return;
    }

    if (adminNeedsBootstrap) {
      if (adminPassword.length < 8) {
        setErrorMsg('İlk kurulum yönetici şifresi en az 8 karakter olmalıdır.');
        return;
      }
      if (adminPassword !== adminPasswordConfirm) {
        setErrorMsg('Şifre tekrarı eşleşmiyor.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (adminNeedsBootstrap) {
        const res = await api.post<{ authenticated: boolean; email: string }>(
          '/api/auth/admin-bootstrap',
          { email: adminEmail.trim(), password: adminPassword }
        );
        setAdminNeedsBootstrap(false);
        onAdminAuth(res.email);
      } else {
        const res = await api.post<{ authenticated: boolean; email: string }>(
          '/api/auth/admin-login',
          { email: adminEmail.trim(), password: adminPassword }
        );
        onAdminAuth(res.email);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_BOOTSTRAP_REQUIRED') {
        setAdminNeedsBootstrap(true);
        setErrorMsg('Önce ilk yönetici hesabını tanımlayın.');
      } else {
        setErrorMsg(err instanceof ApiError ? err.message : 'Yönetici girişi başarısız.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F8F5] text-[#19372A] flex flex-col">
      {/* Üst Marka Çubuğu */}
      <header className="w-full border-b border-[#DCE7DE] bg-white">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 min-h-16 py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#123E2C] text-white flex items-center justify-center shrink-0">
              <Recycle className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <span className="font-display font-bold text-sm sm:text-lg tracking-tight text-[#123E2C] whitespace-nowrap">
              YEŞİL PUAN V2
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => switchMode('student_login')}
              className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode !== 'admin_login'
                  ? 'bg-[#178653] text-white'
                  : 'bg-[#E8F5EC] text-[#123E2C] hover:bg-[#DCE7DE]'
              }`}
            >
              Öğrenci Girişi
            </button>
            <button
              type="button"
              onClick={() => switchMode('admin_login')}
              className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'admin_login'
                  ? 'bg-[#123E2C] text-white'
                  : 'bg-white border border-[#DCE7DE] text-[#19372A] hover:bg-[#F5F8F5]'
              }`}
            >
              Yönetici Girişi
            </button>
          </div>
        </div>
      </header>

      {/* Ana İki Kolonlu Karşılama Alanı */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Sol Marka ve Sistem Özeti */}
        <section className="lg:col-span-6 bg-[#123E2C] text-white rounded-[20px] p-7 sm:p-10 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-[#E8F5EC]/80 mb-3 tracking-wide">
              Akıllı Okul Geri Dönüşüm Platformu · RFID &amp; Yapay Zeka Doğrulamalı
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight mb-4 text-balance">
              Her geri dönüştürülen atık, ölçülebilir bir okul etkisine dönüşür.
            </h1>
            <p className="text-sm sm:text-base text-[#E8F5EC]/85 leading-relaxed max-w-xl">
              RFID kartınızı okutun, kamera ve Gemini doğrulamasıyla cam, PET ve metal atıkları doğru
              hazneye yönlendirin. Puan defterinizi takip edin, görevleri tamamlayın ve Karbon
              Laboratuvarı simülasyonlarıyla etkinizi keşfedin.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white/10 rounded-2xl p-4">
              <div className="text-xs text-[#E8F5EC]/75 mb-1">3 Hazneli Ayrıştırma</div>
              <div className="font-display font-semibold text-sm">PET · Cam · Metal</div>
              <div className="text-xs text-[#E8F5EC]/70 mt-1">ESP32 bağımsız servo kontrolü</div>
            </div>
            <div className="bg-white/10 rounded-2xl p-4">
              <div className="text-xs text-[#E8F5EC]/75 mb-1">Karbon Laboratuvarı</div>
              <div className="font-display font-semibold text-sm">Kaynaklı CO₂e Modeli</div>
              <div className="text-xs text-[#E8F5EC]/70 mt-1">5 etkileşimli simülasyon</div>
            </div>
            <div className="bg-white/10 rounded-2xl p-4">
              <div className="text-xs text-[#E8F5EC]/75 mb-1">Şeffaf Puan Defteri</div>
              <div className="font-display font-semibold text-sm">Ödül ve Sınıf Yarışı</div>
              <div className="text-xs text-[#E8F5EC]/70 mt-1">Değişmez işlem muhasebesi</div>
            </div>
          </div>
        </section>

        {/* Sağ Kimlik Doğrulama Kartı */}
        <section className="lg:col-span-6 bg-white border border-[#DCE7DE] rounded-[20px] p-6 sm:p-10 flex flex-col justify-between">
          {mode !== 'admin_login' && (
            <div className="flex items-center gap-1 p-1 bg-[#F5F8F5] border border-[#DCE7DE] rounded-xl mb-6 self-start">
              <button
                type="button"
                onClick={() => switchMode('student_login')}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'student_login' || mode === 'student_reset'
                    ? 'bg-white text-[#19372A] shadow-xs'
                    : 'text-[#718277] hover:text-[#19372A]'
                }`}
              >
                Öğrenci Girişi
              </button>
              <button
                type="button"
                onClick={() => switchMode('student_register')}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'student_register'
                    ? 'bg-white text-[#19372A] shadow-xs'
                    : 'text-[#718277] hover:text-[#19372A]'
                }`}
              >
                Yeni Öğrenci Kaydı
              </button>
            </div>
          )}

          {(publicConfig?.storageMode === 'unconfigured' || publicConfig?.productionConfigError) && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-[#D95757]/10 border border-[#D95757]/30 flex items-start gap-2.5 text-sm text-[#19372A]"
            >
              <AlertCircle className="w-4 h-4 text-[#D95757] shrink-0 mt-0.5" />
              <span>
                Sunucuda Supabase veritabanı ve kimlik doğrulama yapılandırması eksik. Üretim ortamında kayıt ve giriş işlemleri geçici olarak durduruldu.
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-[#D95757]/10 border border-[#D95757]/30 flex items-start gap-2.5 text-sm text-[#19372A]"
            >
              <AlertCircle className="w-4 h-4 text-[#D95757] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span>{errorMsg}</span>
                {(authErrorCode === 'EMAIL_NOT_CONFIRMED' || authErrorCode === 'EMAIL_EXISTS_UNCONFIRMED') && (
                  <button
                    type="button"
                    onClick={() => handleResendConfirmation()}
                    disabled={resendingConfirmation || submitting}
                    className="block mt-2 text-sm font-semibold text-[#178653] underline underline-offset-2 disabled:opacity-60"
                  >
                    {resendingConfirmation ? 'Gönderiliyor...' : 'Doğrulama e-postasını yeniden gönder'}
                  </button>
                )}
              </div>
            </div>
          )}

          {infoMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 flex items-start gap-2.5 text-sm text-[#19372A]">
              <CheckCircle2 className="w-4 h-4 text-[#178653] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span>{infoMsg}</span>
                {mode === 'student_login' && pendingConfirmationEmail && (
                  <button
                    type="button"
                    onClick={() => handleResendConfirmation(pendingConfirmationEmail)}
                    disabled={resendingConfirmation || submitting}
                    className="block mt-2 text-xs font-semibold text-[#123E2C] underline underline-offset-2 disabled:opacity-60"
                  >
                    {resendingConfirmation ? 'Gönderiliyor...' : 'Doğrulama e-postasını yeniden gönder'}
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === 'student_login' && (
            <form onSubmit={handleStudentLogin} className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-bold text-[#19372A]">
                  Öğrenci Hesabına Giriş
                </h2>
                <p className="text-sm text-[#718277] mt-1">
                  Puan bakiyenizi, rozetlerinizi ve sınıf sıralamanızı görüntüleyin.
                </p>
              </div>

              <div>
                <label htmlFor="st-login-email" className="block text-xs font-semibold text-[#19372A] mb-1.5">
                  E-posta Adresi
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#718277] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="st-login-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="ad.soyad@okul.edu.tr"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="st-login-pass" className="block text-xs font-semibold text-[#19372A]">
                    Şifre
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('student_reset')}
                    className="text-xs font-medium text-[#178653] hover:underline"
                  >
                    Şifremi unuttum
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#718277] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="st-login-pass"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="En az 8 karakter"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || resendingConfirmation}
                className="w-full py-3 px-5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {submitting ? 'Giriş Yapılıyor...' : 'Öğrenci Panelini Aç'}
              </button>
            </form>
          )}

          {mode === 'student_register' && (
            <form onSubmit={handleStudentRegister} className="space-y-3.5">
              <div>
                <h2 className="font-display text-xl font-bold text-[#19372A]">
                  Yeni Öğrenci Kaydı
                </h2>
                <p className="text-sm text-[#718277] mt-1">
                  Kayıt sonrası RFID kart eşleşmeniz yönetici onayına sunulur.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="reg-name" className="block text-xs font-semibold text-[#19372A] mb-1">
                    Ad Soyad
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#718277] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="reg-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Örn. Zeynep Kaya"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-class" className="block text-xs font-semibold text-[#19372A] mb-1">
                    Sınıf
                  </label>
                  <select
                    id="reg-class"
                    required
                    disabled={classesLoading || classes.length === 0}
                    value={classId}
                    onChange={(e) => setClassId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  >
                    {classes.length === 0 ? (
                      <option value="">
                        {classesLoading
                          ? 'Sınıflar yükleniyor...'
                          : 'Aktif sınıf bulunamadı (yönetici panelinden sınıf ekleyin)'}
                      </option>
                    ) : (
                      classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.grade_level})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="reg-email" className="block text-xs font-semibold text-[#19372A] mb-1">
                  E-posta Adresi
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#718277] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="ornek@eposta.com"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="reg-pass" className="block text-xs font-semibold text-[#19372A] mb-1">
                    Şifre (en az 8 karakter)
                  </label>
                  <input
                    id="reg-pass"
                    type="password"
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="reg-pass2" className="block text-xs font-semibold text-[#19372A] mb-1">
                    Şifre Tekrar
                  </label>
                  <input
                    id="reg-pass2"
                    type="password"
                    required
                    minLength={8}
                    value={regPasswordConfirm}
                    onChange={(e) => setRegPasswordConfirm(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reg-uid" className="block text-xs font-semibold text-[#19372A] mb-1">
                  RFID Kart UID Kodu
                </label>
                <div className="relative">
                  <CreditCard className="w-4 h-4 text-[#718277] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="reg-uid"
                    type="text"
                    required
                    value={uidRaw}
                    onChange={(e) => setUidRaw(e.target.value)}
                    placeholder="Örn. A4B81C22"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular uppercase focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                  />
                </div>
                <p className="text-xs text-[#718277] mt-1">
                  Kartın üzerindeki şifre değil, kart okuyucuda okunan UID kodudur. Aynı UID yalnızca
                  tek bir başvuruya bağlanabilir ve yönetici onayından sonra aktif olur.
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting || resendingConfirmation}
                className="w-full py-3 px-5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {submitting ? 'Kaydediliyor...' : 'Öğrenci Kaydını Tamamla'}
              </button>
            </form>
          )}

          {mode === 'student_reset' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <button
                type="button"
                onClick={() => switchMode('student_login')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#718277] hover:text-[#19372A]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Giriş ekranına dön
              </button>
              <div>
                <h2 className="font-display text-xl font-bold text-[#19372A]">Şifre Sıfırlama</h2>
                <p className="text-sm text-[#718277] mt-1">
                  Kayıtlı e-posta adresinize şifre yenileme bağlantısı gönderilir.
                </p>
              </div>
              <div>
                <label htmlFor="reset-email" className="block text-xs font-semibold text-[#19372A] mb-1.5">
                  E-posta Adresi
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#178653] focus:bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {submitting ? 'Gönderiliyor...' : 'Sıfırlama Bağlantısı Gönder'}
              </button>
            </form>
          )}

          {mode === 'admin_login' && (
            <form onSubmit={handleAdminSubmit} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#123E2C] text-white flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold text-[#19372A]">
                    {adminNeedsBootstrap
                      ? 'İlk Kurulum: Yönetici Hesabı Oluştur'
                      : 'Yönetici ve Makine Kontrolü Girişi'}
                  </h2>
                  <p className="text-xs text-[#718277]">
                    {adminNeedsBootstrap
                      ? 'Sunucu ortamında sabit yönetici parolası tanımlı olmadığı için ilk yönetici parolasını belirleyin.'
                      : 'Donanım bağlantısı, RFID onayları ve sistem ayarları için yönetici oturumu.'}
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="adm-email" className="block text-xs font-semibold text-[#19372A] mb-1.5">
                  Yönetici E-posta
                </label>
                <input
                  id="adm-email"
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@okul.edu.tr"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#123E2C] focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor="adm-pass" className="block text-xs font-semibold text-[#19372A] mb-1.5">
                  Yönetici Şifresi
                </label>
                <input
                  id="adm-pass"
                  type="password"
                  required
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#123E2C] focus:bg-white"
                />
              </div>

              {adminNeedsBootstrap && (
                <div>
                  <label htmlFor="adm-pass2" className="block text-xs font-semibold text-[#19372A] mb-1.5">
                    Yönetici Şifresi (Tekrar)
                  </label>
                  <input
                    id="adm-pass2"
                    type="password"
                    required
                    value={adminPasswordConfirm}
                    onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm focus:outline-none focus:ring-2 focus:ring-[#123E2C] focus:bg-white"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-5 rounded-xl bg-[#123E2C] hover:bg-[#178653] text-white font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {submitting
                  ? 'Doğrulanıyor...'
                  : adminNeedsBootstrap
                    ? 'Yönetici Hesabını Oluştur ve Giriş Yap'
                    : 'Yönetici Oturumu Aç'}
              </button>
            </form>
          )}

          <div className="mt-6 pt-4 border-t border-[#DCE7DE] flex items-center justify-between text-xs text-[#718277]">
            <span className="inline-flex items-center gap-1.5">
              <Leaf className="w-3.5 h-3.5 text-[#178653]" />
              {publicConfig?.storageMode === 'supabase'
                ? 'Supabase PostgreSQL & Auth aktif'
                : publicConfig?.storageMode === 'unconfigured'
                  ? 'Supabase yapılandırması eksik (Üretim)'
                  : 'Yerel SQLite önizleme veritabanı'}
            </span>
            <span>Europe/Istanbul saati</span>
          </div>
        </section>
      </main>
    </div>
  );
};
