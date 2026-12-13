-- Restos de DomiCita que no encajan en clínicas.
--
-- WalkIn: la cola de barbería. La sala de espera ahora trabaja sobre las citas
-- (Appointment.arrivedAt / calledAt).
-- LoyaltyConfig: tarjeta de sellos («cada N visitas, un servicio gratis»). En salud no
-- se premia repetir tratamientos; los paquetes prepagados son los bonos.

DROP TABLE IF EXISTS "WalkIn";
DROP TABLE IF EXISTS "LoyaltyConfig";
