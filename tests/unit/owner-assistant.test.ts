import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/database', () => ({ db: {} }));
import { actionHash, isOwnerPhone } from '@/lib/owner-assistant/agent';

describe('isOwnerPhone', () => {
  it('compara solo cifras: +1 809… guardado frente a 1809… de Meta', () => {
    expect(isOwnerPhone('+1 (809) 555-0100', '18095550100')).toBe(true);
    expect(isOwnerPhone('+34 600 111 222', '34600111222')).toBe(true);
  });
  it('no confunde números distintos ni acepta vacíos', () => {
    expect(isOwnerPhone('+18095550100', '18095550101')).toBe(false);
    expect(isOwnerPhone(null, '18095550100')).toBe(false);
    expect(isOwnerPhone('', '')).toBe(false);
  });
});

describe('actionHash', () => {
  it('ignora `confirmado` y el orden de las claves', () => {
    const a = actionHash('mover_cita', { citaId: 'x', fecha: '2026-12-20', hora: '10:00', confirmado: false });
    const b = actionHash('mover_cita', { hora: '10:00', fecha: '2026-12-20', citaId: 'x', confirmado: true });
    expect(a).toBe(b);
  });
  it('cambia si cambia cualquier dato: no se confirma una acción distinta a la enseñada', () => {
    const a = actionHash('mover_cita', { citaId: 'x', fecha: '2026-12-20', hora: '10:00' });
    expect(actionHash('mover_cita', { citaId: 'x', fecha: '2026-12-20', hora: '11:00' })).not.toBe(a);
    expect(actionHash('cancelar_cita', { citaId: 'x', fecha: '2026-12-20', hora: '10:00' })).not.toBe(a);
  });
});
