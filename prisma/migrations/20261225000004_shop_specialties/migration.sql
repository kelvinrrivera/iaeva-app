-- Especialidades nuevas en el alta. Solo añade valores: ninguna clínica cambia de tipo.
-- Debe aplicarse ANTES de desplegar el código que las ofrece.
ALTER TYPE "ShopType" ADD VALUE IF NOT EXISTS 'MEDICAL_CENTER';
ALTER TYPE "ShopType" ADD VALUE IF NOT EXISTS 'OPHTHALMOLOGY_CLINIC';
ALTER TYPE "ShopType" ADD VALUE IF NOT EXISTS 'PHYSIOTHERAPY_CLINIC';
ALTER TYPE "ShopType" ADD VALUE IF NOT EXISTS 'PSYCHOLOGY_CLINIC';
