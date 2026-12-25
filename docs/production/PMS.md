# Dentalink y Medilink

**Estado (2026-12-25):** programado y probado contra un programa simulado, hecho con la
documentación pública de Healthatom. **Nadie lo ha probado todavía con una cuenta real.** Hasta
entonces va como «Beta» y no se anuncia como integración terminada.

## Qué hace

- Cada 5 minutos lee qué horas están libres allí y bloquea aquí el resto (14 días siempre, 60 una vez por hora).
- Al reservar por WhatsApp, por la web o en el panel, mira su agenda en ese momento y apunta la cita, con la ficha del paciente (la que ya exista, si coinciden teléfono y nombre).
- Mover, confirmar o cancelar en un sitio cambia el otro.
- Si el programa no responde, la reserva se guarda aquí y se envía después sin duplicarla.
- Lo que no puede arreglar solo sale en Ajustes, Integraciones, «Citas que no coinciden», y como pendiente del equipo.

## Qué no hace

- No copia allí las citas que ya había en IAEVA antes de conectar, ni trae las de allí como citas: solo como horas ocupadas.
- Un profesional trabaja en una sola sucursal.
- No envía a quien no vino ni a quien ya fue atendido.
- Las horas de más de 60 días se ofrecen sin saber si están ocupadas; se comprueban al reservar.
- En Medilink no hay forma de mover una cita: se crea la nueva y se anula la vieja. Si las dos se pisan, avisa.

## Lo que hay que comprobar con una cuenta real

| Duda | Por qué importa |
|---|---|
| **Medilink: `id_atencion` al crear una cita** | La documentación no lo marca como opcional y no hay forma de crear una atención por la API. Si es obligatorio, Medilink no puede recibir citas: cada reserva quedaría como «no coincide». **Es lo primero que hay que probar.** |
| Horario que admite presencial y videoconsulta | Entonces exigen decir cuál es, y ahora no lo enviamos |
| Formato del celular al crear una ficha | Dicen «Integer»; enviamos los dígitos con prefijo de país |
| Máximo de días por consulta de agenda | No lo publican; pedimos 14 o 15 |
| Peticiones por minuto | No lo publican, y se reparte entre todo lo que tenga conectado la clínica |
| Respuesta cuando la hora ya está ocupada | Suponemos un 4xx. Después se vuelve a mirar la agenda para saber si era por eso |
| Que `flag_notificar_*: 0` evite su correo | Si no, el paciente recibe dos avisos |

## Prueba con la clínica piloto

**Sin anunciar (decisión del 2026-12-25).** La tarjeta solo aparece con el enlace de piloto,
`https://app.iaeva.com/dashboard/settings?tab=integraciones&piloto=1`, o si la clínica ya está conectada.

**Antes de que la primera clínica se conecte, activar el cron `iaeva-pms-sync`** (`supabase/cron.sql`),
que en producción está sin crear a propósito. Sin él, lo apuntado en su programa solo se lee al pulsar
«Igualar ahora», y los envíos fallidos no se reintentan. Con una clínica conectada y el cron parado, el estado
del sistema en `/admin` lo marca como problema.

1. La clínica contrata la API y crea el token (Configuración API, «Agregar cliente»).
2. Emparejar a **un** profesional, con un paciente de prueba y una hora sin uso.
3. Reservar, confirmar, mover y cancelar por WhatsApp, y mirar cada paso en su programa.
4. Anular, mover y confirmar en su programa, y esperar 5 minutos.
5. Ocupar una hora en su programa y comprobar que no se ofrece.
6. Emparejar al resto y revisar «Citas que no coinciden» cada día de la primera semana.

## Texto para la web

Mientras no haya piloto:

> **Dentalink y Medilink (beta).** Conéctalos con IAEVA: las citas que se reservan por WhatsApp se
> apuntan en tu programa, y las horas que ya tienes ocupadas no se ofrecen. Buscamos las primeras
> clínicas para probarlo con nosotros.

Con el piloto en marcha, quitar «(beta)» y la última frase.
