/** Lectura y cambios del interruptor del motor (fila única `global`), con registro de eventos. */
import { prisma } from '@/lib/db';
import type { ProspectingMode, ProspectingSettings } from './control';

export type ControlState = ProspectingSettings & {
  mode: ProspectingMode;
  modeReason: string | null;
  updatedBy: string | null;
  updatedAt: Date;
};

export async function getControl(): Promise<ControlState> {
  const c = await prisma.prospectingControl.upsert({ where: { id: 'global' }, create: { id: 'global' }, update: {} });
  return {
    mode: c.mode, modeReason: c.modeReason, updatedBy: c.updatedBy, updatedAt: c.updatedAt,
    // España nunca, aunque alguien la meta a mano en la base.
    countries: c.countries.map((x) => x.toUpperCase()).filter((x) => x !== 'ES'),
    monthlyBudgetUsd: c.monthlyBudgetUsd, dailyCapMax: c.dailyCapMax, trialActivationEnabled: c.trialActivationEnabled,
  };
}

export async function logEvent(type: string, detail: string | null, actor: string | null = 'sistema'): Promise<void> {
  await prisma.prospectEvent.create({ data: { type, detail: detail?.slice(0, 1000) ?? null, actor } });
}

const MODE_LABEL: Record<ProspectingMode, string> = { ON: 'encendido', PAUSED: 'en pausa', OFF: 'apagado' };

export async function setMode(mode: ProspectingMode, actor: string, reason?: string): Promise<void> {
  const prev = await getControl();
  if (prev.mode === mode && (reason ?? null) === prev.modeReason) return;
  await prisma.prospectingControl.update({ where: { id: 'global' }, data: { mode, modeReason: reason ?? null, updatedBy: actor } });
  await logEvent('mode', `${MODE_LABEL[prev.mode]} → ${MODE_LABEL[mode]}${reason ? ` (${reason})` : ''}`, actor);
}

export async function updateSettings(s: ProspectingSettings, actor: string): Promise<void> {
  const prev = await getControl();
  await prisma.prospectingControl.update({ where: { id: 'global' }, data: { ...s, updatedBy: actor } });
  const changes: string[] = [];
  if (prev.countries.join(',') !== s.countries.join(',')) changes.push(`países ${s.countries.join(', ') || 'ninguno'}`);
  if (prev.monthlyBudgetUsd !== s.monthlyBudgetUsd) changes.push(`tope mensual ${s.monthlyBudgetUsd} USD`);
  if (prev.dailyCapMax !== s.dailyCapMax) changes.push(`tope diario ${s.dailyCapMax}`);
  if (prev.trialActivationEnabled !== s.trialActivationEnabled) changes.push(`emails de activación ${s.trialActivationEnabled ? 'sí' : 'no'}`);
  if (changes.length) await logEvent('settings', changes.join(' · '), actor);
}

/** Pausa automática del motor (rebotes o quejas). Solo si estaba encendido. */
export async function autoPause(reason: 'bounces' | 'complaints', stats: { sent: number; bounced: number; complained: number }): Promise<void> {
  const c = await getControl();
  if (c.mode !== 'ON') return;
  const why = reason === 'bounces' ? 'rebotes' : 'quejas';
  await setMode('PAUSED', 'sistema', `pausa automática por ${why}: ${stats.bounced} rebotes y ${stats.complained} quejas de ${stats.sent} enviados en 24 h`);
}

/** Registra un evento como mucho una vez por mes (p. ej., tope de gasto alcanzado). */
export async function logMonthlyOnce(type: string, detail: string, now: Date): Promise<void> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const exists = await prisma.prospectEvent.findFirst({ where: { type, createdAt: { gte: start } }, select: { id: true } });
  if (!exists) await logEvent(type, detail);
}
