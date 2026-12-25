import { describe, it, expect } from 'vitest';
import { deliveryFailure } from '@/lib/whatsapp/delivery-failure';

describe('motivo de un envío fallido', () => {
  it('conserva el código y el motivo, y nunca el teléfono', () => {
    const r = deliveryFailure({
      id: 'wamid.1', status: 'failed', recipient_id: '33600000000',
      errors: [{ code: 131042, title: 'Business eligibility payment issue', error_data: { details: 'Message to +33600000000 failed' } }],
    });
    expect(r).toEqual({ messageId: 'wamid.1', code: 131042, reason: 'Business eligibility payment issue: Message to [número] failed' });
  });
  it('ignora los recibos que no son fallos y aguanta un fallo sin detalle', () => {
    expect(deliveryFailure({ id: 'a', status: 'delivered' })).toBeNull();
    expect(deliveryFailure({ id: 'a', status: 'failed' })).toEqual({ messageId: 'a', code: null, reason: 'sin motivo' });
  });
});
