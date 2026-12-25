-- Rol de recepción: agenda de toda la clínica, sala de espera, conversaciones y ficha básica.
-- Aditiva. La política de Realtime que lista los roles se actualiza aparte
-- (docs/production/REALTIME-AUTHORIZATION.md).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'RECEPTIONIST';
