-- T39: lista de espera y ofertas de huecos.

CREATE TABLE "WaitlistEntry" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "professionalId" TEXT,
    "locationId" TEXT,
    "serviceId" TEXT NOT NULL,
    "minNoticeHours" INTEGER NOT NULL DEFAULT 2,
    "windowsJson" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'active',
    "expiresAt" TIMESTAMP(3),
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fulfilledAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WaitlistEntry_shopId_status_requestedAt_idx"
    ON "WaitlistEntry"("shopId", "status", "requestedAt");
CREATE INDEX "WaitlistEntry_shopId_clientId_status_idx"
    ON "WaitlistEntry"("shopId", "clientId", "status");

ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- La antelación mínima no puede ser negativa: sería ofrecer un hueco ya pasado.
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_min_notice_non_negative"
    CHECK ("minNoticeHours" >= 0);

CREATE TABLE "SlotOffer" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "waitlistEntryId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "locationId" TEXT,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'offered',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "appointmentId" TEXT,
    "cancelReason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlotOffer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SlotOffer_shopId_idempotencyKey_key"
    ON "SlotOffer"("shopId", "idempotencyKey");
CREATE INDEX "SlotOffer_shopId_status_expiresAt_idx"
    ON "SlotOffer"("shopId", "status", "expiresAt");
CREATE INDEX "SlotOffer_shopId_professionalId_startTime_status_idx"
    ON "SlotOffer"("shopId", "professionalId", "startTime", "status");
CREATE INDEX "SlotOffer_shopId_waitlistEntryId_idx"
    ON "SlotOffer"("shopId", "waitlistEntryId");

ALTER TABLE "SlotOffer" ADD CONSTRAINT "SlotOffer_shopId_fkey"
    FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- «Una oferta activa por hueco» (T39), impuesto por la base y no solo por el código.
-- Índice PARCIAL: solo las ofertas vivas compiten. Las vencidas, canceladas o aceptadas
-- del mismo hueco pueden coexistir, que es lo que permite ofrecerlo a otra persona
-- cuando la primera no responde.
CREATE UNIQUE INDEX "SlotOffer_one_active_per_slot"
    ON "SlotOffer"("shopId", "professionalId", "startTime")
    WHERE "status" = 'offered';

-- Una oferta 'accepted' tiene cita. Sin esto, una fila podría quedar aceptada sin que
-- exista la reserva, y el hueco parecería ocupado sin estarlo.
--
-- Por eso existe el estado intermedio 'claiming': entre reclamar la oferta (que es lo que
-- resuelve la carrera) y crear la cita hay dos escrituras, y `createBooking` no participa
-- en esta transacción. 'claiming' nombra ese instante en vez de mentir con 'accepted'.
ALTER TABLE "SlotOffer" ADD CONSTRAINT "SlotOffer_accepted_has_appointment"
    CHECK (("status" <> 'accepted') OR ("appointmentId" IS NOT NULL));

-- El hueco ofrecido debe tener duración positiva.
ALTER TABLE "SlotOffer" ADD CONSTRAINT "SlotOffer_positive_duration"
    CHECK ("endTime" > "startTime");
