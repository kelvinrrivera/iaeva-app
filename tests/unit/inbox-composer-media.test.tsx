/** Adjuntar y grabar desde el cuadro de respuesta. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from '@/components/inbox/Composer';

const onSend = vi.fn();
const onAddNote = vi.fn();
const stopTrack = vi.fn();
const mic = vi.fn();
let recorder: { state: string; onstop: () => void; ondataavailable: (e: { data: Blob }) => void } | null;

const hold = (r: NonNullable<typeof recorder>) => { recorder = r; };
class FakeRecorder {
  static isTypeSupported = (t: string) => t.startsWith('audio/ogg');
  state = 'inactive';
  onstop = () => {};
  ondataavailable = (_: { data: Blob }) => {};
  constructor() { hold(this); }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['OggS']) }); this.onstop(); }
}

const draw = (props = {}) => render(<Composer windowOpen canSend onSend={onSend} onAddNote={onAddNote} {...props} />);
const pdf = (size = 10) => new File([new Uint8Array(size)], 'receta.pdf', { type: 'application/pdf' });
const pick = async (f: File) => { await act(async () => { fireEvent.change(screen.getByLabelText('Archivo para el paciente'), { target: { files: [f] } }); }); };
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;

beforeEach(() => {
  recorder = null;
  onSend.mockReset().mockResolvedValue({ ok: true });
  onAddNote.mockReset().mockResolvedValue({ ok: true });
  stopTrack.mockReset();
  mic.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: mic } });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('documentos', () => {
  it('envía el archivo con su texto y limpia la caja', async () => {
    draw();
    await pick(pdf());
    fireEvent.change(box(), { target: { value: 'Tu receta' } });
    await click('Enviar mensaje');
    expect(onSend.mock.calls[0][0]).toBe('Tu receta');
    expect(onSend.mock.calls[0][2]).toMatchObject({ voice: false, file: { name: 'receta.pdf' } });
    expect(screen.queryByText('receta.pdf')).toBeNull();
    expect(box().value).toBe('');
  });
  it('si falla se conserva, y al repetir usa el mismo id', async () => {
    onSend.mockRejectedValueOnce(new Error('red'));
    draw();
    await pick(pdf());
    await click('Enviar mensaje');
    expect(screen.getByText('receta.pdf')).toBeTruthy();
    await click('Enviar mensaje');
    expect(onSend.mock.calls[1][1]).toBe(onSend.mock.calls[0][1]);
  });
  it('un texto cambiado tras un fallo es otro mensaje', async () => {
    onSend.mockResolvedValueOnce({ ok: false, detail: 'No' });
    draw();
    fireEvent.change(box(), { target: { value: 'uno' } });
    await click('Enviar mensaje');
    fireEvent.change(box(), { target: { value: 'dos' } });
    await click('Enviar mensaje');
    expect(onSend.mock.calls[1][1]).not.toBe(onSend.mock.calls[0][1]);
  });
  it('explica por qué no admite un archivo', async () => {
    draw();
    await pick(pdf(5 * 1024 * 1024));
    expect(screen.getByText(/más de 4 MB/)).toBeTruthy();
    await pick(new File(['x'], 'virus.exe'));
    expect(screen.getByText(/no se puede enviar/)).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();
  });
  it('una nota interna no lleva el archivo al paciente', async () => {
    draw();
    await pick(pdf());
    fireEvent.click(screen.getByRole('tab', { name: 'Nota interna' }));
    fireEvent.change(box(), { target: { value: 'ojo' } });
    await click('Guardar nota');
    expect(onAddNote).toHaveBeenCalledWith('ojo');
    expect(onSend).not.toHaveBeenCalled();
  });
  it('con la ventana cerrada no se ofrece', () => {
    draw({ windowOpen: false });
    expect(screen.queryByRole('button', { name: 'Adjuntar archivo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Grabar nota de voz' })).toBeNull();
  });
});

describe('notas de voz', () => {
  it('graba, deja escuchar y envía sin perder lo escrito', async () => {
    draw();
    fireEvent.change(box(), { target: { value: 'borrador' } });
    await click('Grabar nota de voz');
    expect(screen.getByText(/Grabando/)).toBeTruthy();
    await click('Terminar grabación');
    await waitFor(() => screen.getByLabelText('Escuchar antes de enviar'));
    expect(stopTrack).toHaveBeenCalled();
    await click('Enviar mensaje');
    expect(onSend.mock.calls[0][0]).toBe('');
    expect(onSend.mock.calls[0][2]).toMatchObject({ voice: true, file: { name: 'nota-de-voz.ogg' } });
    expect(box().value).toBe('borrador');
  });
  it('cancelar descarta y suelta el micrófono', async () => {
    draw();
    await click('Grabar nota de voz');
    await click('Cancelar grabación');
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.queryByLabelText('Escuchar antes de enviar')).toBeNull();
  });
  it('al salir de la conversación suelta el micrófono', async () => {
    const { unmount } = draw();
    await click('Grabar nota de voz');
    unmount();
    expect(recorder?.state).toBe('inactive');
    expect(stopTrack).toHaveBeenCalled();
  });
  it('sin permiso dice cómo darlo', async () => {
    mic.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    draw();
    await click('Grabar nota de voz');
    expect(screen.getByText(/no tiene permiso para usar el micrófono/)).toBeTruthy();
  });
});
