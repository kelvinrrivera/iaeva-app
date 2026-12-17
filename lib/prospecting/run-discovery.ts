/** Una ejecución del descubrimiento con registro en CronRun. La usan el cron y el panel. */
import { startCronRun, finishCronRun } from '@/lib/cron-run';
import { logMonthlyOnce, type ControlState } from './control-store';
import { runDiscoveryCycle } from './discover';
import { realDiscoveryDeps } from './discover-deps';

/** También lo usa el botón «Buscar clínicas ahora» del panel. */
export async function runDiscovery(control: ControlState) {
  const now = new Date();
  const runId = await startCronRun('prospect-discover');
  try {
    const result = await runDiscoveryCycle(now, realDiscoveryDeps(control));
    if (result.skippedBudget) {
      await logMonthlyOnce('budget', `Tope de ${control.monthlyBudgetUsd} USD alcanzado: descubrimiento parado hasta el día 1`, now);
    }
    await finishCronRun(runId, { status: 'success', itemsSent: result.added, details: { ...result } });
    return { ok: true, ...result };
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    await finishCronRun(runId, { status: 'failed', itemsErrors: 1, errorMessage: mensaje });
    return { ok: false, error: 'prospect_discover_failed' };
  }
}
