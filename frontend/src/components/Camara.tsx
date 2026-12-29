import { useEffect, useRef, useState } from 'react';
import type { Tipo } from '../lib/api';

/** Cámara con recuadro guía. Si el navegador no la permite, usa la cámara nativa del teléfono.
    Con tipo y alCambiarTipo muestra el botón que avisa al sistema si la foto es del motor o del chasis. */
export function Camara({ guia, ayuda, alTomar, alCerrar, tipo, alCambiarTipo }: { guia: 'numero' | 'contexto'; ayuda: string; alTomar: (b: Blob) => void; alCerrar: () => void; tipo?: Tipo; alCambiarTipo?: (t: Tipo) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [lista, setLista] = useState(false);
  const [sinCamara, setSinCamara] = useState(false);
  const [luz, setLuz] = useState<boolean | null>(null);
  const pista = useRef<MediaStreamTrack>(null);

  useEffect(() => {
    let flujo: MediaStream | undefined, cerrado = false;
    (async () => {
      try {
        flujo = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } } });
        if (cerrado) return flujo.getTracks().forEach((t) => t.stop());
        video.current!.srcObject = flujo;
        const t = flujo.getVideoTracks()[0];
        pista.current = t;
        const cap = (t.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
        if (cap.focusMode?.includes('continuous')) t.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        if (cap.torch) setLuz(false);
      } catch { setSinCamara(true); }
    })();
    return () => { cerrado = true; flujo?.getTracks().forEach((t) => t.stop()); };
  }, []);

  const tomar = () => {
    const v = video.current!;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob((b) => b && alTomar(b), 'image/jpeg', 0.92);
  };

  return (
    <div className="camara" role="dialog" aria-modal="true" aria-label="Cámara">
      <header>
        <div className="camara-textos">
          {tipo && <strong className="camara-modo">Estás registrando {tipo}</strong>}
          <p>{ayuda}</p>
        </div>
        <div className="camara-opciones">
          {tipo && alCambiarTipo && (
            <button type="button" className="boton claro camara-tipo" onClick={() => alCambiarTipo(tipo === 'CHASIS' ? 'MOTOR' : 'CHASIS')}>
              {tipo === 'CHASIS' ? 'MOTOR' : 'CHASIS'}
            </button>
          )}
          <button type="button" className="boton claro" onClick={alCerrar}>Cancelar</button>
        </div>
      </header>
      {sinCamara ? (
        <div className="camara-alterna">
          <p>No se pudo abrir la cámara aquí. Use la cámara del teléfono o elija una foto.</p>
          <label className="boton principal">Tomar o elegir foto
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && alTomar(e.target.files[0])} />
          </label>
        </div>
      ) : (
        <>
          <div className="visor"><video ref={video} autoPlay playsInline muted onLoadedMetadata={() => setLista(true)} /><div className={`marco ${guia}`} /></div>
          <footer>
            {luz !== null && <button className="boton claro" aria-pressed={luz} onClick={() => { pista.current?.applyConstraints({ advanced: [{ torch: !luz } as MediaTrackConstraintSet] }); setLuz(!luz); }}>{luz ? 'Apagar luz' : 'Encender luz'}</button>}
            <button className="disparador" disabled={!lista} onClick={tomar} aria-label="Tomar foto" />
          </footer>
        </>
      )}
    </div>
  );
}
