# Referencias de diseño del módulo de bandeja

**Qué es este documento.** T45 pide «registrar qué se adapta, reimplementa o descarta». Esto
registra la parte de **reimplementación**: de dónde vienen las ideas del módulo de bandeja,
aunque no se haya copiado código.

**No es un aviso de licencia.** No lo es porque no hay código de terceros en el repositorio;
ver §4. Es un registro de honestidad intelectual.

---

## 1. Qué se copió: nada

No se portó ningún fichero, componente ni fragmento de Deskcomm, Chatwoot ni
`chat-ui-kit-react`. No se abrieron sus repositorios durante la implementación.

Lo que existe en `lib/inbox/`, `components/inbox/`, `hooks/inbox/` y
`app/api/inbox/` se escribió contra los contratos de IAEVA: `WhatsAppConversation`,
`Membership`, la outbox de T15 y el control de bot de T37.

## 2. Qué se reimplementó, y de dónde viene la idea

Sería deshonesto decir que estas ideas nacieron aquí. **El patrón de bandeja de agentes con
traspaso humano es un género de producto establecido**, y Chatwoot es una de sus
implementaciones más conocidas en software libre. El vocabulario que usa este módulo es el
de ese género:

| Concepto en IAEVA | De dónde viene |
|---|---|
| Ceder el control del bot a una persona y devolverlo | Patrón *AgentBot / handoff* de Chatwoot, descrito en su documentación pública |
| Estados separados `requested → assigned → accepted → resolved` | Mismo patrón. Ya estaba en T37 de este plan, anterior a este trabajo |
| Notas privadas en tabla separada de los mensajes | Común a Chatwoot, Intercom, Front y Zendesk |
| Cursor de lectura por agente, distinto de «leído» del cliente | Común al género |
| Tres columnas: lista / conversación / contexto | Común al género; **el plan de IAEVA ya lo especificaba** en `10-CHAT-EN-VIVO.md` §2 |
| Filtros por estado de atención | Lo especifica el mismo documento del plan |

Buena parte de lo anterior **venía ya escrito en el plan** (`10-CHAT-EN-VIVO.md`), que a su
vez cita a Chatwoot como referencia funcional. Implementar el plan es, indirectamente,
implementar una descripción inspirada en ese producto.

## 3. Qué se descartó, y por qué

| Candidato | Decisión | Motivo |
|---|---|---|
| **Chatwoot como servicio** | Descartado | Añade otro servicio, otra identidad, otro almacenamiento y otra sincronización. El plan ya lo descarta y exige un ADR aparte si se reconsidera |
| **Portar componentes de Deskcomm** | Descartado | Portar exige auditar la licencia de **cada import transitivo** de cada fichero. Reimplementar salió más rápido que auditar |
| **`chat-ui-kit-react`** | Descartado | No aporta backend, permisos ni handoff, y habría que verificar compatibilidad con React 19 |
| **Whaticket / whatsninja** | Descartado | Usa `whatsapp-web.js`: transporte no oficial, fuera del alcance, y con restricciones de uso comercial |

## 4. Por qué no hay `THIRD_PARTY_NOTICES.md`

Porque no hay código de terceros que licenciar.

**Las ideas no están cubiertas por copyright; la expresión concreta sí.** Reimplementar el
patrón de traspaso a partir de su descripción no genera obligación de licencia. Copiar
`InboxLayout.tsx` de Deskcomm sí la habría generado, y por eso no se hizo.

Si en el futuro se porta cualquier fichero, **hay que crear ese documento** con origen,
commit exacto, licencia y cambios aplicados, antes de confirmarlo.

## 5. Nota sobre una redacción anterior

La primera versión de `STATUS.md` decía «no se copió nada» y lo dejaba ahí. Era cierto pero
incompleto: daba a entender que el diseño no debía nada a nadie, cuando el propio plan cita
a Chatwoot como referencia funcional y el patrón es reconocible.

El plan pide exactamente esto: *«si solo se reimplementa la idea, documentar la referencia
sin afirmar copia inexistente»*. Se cumplía la segunda mitad y no la primera. Este documento
corrige esa omisión.

## 6. Marcas

No se usan las marcas WhatsApp, Meta, Chatwoot ni Deskcomm en la interfaz ni en material
comercial más allá de la mención funcional necesaria («WhatsApp» como canal, que es
descriptivo y está sujeto a las normas de marca de Meta para integradores).
