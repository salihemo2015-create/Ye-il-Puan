import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FlaskConical,
  Info,
  School,
  UserCheck,
  Users,
} from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatNumberTR, formatWeight, materialColor, materialLabel } from '../../lib/formatters';
import type { ImpactFactor, MaterialType } from '../../types';

interface MaterialAgg {
  count: number;
  weight_g: number;
  co2e_g: number;
  hasCo2: boolean;
}

interface ImpactSummaryPayload {
  period: 'week' | 'month' | 'term';
  factors: ImpactFactor[];
  weights_config: {
    pet_weight_g: number;
    glass_weight_g: number;
    metal_weight_g: number;
  };
  personal_totals: Record<MaterialType, MaterialAgg>;
  school_totals: Record<MaterialType, MaterialAgg>;
  classes: Array<{
    id: string;
    name: string;
    student_capacity: number;
    totals: Record<MaterialType, MaterialAgg>;
  }>;
  my_class: {
    id: string;
    name: string;
    student_capacity: number;
    totals: Record<MaterialType, MaterialAgg>;
  } | null;
}

const PRESET_COUNTS = [1, 5, 10, 25, 50, 100];

export const StudentImpactLab: React.FC<{ token: string }> = ({ token }) => {
  const [period, setPeriod] = useState<'week' | 'month' | 'term'>('month');
  const [data, setData] = useState<ImpactSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Simülasyon A: Atıkların Yolculuğu
  const [simAMaterial, setSimAMaterial] = useState<MaterialType>('pet');
  const [simACount, setSimACount] = useState<number>(10);
  const [usePersonalCountA, setUsePersonalCountA] = useState(false);
  const [showMethodA, setShowMethodA] = useState(false);

  // Simülasyon B: Okulumuz Ne Kadar Atık Kurtardı?
  const [simBScope, setSimBScope] = useState<'school' | 'personal'>('school');

  // Simülasyon C: Bir Kişi, Bir Hafta
  const [simCMaterial, setSimCMaterial] = useState<MaterialType>('pet');
  const [simCPerWeek, setSimCPerWeek] = useState<number>(5);
  const [simCHorizon, setSimCHorizon] = useState<'week' | 'month' | 'term'>('month');

  // Simülasyon D: Sınıfımızın Ortak Etkisi
  const [simDClassId, setSimDClassId] = useState<string>('');
  const [simDMaterial, setSimDMaterial] = useState<MaterialType>('pet');
  const [simDExtraPerStudent, setSimDExtraPerStudent] = useState<number>(1);

  // Simülasyon E: Karbon Hesaplayıcısı
  const [calcMaterial, setCalcMaterial] = useState<MaterialType>('glass');
  const [calcMode, setCalcMode] = useState<'count' | 'grams'>('count');
  const [calcValue, setCalcValue] = useState<number>(4);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<ImpactSummaryPayload>(`/api/student/impact-summary?period=${period}`, token)
      .then((res) => {
        setData(res);
        if (!simDClassId && (res.my_class?.id || res.classes[0]?.id)) {
          setSimDClassId(res.my_class?.id || res.classes[0].id);
        }
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Karbon verileri yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token, period]);

  const getFactor = (mat: MaterialType): ImpactFactor | null => {
    if (!data) return null;
    const f = data.factors.find(
      (item) => item.material === mat && item.is_approved && item.is_active && item.source_title && item.source_url
    );
    return f || null;
  };

  const getUnitWeightG = (mat: MaterialType): number => {
    if (!data) return mat === 'glass' ? 250 : mat === 'pet' ? 20 : 15;
    return mat === 'pet'
      ? data.weights_config.pet_weight_g
      : mat === 'glass'
        ? data.weights_config.glass_weight_g
        : data.weights_config.metal_weight_g;
  };

  if (loading) return <LoadingSkeleton rows={3} />;
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return null;

  // Simülasyon A hesapları
  const factorA = getFactor(simAMaterial);
  const personalCountA = data.personal_totals[simAMaterial].count;
  const activeCountA = usePersonalCountA ? personalCountA : simACount;
  const weightKgA = (activeCountA * getUnitWeightG(simAMaterial)) / 1000;
  const avoidedKgA = factorA ? weightKgA * factorA.kg_co2e_per_kg : null;
  const virginKgA =
    factorA && factorA.virgin_kg_co2e_per_kg != null ? weightKgA * factorA.virgin_kg_co2e_per_kg : null;
  const recycledProcessKgA =
    factorA && factorA.recycled_process_kg_co2e_per_kg != null
      ? weightKgA * factorA.recycled_process_kg_co2e_per_kg
      : null;

  // Simülasyon B verileri
  const bTotals = simBScope === 'school' ? data.school_totals : data.personal_totals;
  const maxBCount = Math.max(10, bTotals.pet.count, bTotals.glass.count, bTotals.metal.count);

  // Simülasyon C hesapları
  const factorC = getFactor(simCMaterial);
  const horizonWeeks = simCHorizon === 'week' ? 1 : simCHorizon === 'month' ? 4 : 16;
  const simCTotalItems = simCPerWeek * horizonWeeks;
  const simCWeightKg = (simCTotalItems * getUnitWeightG(simCMaterial)) / 1000;
  const simCAvoidedKg = factorC ? simCWeightKg * factorC.kg_co2e_per_kg : null;

  // Simülasyon D hesapları
  const selectedClassD = data.classes.find((c) => c.id === simDClassId) || data.classes[0];
  const factorD = getFactor(simDMaterial);
  const realClassCountD = selectedClassD ? selectedClassD.totals[simDMaterial].count : 0;
  const realClassCo2KgD = selectedClassD ? selectedClassD.totals[simDMaterial].co2e_g / 1000 : 0;
  const whatIfExtraItemsD = selectedClassD ? selectedClassD.student_capacity * simDExtraPerStudent : 0;
  const whatIfExtraWeightKgD = (whatIfExtraItemsD * getUnitWeightG(simDMaterial)) / 1000;
  const whatIfExtraCo2KgD = factorD ? whatIfExtraWeightKgD * factorD.kg_co2e_per_kg : null;

  // Simülasyon E hesapları
  const factorE = getFactor(calcMaterial);
  const calcGrams = calcMode === 'grams' ? Math.max(0, calcValue) : Math.max(0, calcValue) * getUnitWeightG(calcMaterial);
  const calcKg = calcGrams / 1000;
  const calcCo2Kg = factorE ? calcKg * factorE.kg_co2e_per_kg : null;

  return (
    <div className="space-y-8 animate-page-enter">
      {/* Üst Başlık ve Bilimsel Şeffaflık Etiketi */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#178653] mb-1">
            <FlaskConical className="w-4 h-4" />
            Karbon Laboratuvarı · Bu bir tahmindir, doğrudan ölçüm değildir
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#19372A]">
            Geri Dönüşüm Neyi Değiştiriyor?
          </h1>
          <p className="text-sm text-[#718277] mt-1 max-w-2xl">
            Tüm hesaplamalar yalnızca yönetici tarafından kaynağı onaylanmış yaşam döngüsü (LCA)
            katsayıları ile yapılır. Kaynağı tanımlanmamış malzeme için tahmini sayı üretilmez.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE7DE] rounded-xl self-start">
          {(
            [
              { id: 'week', label: 'Bu Hafta' },
              { id: 'month', label: 'Bu Ay' },
              { id: 'term', label: 'Bu Dönem' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                period === p.id ? 'bg-[#178653] text-white' : 'text-[#718277]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* SİMÜLASYON A — Atıkların Yolculuğu */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-[#718277]">Simülasyon A</span>
            <h2 className="font-display text-xl font-bold text-[#19372A]">Atıkların Yolculuğu</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['pet', 'glass', 'metal'] as const).map((mat) => (
              <button
                key={mat}
                type="button"
                onClick={() => setSimAMaterial(mat)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  simAMaterial === mat
                    ? 'bg-[#178653] text-white border-[#178653]'
                    : 'bg-[#F5F8F5] text-[#19372A] border-[#DCE7DE]'
                }`}
              >
                {materialLabel(mat)}
              </button>
            ))}
          </div>
        </div>

        {/* Adet Kontrolü */}
        <div className="bg-[#F5F8F5] border border-[#DCE7DE] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#19372A] mr-1">Senaryo Miktarı:</span>
            {PRESET_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => {
                  setUsePersonalCountA(false);
                  setSimACount(cnt);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold tabular-nums ${
                  !usePersonalCountA && simACount === cnt
                    ? 'bg-[#123E2C] text-white'
                    : 'bg-white border border-[#DCE7DE] text-[#19372A]'
                }`}
              >
                {cnt} adet
              </button>
            ))}
            <button
              type="button"
              onClick={() => setUsePersonalCountA(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold tabular-nums ${
                usePersonalCountA
                  ? 'bg-[#178653] text-white'
                  : 'bg-white border border-[#DCE7DE] text-[#178653]'
              }`}
            >
              Benim Topladığım ({personalCountA} adet)
            </button>
          </div>
          <div className="text-xs font-medium text-[#718277] tabular-nums">
            Tahmini kütle: <strong className="text-[#19372A]">{formatNumberTR(weightKgA, 3)} kg</strong> (parça başı{' '}
            {getUnitWeightG(simAMaterial)} g)
          </div>
        </div>

        {/* İki Karşılaştırmalı Yol Animasyon Sahnesi */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Yol 1: Yeni Ham Madde */}
          <div className="border border-[#DCE7DE] rounded-2xl p-5 bg-[#F5F8F5]/60">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-[#D95757]">Yol 1 · Birincil (Ham) Üretim</span>
              <span className="text-xs text-[#718277] tabular-nums">
                {virginKgA != null ? `${formatNumberTR(virginKgA, 3)} kg CO₂e` : 'Ayrıntılı veri yok'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-4 px-2 bg-white rounded-xl border border-[#DCE7DE]">
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Ham Madde Çıkarımı</div>
                <div className="text-[10px] text-[#718277]">Petrol / Kum / Cevher</div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#D95757] shrink-0" />
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Yüksek Enerjili İşleme</div>
                <div className="text-[10px] text-[#718277]">Rafinasyon &amp; Ergitme</div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#D95757] shrink-0" />
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Yeni Ürün</div>
                <div className="text-[10px] text-[#718277]">Yüksek emisyon</div>
              </div>
            </div>
          </div>

          {/* Yol 2: Geri Dönüşüm */}
          <div className="border border-[#29B56F]/50 rounded-2xl p-5 bg-[#E8F5EC]/50">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-[#178653]">Yol 2 · Geri Dönüştürülmüş Akış</span>
              <span className="text-xs text-[#123E2C] font-semibold tabular-nums">
                {recycledProcessKgA != null
                  ? `${formatNumberTR(recycledProcessKgA, 3)} kg CO₂e`
                  : 'Süreç verisi yok'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-4 px-2 bg-white rounded-xl border border-[#DCE7DE]">
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Ayrı Toplama</div>
                <div className="text-[10px] text-[#718277]">Okul kutusu &amp; taşıma</div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#29B56F] shrink-0" />
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Ayrıştırma &amp; Temizleme</div>
                <div className="text-[10px] text-[#718277]">Kırma / Yıkama</div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#29B56F] shrink-0" />
              <div className="text-center flex-1">
                <div className="text-[11px] font-semibold text-[#19372A]">Yeniden Üretim</div>
                <div className="text-[10px] text-[#718277]">Daha düşük enerji</div>
              </div>
            </div>
          </div>
        </div>

        {/* Sonuç ve Bilimsel Açıklama */}
        {factorA ? (
          <div className="p-4 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-display text-base font-bold text-[#123E2C] tabular-nums">
                Tahmini net önlenen etki: {formatNumberTR(avoidedKgA || 0, 3)} kg CO₂e
              </div>
              <p className="text-xs text-[#19372A]/85 mt-1">
                Geri dönüşüm her zaman sıfır emisyon değildir; toplama, taşıma ve işleme de etki
                oluşturur. Gösterilen değer iki üretim yolu arasındaki tahmini net farktır.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowMethodA((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#DCE7DE] text-xs font-semibold text-[#19372A] shrink-0 whitespace-nowrap"
            >
              Faktör ve Metodoloji
              {showMethodA ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-[#E9A23B]/10 border border-[#E9A23B]/30 flex items-center gap-2.5 text-sm text-[#19372A]">
            <AlertCircle className="w-4 h-4 text-[#E9A23B] shrink-0" />
            Bu malzemenin bilimsel katsayısı henüz yönetici tarafından tanımlanmadı.
          </div>
        )}

        {showMethodA && factorA && (
          <div className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] text-xs space-y-1.5 text-[#19372A]">
            <div>
              <strong>Formül:</strong>{' '}
              <span className="font-mono-tabular">
                (kütle_g / 1000) × {factorA.kg_co2e_per_kg} kg CO₂e/kg = {formatNumberTR(avoidedKgA || 0, 4)} kg CO₂e
              </span>
            </div>
            <div>
              <strong>Kaynak:</strong> {factorA.source_title} ({factorA.year}, {factorA.region})
            </div>
            <div>
              <strong>Sistem Sınırı:</strong> {factorA.methodology}
            </div>
            {factorA.notes && (
              <div>
                <strong>Not:</strong> {factorA.notes}
              </div>
            )}
            <a
              href={factorA.source_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#178653] font-semibold hover:underline"
            >
              Kaynağı İncele <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        )}
      </section>

      {/* SİMÜLASYON B — Okulumuz Ne Kadar Atık Kurtardı? */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-xs font-semibold text-[#718277]">Simülasyon B · Gerçek Veritabanı Verisi</span>
            <h2 className="font-display text-xl font-bold text-[#19372A]">
              Okulumuz Ne Kadar Atık Kurtardı?
            </h2>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#F5F8F5] border border-[#DCE7DE] rounded-xl self-start">
            <button
              type="button"
              onClick={() => setSimBScope('school')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                simBScope === 'school' ? 'bg-[#178653] text-white' : 'text-[#718277]'
              }`}
            >
              <School className="w-3.5 h-3.5" /> Tüm Okul
            </button>
            <button
              type="button"
              onClick={() => setSimBScope('personal')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                simBScope === 'personal' ? 'bg-[#178653] text-white' : 'text-[#718277]'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" /> Kişisel Toplamım
            </button>
          </div>
        </div>

        {/* 3 Renkli Animasyonlu Hazne */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {(['pet', 'glass', 'metal'] as const).map((mat) => {
            const agg = bTotals[mat];
            const fillPct = agg.count === 0 ? 0 : Math.min(100, Math.max(12, Math.round((agg.count / maxBCount) * 100)));
            const color = materialColor(mat);
            return (
              <div key={mat} className="border border-[#DCE7DE] rounded-2xl p-4 bg-[#F5F8F5]/50">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-bold text-[#19372A]">{materialLabel(mat)}</span>
                  <span className="text-xs font-bold tabular-nums" style={{ color }}>
                    {agg.count} adet
                  </span>
                </div>
                <div className="h-32 rounded-xl bg-white border border-[#DCE7DE] relative overflow-hidden flex items-end">
                  <div
                    className="w-full transition-all duration-500 rounded-t-lg"
                    style={{ height: `${fillPct}%`, backgroundColor: color, opacity: 0.85 }}
                  />
                  <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-[#19372A] tabular-nums">
                    {formatWeight(agg.weight_g)}
                  </span>
                </div>
                <div className="mt-2 text-xs text-[#718277] tabular-nums">
                  {agg.hasCo2
                    ? `Tahmini CO₂e: ${formatNumberTR(agg.co2e_g / 1000, 3)} kg`
                    : 'Katsayı veya veri bekleniyor'}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SİMÜLASYON C & D — Yan Yana Senaryolar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Simülasyon C: Bir Kişi, Bir Hafta */}
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-6 space-y-4">
          <div>
            <span className="text-xs font-semibold text-[#7866C6]">
              Simülasyon C · Varsayımsal Senaryo (Gerçekleşmiş veri değildir)
            </span>
            <h2 className="font-display text-lg font-bold text-[#19372A]">Bir Kişi, Bir Hafta</h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {(['pet', 'glass', 'metal'] as const).map((mat) => (
              <button
                key={mat}
                type="button"
                onClick={() => setSimCMaterial(mat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  simCMaterial === mat
                    ? 'bg-[#178653] text-white border-[#178653]'
                    : 'bg-[#F5F8F5] text-[#19372A] border-[#DCE7DE]'
                }`}
              >
                {materialLabel(mat)}
              </button>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
              <span>Haftalık hedef</span>
              <span className="tabular-nums text-[#178653]">{simCPerWeek} adet / hafta</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              value={simCPerWeek}
              onChange={(e) => setSimCPerWeek(Number(e.target.value))}
              aria-label="Haftalık atık adedi"
              className="w-full accent-[#178653]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F5F8F5] border border-[#DCE7DE] rounded-xl w-fit">
            {(
              [
                { id: 'week', label: '1 Hafta' },
                { id: 'month', label: '1 Ay (4 hf)' },
                { id: 'term', label: '1 Dönem (16 hf)' },
              ] as const
            ).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setSimCHorizon(h.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  simCHorizon === h.id ? 'bg-[#123E2C] text-white' : 'text-[#718277]'
                }`}
              >
                {h.label}
              </button>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-1">
            <div className="text-sm font-bold text-[#19372A] tabular-nums">
              {simCTotalItems} adet {materialLabel(simCMaterial)} ({formatNumberTR(simCWeightKg, 2)} kg)
            </div>
            <div className="text-xs text-[#718277] tabular-nums">
              {factorC
                ? `Tahmini önlenebilecek CO₂e: ${formatNumberTR(simCAvoidedKg || 0, 3)} kg CO₂e`
                : 'Bu malzemenin bilimsel katsayısı henüz yönetici tarafından tanımlanmadı.'}
            </div>
          </div>
        </section>

        {/* Simülasyon D: Sınıfımızın Ortak Etkisi */}
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-6 space-y-4">
          <div>
            <span className="text-xs font-semibold text-[#7866C6]">
              Simülasyon D · Gerçek Sınıf Verisi vs. Ortak Hedef Senaryosu
            </span>
            <h2 className="font-display text-lg font-bold text-[#19372A]">Sınıfımızın Ortak Etkisi</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="simd-class" className="block text-xs font-semibold mb-1">
                Sınıf Seçimi
              </label>
              <select
                id="simd-class"
                value={simDClassId}
                onChange={(e) => setSimDClassId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-xs font-semibold"
              >
                {data.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.student_capacity} öğrenci)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="simd-mat" className="block text-xs font-semibold mb-1">
                Malzeme
              </label>
              <select
                id="simd-mat"
                value={simDMaterial}
                onChange={(e) => setSimDMaterial(e.target.value as MaterialType)}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-xs font-semibold"
              >
                <option value="pet">PET Şişe</option>
                <option value="glass">Cam</option>
                <option value="metal">Metal Kutu</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs font-semibold mb-1">
              <span>Her öğrenci ekstra kaç adet getirseydi?</span>
              <span className="tabular-nums text-[#178653]">+{simDExtraPerStudent} adet/öğrenci</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              value={simDExtraPerStudent}
              onChange={(e) => setSimDExtraPerStudent(Number(e.target.value))}
              aria-label="Öğrenci başı ekstra adet"
              className="w-full accent-[#178653]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/30">
              <div className="text-[11px] font-semibold text-[#123E2C] flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> Doğrulanmış Gerçek Toplam
              </div>
              <div className="font-display text-lg font-bold text-[#123E2C] mt-1 tabular-nums">
                {realClassCountD} adet
              </div>
              <div className="text-xs text-[#19372A]/80 tabular-nums">
                {formatNumberTR(realClassCo2KgD, 3)} kg CO₂e
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
              <div className="text-[11px] font-semibold text-[#7866C6]">
                Varsayımsal Ek Katkı
              </div>
              <div className="font-display text-lg font-bold text-[#19372A] mt-1 tabular-nums">
                +{whatIfExtraItemsD} adet
              </div>
              <div className="text-xs text-[#718277] tabular-nums">
                {factorD
                  ? `+${formatNumberTR(whatIfExtraCo2KgD || 0, 3)} kg CO₂e (senaryo)`
                  : 'Katsayı tanımlı değil'}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* SİMÜLASYON E — Karbon Hesaplayıcısı */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Calculator className="w-5 h-5 text-[#178653]" />
          <div>
            <span className="text-xs font-semibold text-[#718277]">Simülasyon E</span>
            <h2 className="font-display text-xl font-bold text-[#19372A]">Karbon Hesaplayıcısı</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="calc-mat" className="block text-xs font-semibold mb-1.5">
              Malzeme
            </label>
            <select
              id="calc-mat"
              value={calcMaterial}
              onChange={(e) => setCalcMaterial(e.target.value as MaterialType)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              <option value="pet">PET Şişe</option>
              <option value="glass">Cam Şişe / Kavanoz</option>
              <option value="metal">Metal Kutu</option>
            </select>
          </div>

          <div>
            <label htmlFor="calc-mode" className="block text-xs font-semibold mb-1.5">
              Girdi Türü
            </label>
            <select
              id="calc-mode"
              value={calcMode}
              onChange={(e) => setCalcMode(e.target.value as 'count' | 'grams')}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              <option value="count">Parça Sayısı (estimated_per_item)</option>
              <option value="grams">Gram Miktarı (g)</option>
            </select>
          </div>

          <div>
            <label htmlFor="calc-val" className="block text-xs font-semibold mb-1.5">
              {calcMode === 'count' ? 'Adet' : 'Ağırlık (gram)'}
            </label>
            <input
              id="calc-val"
              type="number"
              min={0}
              max={100000}
              value={calcValue}
              onChange={(e) => setCalcValue(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
            />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <div className="text-xs text-[#718277]">Hesaplanan Kütle</div>
              <div className="font-display text-lg font-bold text-[#19372A] tabular-nums">
                {formatWeight(calcGrams)} ({formatNumberTR(calcKg, 4)} kg)
              </div>
              <div className="text-[11px] text-[#718277]">
                Yöntem: {calcMode === 'count' ? 'estimated_per_item (varsayım)' : 'kullanıcı gram girişi'}
              </div>
            </div>

            <div>
              <div className="text-xs text-[#718277]">Tahmini Önlenen CO₂e</div>
              <div className="font-display text-lg font-bold text-[#178653] tabular-nums">
                {calcCo2Kg != null ? `${formatNumberTR(calcCo2Kg, 4)} kg CO₂e` : 'Tanımlı değil'}
              </div>
              <div className="text-[11px] text-[#718277]">Bu bir tahmindir, doğrudan ölçüm değildir</div>
            </div>

            <div>
              <div className="text-xs text-[#718277]">Kullanılan Katsayı</div>
              <div className="font-display text-sm font-bold text-[#19372A] tabular-nums">
                {factorE ? `${factorE.kg_co2e_per_kg} kg CO₂e / kg` : 'Tanımlanmadı'}
              </div>
              <div className="text-[11px] text-[#718277]">
                {factorE ? `${factorE.source_title} (${factorE.year})` : 'Yönetici onayı bekleniyor'}
              </div>
            </div>
          </div>

          {factorE ? (
            <p className="text-xs text-[#718277] pt-2 border-t border-[#DCE7DE] flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#178653]" />
              <span>
                Belirsizlik ve sınır notu: {factorE.methodology} {factorE.notes}
              </span>
            </p>
          ) : (
            <p className="text-xs text-[#D95757] pt-2 border-t border-[#DCE7DE]">
              Bu malzemenin bilimsel katsayısı henüz yönetici tarafından tanımlanmadı.
            </p>
          )}
        </div>
      </section>
    </div>
  );
};
