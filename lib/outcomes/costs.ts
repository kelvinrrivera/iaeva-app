/**
 * Coste variable por evento (T42).
 *
 * Resuelve el último hueco de T42: **nada llamaba a `attachCost`**, así que todo periodo
 * salía con `costComplete: false` y el coste por atención no se podía calcular. Correcto
 * por diseño —un coste desconocido no es cero— pero inútil para decidir.
 *
 * ## Estos números son estimaciones declaradas, no facturas
 *
 * Meta factura por **conversación de 24 horas**, no por mensaje, y la factura llega
 * después. Imputar el coste real exigiría conciliar con la facturación de Meta, que es
 * trabajo de T34 y depende de tener una cuenta facturando.
 *
 * Lo que hay aquí es un coste unitario declarado, visible y ajustable. La alternativa
 * —dejarlo todo en `null`— significa que la clínica nunca ve un coste por atención, y la
 * otra alternativa —sumar cero— lo haría parecer gratis. Una estimación que se puede
 * revisar es mejor que ambas.
 *
 * **Se documenta como estimación en el informe.** El panel debe decirlo; afirmar que es
 * el coste real sería inventar precisión que no tenemos.
 */

/**
 * Coste de una conversación iniciada por la clínica, en unidades menores de USD.
 *
 * Referencia: tarifa de utilidad de Meta para República Dominicana, ~0,012 USD por
 * conversación de 24 h (tarifas de 2026). En centavos de dólar: 1,2 → se redondea a 1
 * porque las unidades menores son enteras.
 *
 * Deliberadamente conservador por lo bajo: un coste subestimado hace que el coste por
 * atención parezca menor, y esa cifra decide renovaciones. Por eso el informe lo marca
 * como estimación en vez de presentarlo como medido.
 */
export const OFFICIAL_MESSAGE_COST_MINOR = 2;

/**
 * Coste de transcribir una nota de voz, en unidades menores de USD.
 *
 * Deepgram factura por minuto. Un audio de agenda rara vez pasa de un minuto, así que se
 * imputa el mínimo por transcripción.
 */
export const TRANSCRIPTION_COST_MINOR = 1;

/**
 * Coste de un turno del asistente, en unidades menores de USD.
 *
 * Un turno típico son unos pocos miles de tokens de entrada y unos cientos de salida.
 * Igual que arriba: es una estimación declarada, no una medición por llamada.
 */
export const AGENT_TURN_COST_MINOR = 1;

/**
 * Qué representan estos costes, para que el informe lo diga.
 *
 * El plan exige distinguir lo medido de lo estimado. Esta constante viaja con las
 * métricas para que la interfaz no tenga que recordarlo.
 */
export const COST_BASIS = 'estimated' as const;

export interface CostNote {
  basis: typeof COST_BASIS;
  /** Explicación para la persona que mira el panel. */
  note: string;
}

/**
 * Nota para acompañar cualquier cifra de coste.
 *
 * Se devuelve texto y no un identificador porque quien lo muestra no debería tener que
 * decidir cómo explicarlo: una cifra de coste sin esta advertencia se lee como factura.
 */
export function costNote(): CostNote {
  return {
    basis: COST_BASIS,
    note:
      'Coste estimado a partir de tarifas unitarias declaradas, no conciliado con la ' +
      'facturación de Meta. Sirve para comparar periodos entre sí, no como importe exacto.',
  };
}
