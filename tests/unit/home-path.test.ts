/**
 * E2E-M10 — El owner del SaaS (allowlist OWNER_EMAILS) acababa en /onboarding tras el
 * login, como si fuera una clínica nueva. Su sitio es /admin.
 */
import { describe, it, expect } from 'vitest';
import { homePathAfterLogin } from '@/lib/auth/home-path';

describe('homePathAfterLogin', () => {
  it('el owner va a /admin aunque no tenga clínica', () => {
    expect(homePathAfterLogin({ isOwner: true, membershipCount: 0 })).toBe('/admin');
    expect(homePathAfterLogin({ isOwner: true, membershipCount: 2 })).toBe('/admin');
  });
  it('sin clínica, una cuenta normal va al alta', () => {
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 0 })).toBe('/onboarding');
  });
  it('con clínica, al panel (el panel pide elegir si hay varias)', () => {
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 1 })).toBe('/dashboard');
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 3 })).toBe('/dashboard');
  });
  it('quien solo es profesional entra directo en la Agenda (no tiene acceso a la portada)', () => {
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 1, roles: ['PROFESSIONAL'] })).toBe('/dashboard/calendar');
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 2, roles: ['PROFESSIONAL', 'PROFESSIONAL'] })).toBe('/dashboard/calendar');
  });
  it('recepción entra directa en la Agenda', () => {
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 1, roles: ['RECEPTIONIST'] })).toBe('/dashboard/calendar');
  });
  it('si en alguna clínica gestiona, va al panel', () => {
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 2, roles: ['PROFESSIONAL', 'TEAM_LEADER'] })).toBe('/dashboard');
    expect(homePathAfterLogin({ isOwner: false, membershipCount: 1, roles: ['ORG_ADMIN'] })).toBe('/dashboard');
  });
});
