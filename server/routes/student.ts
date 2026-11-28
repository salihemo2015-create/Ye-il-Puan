import { Router } from 'express';
import { z } from 'zod';
import { requireStudent, type AuthedRequest } from '../middleware/auth';
import { getStore } from '../services/db';

export const studentRouter = Router();

studentRouter.use(requireStudent);

studentRouter.get('/me', async (req: AuthedRequest, res) => {
  const userId = req.student!.id;
  const store = getStore();
  const cards = await store.getStudentRfidCards(userId);
  const balance = await store.getLedgerBalance(userId);
  res.json({
    profile: req.student,
    rfid: cards[0] || null,
    balance,
  });
});

studentRouter.get('/dashboard', async (req: AuthedRequest, res) => {
  try {
    const data = await getStore().getStudentDashboard(req.student!.id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'DASHBOARD_ERROR', message: err instanceof Error ? err.message : 'Veri yüklenemedi.' });
  }
});

studentRouter.get('/history', async (req: AuthedRequest, res) => {
  try {
    const data = await getStore().getStudentHistory(req.student!.id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'HISTORY_ERROR', message: err instanceof Error ? err.message : 'Geçmiş yüklenemedi.' });
  }
});

studentRouter.get('/badges', async (req: AuthedRequest, res) => {
  try {
    const badges = await getStore().getStudentBadges(req.student!.id);
    res.json({ badges });
  } catch (err) {
    res.status(500).json({ error: 'BADGES_ERROR', message: err instanceof Error ? err.message : 'Rozetler yüklenemedi.' });
  }
});

studentRouter.get('/missions', async (req: AuthedRequest, res) => {
  try {
    const missions = await getStore().getStudentMissions(req.student!.id);
    res.json({ missions });
  } catch (err) {
    res.status(500).json({ error: 'MISSIONS_ERROR', message: err instanceof Error ? err.message : 'Görevler yüklenemedi.' });
  }
});

studentRouter.get('/rewards', async (req: AuthedRequest, res) => {
  try {
    const data = await getStore().getStudentRewards(req.student!.id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'REWARDS_ERROR', message: err instanceof Error ? err.message : 'Ödüller yüklenemedi.' });
  }
});

studentRouter.post('/rewards/:id/redeem', async (req: AuthedRequest, res) => {
  try {
    const result = await getStore().redeemReward(req.student!.id, req.params.id);
    res.status(201).json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'REDEEM_FAILED';
    if (code === 'INSUFFICIENT_POINTS') {
      res.status(400).json({ error: code, message: 'Bu ödül için kullanılabilir puan bakiyeniz yetersiz.' });
      return;
    }
    if (code === 'OUT_OF_STOCK') {
      res.status(409).json({ error: code, message: 'Bu ödülün stoğu tükenmiş.' });
      return;
    }
    if (code === 'REWARD_NOT_FOUND') {
      res.status(404).json({ error: code, message: 'Ödül bulunamadı veya aktif değil.' });
      return;
    }
    res.status(500).json({ error: 'REDEEM_ERROR', message: code });
  }
});

studentRouter.get('/class-ranking', async (req: AuthedRequest, res) => {
  const periodRaw = String(req.query.period || 'monthly');
  const period = periodRaw === 'weekly' || periodRaw === 'yearly' ? periodRaw : 'monthly';
  try {
    const data = await getStore().getClassRankings(period);
    res.json({ ...data, my_class_id: req.student!.class_id });
  } catch (err) {
    res.status(500).json({ error: 'RANKING_ERROR', message: err instanceof Error ? err.message : 'Sıralama yüklenemedi.' });
  }
});

studentRouter.get('/impact-summary', async (req: AuthedRequest, res) => {
  const periodRaw = String(req.query.period || 'month');
  const period = periodRaw === 'week' || periodRaw === 'term' ? periodRaw : 'month';
  try {
    const data = await getStore().getImpactSummary(req.student!.id, period);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'IMPACT_ERROR', message: err instanceof Error ? err.message : 'Karbon verileri yüklenemedi.' });
  }
});

studentRouter.post('/rfid-resubmit', async (req: AuthedRequest, res) => {
  const parsed = z.object({ uidRaw: z.string().trim().min(4).max(64) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir RFID UID girin.' });
    return;
  }
  try {
    const card = await getStore().resubmitStudentRfid(req.student!.id, parsed.data.uidRaw);
    res.status(201).json({ card });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'RFID_ERROR';
    if (code === 'UID_EXISTS') {
      res.status(409).json({ error: code, message: 'Bu RFID UID kodu başka bir kayıtla eşleşmiş.' });
      return;
    }
    if (code === 'ACTIVE_CARD_EXISTS') {
      res.status(409).json({ error: code, message: 'Zaten onaylı veya onay bekleyen bir kartınız var.' });
      return;
    }
    res.status(400).json({ error: code, message: 'Kart yeniden başvurusu başarısız.' });
  }
});
