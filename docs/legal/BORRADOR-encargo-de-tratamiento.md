# Contrato de encargo de tratamiento de datos (borrador)

> **Borrador sin validez. No firmar ni enviar a clínicas todavía.** Debe revisarlo una
> persona abogada con experiencia en protección de datos sanitarios. Está pensado para
> clínicas de España (artículo 28 del RGPD). Lo que va entre [corchetes] está sin decidir o
> sin comprobar; la lista completa está al final.

## 1. Partes

- **Responsable:** [nombre de la clínica], con [NIF] y domicilio en [dirección] («la clínica»).
- **Encargado:** Rivera Digital Media S.R.L., RNC 014-0016893-4, Santo Domingo, República
  Dominicana («IAEVA») [confirmar que es también quien cobra la suscripción].
- **Representante de IAEVA en la Unión Europea** (artículo 27 del RGPD): [determinar si hace
  falta y nombrarlo].

## 2. Qué se encarga

| | |
|---|---|
| **Objeto** | Atender a los pacientes por WhatsApp y gestionar las citas de la clínica con la plataforma IAEVA |
| **Duración** | La de la suscripción, más el plazo de devolución y borrado de la cláusula 10 |
| **Operaciones** | Recoger, guardar, consultar, transcribir notas de voz, generar respuestas con inteligencia artificial, enviar mensajes, sincronizar con el calendario de la clínica si lo conecta, exportar y borrar |
| **Personas afectadas** | Pacientes y personas que escriben a la clínica; equipo de la clínica |
| **Datos** | Nombre, teléfono, correo, citas y servicio, mensajes y notas de voz |
| **Datos de salud** | El servicio reservado y lo que cuente el paciente en un mensaje pueden revelar datos de salud (artículo 9 del RGPD). IAEVA no es una historia clínica y la clínica no debe usarla como tal |

## 3. Instrucciones

IAEVA trata los datos solo para prestar el servicio y según las instrucciones documentadas de
la clínica: este contrato, la configuración que elija en la plataforma y lo que pida por
escrito. Si cree que una instrucción incumple la ley, avisa a la clínica antes de aplicarla.

IAEVA no usa los datos de los pacientes para fines propios, no los vende y no entrena con
ellos modelos de inteligencia artificial [confirmar también en el contrato de cada proveedor].

## 4. Confidencialidad

Solo accede a los datos quien lo necesita para prestar o mantener el servicio, y con un deber
de confidencialidad por escrito que sigue vigente al terminar su relación con IAEVA.

## 5. Seguridad

IAEVA aplica como mínimo estas medidas:

- conexiones cifradas y cifrado de las claves de acceso a servicios conectados;
- separación de los datos de cada clínica;
- permisos según el papel de cada persona en el equipo;
- teléfonos ocultos y contenido de los mensajes fuera de los registros técnicos;
- detección de urgencias y consultas clínicas, que pasan a una persona;
- registro de los accesos y cambios sensibles [concretar cuáles];
- copias de seguridad [frecuencia, conservación y última prueba de recuperación].

## 6. Otros proveedores que intervienen

La clínica autoriza a IAEVA a usar los proveedores de esta tabla. IAEVA les exige por contrato
las mismas obligaciones y responde ante la clínica de su cumplimiento. Avisará de cualquier
alta o cambio con [30] días de antelación, y la clínica podrá oponerse.

| Proveedor | Para qué | Datos que recibe | Lugar y garantía de transferencia |
|---|---|---|---|
| Supabase | Base de datos y acceso | Todos | [Irlanda; confirmar en el panel] |
| Vercel | Alojamiento de la aplicación | Los que pasan por la aplicación | [comprobar] |
| Meta (WhatsApp) | Mensajería | Teléfono, mensajes y audio | [comprobar] |
| OpenAI | Respuestas del asistente | Mensajes y datos de la clínica | [comprobar] |
| Deepgram | Transcripción de voz | Notas de voz | [comprobar; por defecto, Estados Unidos] |
| Google Calendar | Solo si la clínica lo conecta | Citas con nombre, teléfono, servicio y notas | [comprobar] |
| Twilio | Envío alternativo y códigos de acceso | Teléfono y mensajes | [comprobar si sigue en uso] |

## 7. Transferencias fuera del Espacio Económico Europeo

IAEVA está en la República Dominicana, por lo que su propio acceso a los datos es una
transferencia internacional. Se ampara en [cláusulas contractuales tipo de la Comisión Europea,
módulo 2, con su evaluación de impacto], que se adjuntan como anexo. Las de sus proveedores
constan en la tabla anterior.

## 8. Derechos de los pacientes

Si un paciente ejerce sus derechos ante IAEVA, IAEVA lo traslada a la clínica en [2] días
laborables y no responde por su cuenta. La plataforma permite a la clínica exportar y borrar
los datos de una persona.

## 9. Brechas de seguridad

IAEVA avisa a la clínica sin dilación indebida, y como máximo en [24] horas desde que conoce una
brecha que afecte a sus datos. Incluirá qué ha pasado, a cuántas personas y datos afecta, las
consecuencias probables y las medidas tomadas. IAEVA ayuda a la clínica a notificarla a la
autoridad y a los pacientes.

## 10. Conservación y final del servicio

| Datos | Plazo |
|---|---|
| Notas de voz | Se borran tras transcribirlas; como máximo, 24 horas |
| Mensajes | [30 días; plazo técnico propuesto, sin confirmar] |
| Citas y fichas | Mientras dure el servicio [confirmar] |

Al terminar, la clínica elige entre recibir sus datos en un formato habitual o que se borren.
IAEVA borra las copias en un máximo de 30 días, salvo las que la ley obligue a conservar, que
quedan bloqueadas.

## 11. Ayuda y comprobaciones

IAEVA ayuda a la clínica con las evaluaciones de impacto y las consultas a la autoridad. Le
facilita la información necesaria para demostrar que cumple y permite auditorías con un aviso
previo de [30] días.

## 12. Obligaciones de la clínica

La clínica informa a sus pacientes de este tratamiento, cuenta con una base legal para él, da
acceso solo a quien lo necesita y no introduce información clínica que el servicio no requiera.

## 13. Responsabilidad y ley aplicable

[Decidir. Los términos actuales limitan la responsabilidad a tres meses de cuota y remiten a los
tribunales de Santo Domingo; revisar si eso es válido y aceptable para una clínica española.]

---

## Pendiente antes de poder firmarlo

1. **Contratos con los proveedores.** El inventario del proyecto los da todos como «sin
   verificar». Sin ellos, la cláusula 6 no sería cierta.
2. **Transferencias.** Decidir y documentar la garantía de cada una, incluida la de la propia
   IAEVA desde la República Dominicana.
3. **Titular.** Que coincidan quien firma, quien figura en los términos y quien cobra.
4. **Política de privacidad.** Tiene frases que hoy no se pueden sostener o se contradicen:
   - dice que Supabase está en Estados Unidos, y la web comercial dice Irlanda;
   - afirma que todos los proveedores cumplen SOC 2, ISO 27001 y RGPD, sin documentación;
   - habla de auditorías periódicas de seguridad;
   - da por consentida la transferencia internacional por usar la plataforma.
5. **Plazos** entre corchetes, y comprobar que el borrado a los 30 días de la baja se hace de
   verdad y no solo está escrito.
6. **Otros países.** Este texto sirve para España; el resto necesita su propia revisión.
