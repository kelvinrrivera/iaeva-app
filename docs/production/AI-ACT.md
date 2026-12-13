# IAEVA y el Reglamento de IA (UE) 2024/1689

Revisión del 2026-12-13. No es un dictamen jurídico: falta la revisión de un abogado (ver D-15).

## Calendario aplicable

El calendario tiene en cuenta el Ómnibus Digital (Reglamento (UE) 2026/1744, en vigor desde el 27 de julio de 2026).

| Obligación | Desde |
|---|---|
| Prácticas prohibidas (art. 5) y alfabetización en IA (art. 4) | 2 feb 2025 |
| Transparencia (art. 50) | 2 ago 2026 |
| Marcado de contenido sintético (art. 50.2) en sistemas ya comercializados | 2 dic 2026 |
| Alto riesgo del anexo III | 2 dic 2027 |
| Alto riesgo del anexo I (p. ej. productos sanitarios) | 2 ago 2028 |

España: la AESIA supervisa. El proyecto de Ley Orgánica para el buen uso y la gobernanza de la IA (mayo de 2026) sigue en el Congreso; fija sanciones, pero no amplía las obligaciones de IAEVA.

## Papel de IAEVA

- **Proveedor** del sistema «asistente de WhatsApp para clínicas»: lo comercializa con su nombre.
- **Responsables del despliegue**: las clínicas.
- **No es proveedor de un modelo de uso general.** Usa OpenAI por API. OpenAI asume sus obligaciones como proveedor del modelo; IAEVA asume las suyas como proveedor del sistema.

## Clasificación: riesgo limitado (art. 50), no alto riesgo

La finalidad prevista es administrativa: dar citas, horarios y precios. El sistema no hace nada de lo siguiente:

- **No diagnostica, no trata ni prioriza pacientes.** Por eso no es un producto sanitario (MDR / MDCG 2019-11) ni cae en el anexo I.
- **No es triaje de urgencias** (anexo III, punto 5.d). Ante señales de urgencia no clasifica ni prioriza: corta el turno, da el número oficial de emergencias del país y avisa a una persona del equipo (lib/ai/policy.ts).
- **No reconoce emociones.** La escalada por «queja» se basa en el texto, no en datos biométricos, y las notas de voz solo se transcriben.
- **No genera voz.** La síntesis de voz (TTS) está desactivada (lib/audio/tts.ts) y no hay ningún mercado con `tts`.

**Condiciones que hay que mantener.** Si alguna cambia, hay que reclasificar el sistema antes de publicar:

- no ordenar pacientes por gravedad;
- no sugerir diagnósticos ni tratamientos;
- no activar la voz sintética sin marcado;
- no inferir emociones a partir de la voz.

## Medidas en el código

- **Art. 50.1, aviso de IA.** El aviso se aplica fuera del modelo, en `lib/whatsapp/agent/run.ts`:
  - el primer mensaje, y el primero tras 30 días sin hablar, dice que es una IA y cómo hablar con una persona;
  - la pregunta «¿eres una persona?» tiene siempre una respuesta fija;
  - la personalidad de la clínica no puede pedir que se oculte (`checkPersonalityText`, al guardar).
- **Supervisión humana.** El equipo puede tomar el control desde la bandeja. La IA escala a una persona ante urgencias, consultas clínicas o una petición del paciente.
- **Restricciones clínicas fuera del prompt.** Ver `lib/ai/policy.ts`.

## Pendiente

1. **Revisión jurídica** de esta clasificación.
2. **Art. 50.2 (texto sintético).** WhatsApp solo transporta texto plano, así que no admite un marcado legible por máquina. Hay que documentar con el abogado que el aviso del 50.1 y la limitación técnica cubren la obligación en la medida en que es «técnicamente viable».
3. **Art. 4, alfabetización:**
   - formación breve y registrada para el equipo de IAEVA;
   - material para las clínicas: qué hace el asistente y qué no, y cuándo intervenir.
4. Informar a las clínicas de sus obligaciones como responsables del despliegue (contrato / términos).
