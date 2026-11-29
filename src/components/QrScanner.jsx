import { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Check, Flashlight, FlashlightOff, Image as ImageIcon, RefreshCw, SwitchCamera, X, ZoomIn } from 'lucide-react';

// Full-screen scanner with a viewfinder frame, torch, zoom, camera switch and image fallback.
// onScan(text) must resolve to { ok: boolean, message: string }.
export default function QrScanner({ open, onClose, onScan, title = 'Scan QR code', hint = 'Point the camera at the QR code and hold steady' }) {
  const scanner = useRef(null);
  const decoded = useRef(false);
  const caps = useRef(null);
  const [phase, setPhase] = useState('starting'); // starting | scanning | processing | result | error
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [size, setSize] = useState(null);
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [zoom, setZoom] = useState(null);
  const [cams, setCams] = useState([]);
  const [camIdx, setCamIdx] = useState(0);

  const stop = useCallback(async () => {
    const s = scanner.current; scanner.current = null;
    if (s) { try { if (s.isScanning) await s.stop(); s.clear(); } catch { /* already stopped */ } }
  }, []);

  const handle = useCallback(async (text) => {
    if (decoded.current) return; decoded.current = true;
    if (navigator.vibrate) navigator.vibrate(60);
    setPhase('processing');
    await stop();
    try { setResult(await onScan(text)); } catch { setResult({ ok: false, message: 'Something went wrong. Please try again.' }); }
    setPhase('result');
  }, [onScan, stop]);

  const start = useCallback(async (cameraId) => {
    decoded.current = false; setPhase('starting'); setError(''); setResult(null); setTorch({ supported: false, on: false }); setZoom(null);
    await stop();
    if (!window.isSecureContext) { setError('The camera only works on a secure (https) page.'); setPhase('error'); return; }
    try {
      const s = new Html5Qrcode('qr-reader', { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], experimentalFeatures: { useBarCodeDetectorIfSupported: true }, verbose: false });
      scanner.current = s;
      await s.start(cameraId ?? { facingMode: 'environment' }, { fps: 12, qrbox: (w, h) => { const m = Math.floor(Math.min(w, h) * 0.68); setSize(m); return { width: m, height: m }; } }, handle, () => {});
      setPhase('scanning');
      try {
        const c = s.getRunningTrackCameraCapabilities(); caps.current = c;
        const t = c.torchFeature(); const z = c.zoomFeature();
        setTorch({ supported: t.isSupported(), on: false });
        if (z.isSupported()) setZoom({ min: z.min(), max: z.max(), step: z.step() || 0.1, value: z.value() ?? z.min() });
      } catch { /* optional features */ }
      try { const list = await Html5Qrcode.getCameras(); setCams(list); } catch { /* ignore */ }
    } catch (e) {
      const m = String(e?.message || e);
      setError(/permission|denied|notallowed/i.test(m) ? 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.' : /notfound|no camera|requested device/i.test(m) ? 'No camera was found on this device.' : 'The camera could not be started.');
      setPhase('error');
    }
  }, [handle, stop]);

  useEffect(() => {
    if (!open) return undefined;
    document.body.style.overflow = 'hidden';
    start();
    return () => { document.body.style.overflow = ''; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleTorch = async () => { try { const t = caps.current.torchFeature(); const next = !torch.on; await t.apply(next); setTorch({ ...torch, on: next }); } catch { setTorch({ supported: false, on: false }); } };
  const changeZoom = async (v) => { setZoom((z) => ({ ...z, value: v })); try { await caps.current.zoomFeature().apply(v); } catch { /* ignore */ } };
  const flip = async () => { if (cams.length < 2) return; const next = (camIdx + 1) % cams.length; setCamIdx(next); await start(cams[next].id); };
  const fromImage = async (e) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    try { await stop(); const s = new Html5Qrcode('qr-file-host'); const text = await s.scanFile(file, false); decoded.current = false; await handle(text); }
    catch { setResult({ ok: false, message: 'No QR code was found in that image.' }); setPhase('result'); }
  };
  const close = async () => { await stop(); onClose(); };

  if (!open) return null;
  const style = size ? { '--s': size + 'px' } : undefined;
  return (
    <div className="scan-ov" role="dialog" aria-modal="true" aria-label={title} style={style}>
      <div className="scan-top"><b>{title}</b><button className="rbtn" onClick={close} aria-label="Close scanner"><X size={22} /></button></div>
      <div className="scan-view">
        <div id="qr-reader" />
        <div id="qr-file-host" hidden />
        {(phase === 'scanning' || phase === 'starting') && (<>
          <div className="scan-frame"><i /><i /><i /><i />{phase === 'scanning' && <div className="scan-line" />}</div>
          <div className="scan-hint">{phase === 'starting' ? 'Starting camera…' : hint}</div>
        </>)}
        {phase === 'processing' && <div className="scan-state"><RefreshCw className="spin" size={32} /><b>Checking…</b></div>}
        {phase === 'result' && result && (
          <div className="scan-state" role="status">
            <div className={'big' + (result.ok ? '' : ' bad')}>{result.ok ? <Check size={46} strokeWidth={3} /> : <X size={46} strokeWidth={3} />}</div>
            <h3>{result.ok ? 'Success' : 'Could not scan'}</h3><p style={{ maxWidth: 340 }}>{result.message}</p>
            <div className="row" style={{ justifyContent: 'center' }}>{!result.ok && <button className="btn p" onClick={() => start(cams[camIdx]?.id)}>Try again</button>}<button className="btn" onClick={close}>{result.ok ? 'Done' : 'Close'}</button></div>
          </div>)}
        {phase === 'error' && (
          <div className="scan-state"><div className="big bad"><X size={46} strokeWidth={3} /></div><h3>Camera unavailable</h3><p style={{ maxWidth: 340 }}>{error}</p>
            <div className="row" style={{ justifyContent: 'center' }}><button className="btn p" onClick={() => start()}>Try again</button><label className="btn" style={{ cursor: 'pointer' }}>Use a photo<input type="file" accept="image/*" hidden onChange={fromImage} /></label><button className="btn" onClick={close}>Close</button></div></div>)}
      </div>
      {phase === 'scanning' && (
        <div className="scan-ctl">
          {zoom && <div className="scan-zoom"><ZoomIn size={18} /><input type="range" min={zoom.min} max={zoom.max} step={zoom.step} value={zoom.value} onChange={(e) => changeZoom(Number(e.target.value))} aria-label="Zoom" style={{ flex: 1 }} /></div>}
          <div className="scan-btns">
            {torch.supported && <button className={'rbtn' + (torch.on ? ' on' : '')} onClick={toggleTorch} aria-pressed={torch.on} aria-label="Flashlight">{torch.on ? <Flashlight size={22} /> : <FlashlightOff size={22} />}</button>}
            {cams.length > 1 && <button className="rbtn" onClick={flip} aria-label="Switch camera"><SwitchCamera size={22} /></button>}
            <label className="rbtn" aria-label="Choose an image" style={{ cursor: 'pointer' }}><ImageIcon size={22} /><input type="file" accept="image/*" hidden onChange={fromImage} /></label>
          </div>
        </div>)}
    </div>
  );
}
