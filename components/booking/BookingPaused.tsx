'use client';

import { useEffect, useRef } from 'react';
import { Globe, MapPin, MessageCircle } from 'lucide-react';
import { onAccent, pausedWhatsAppLink, phoneDisplay } from './format';

/**
 * La clínica todavía no puede enviar el código de verificación por WhatsApp (plantilla sin
 * aprobar o sin número propio). En lugar del flujo de reserva se ofrece escribirle.
 */
export default function BookingPaused({ shop, embed, popup = false }: {
  shop: { name: string; address: string | null; website: string | null; logoUrl: string | null; whatsapp: string | null; accentColor: string | null };
  embed: boolean;
  popup?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const link = pausedWhatsAppLink(shop.whatsapp);
  const accent = shop.accentColor ?? '#0369A1';

  // Dentro del widget, la página que lo incrusta ajusta la altura del marco.
  useEffect(() => {
    const el = rootRef.current;
    if (!embed || !el || typeof ResizeObserver === 'undefined' || window.parent === window) return;
    const ro = new ResizeObserver(() => {
      window.parent.postMessage({ source: 'iaeva-booking', type: 'resize', height: Math.ceil(el.getBoundingClientRect().height) }, '*');
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [embed]);

  const style = { '--bk-accent': accent, '--bk-on-accent': onAccent(accent) } as React.CSSProperties;

  return (
    <div ref={rootRef} className={`bk${embed ? ' bk--embed' : ''}${popup ? ' bk--popup' : ''}`} style={style}>
      <div className="bk-page">
        <div className="bk-card">
          <main className="bk-main">
            <section className="bk-step">
              <h1 className="bk-title">Reserva por WhatsApp</h1>
              {link ? (
                <>
                  <p className="bk-lead">
                    Escribe a {shop.name} por WhatsApp y te dan cita en el horario que mejor te venga.
                  </p>
                  <div className="bk-actions">
                    <a className="bk-primary" href={link} target="_blank" rel="noopener noreferrer">
                      <MessageCircle aria-hidden="true" />Escribir por WhatsApp
                    </a>
                  </div>
                  <p className="bk-hint" style={{ marginTop: 12 }}>{phoneDisplay(shop.whatsapp!)}</p>
                </>
              ) : (
                <p className="bk-lead">Ahora mismo {shop.name} no da citas online. Contacta con la clínica para pedir la tuya.</p>
              )}
              {(shop.address || shop.website) && (
                <div className="bk-rail-foot" style={{ marginTop: 20 }}>
                  {shop.address && <p><MapPin aria-hidden="true" />{shop.address}</p>}
                  {shop.website && (
                    <p><Globe aria-hidden="true" /><a className="bk-link-btn" href={shop.website} target="_blank" rel="noopener noreferrer">{shop.website.replace(/^https?:\/\//, '')}</a></p>
                  )}
                </div>
              )}
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
