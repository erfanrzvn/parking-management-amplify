import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import './ParkingPoster.css';

export default function ParkingPoster({ buildingName }: { buildingName: string }) {
  const [name, setName] = useState(buildingName || 'Guest Parking');
  const [instruction, setInstruction] = useState('Scan to reserve your guest parking');
  const [footer, setFooter] = useState('Have your resident code and unit number ready.');
  const [logo, setLogo] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [readingLogo, setReadingLogo] = useState(false);
  const poster = useRef<SVGSVGElement>(null);
  const logoVersion = useRef(0);
  const editedName = useRef(false);
  useEffect(()=>{if(!editedName.current)setName(buildingName || 'Guest Parking');},[buildingName]);
  // The host is the building's deployed site, never a user-entered destination.
  const guestUrl = new URL('/?view=guest', window.location.origin).href;
  const titleLines = name.trim().match(/.{1,24}(?:\s|$)|.{1,24}/gu)?.slice(0, 3) || ['Guest Parking'];
  const lines = (text:string, length:number) => text.match(new RegExp(`.{1,${length}}(?:\\s|$)|.{1,${length}}`, 'gu')) || [''];
  const readLogo = async (file?: File) => {
    const version = ++logoVersion.current;
    setError('');
    setReadingLogo(false);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError('Choose a PNG, JPG or WebP logo smaller than 2 MB.'); return;
    }
    setReadingLogo(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const image = new Image(); image.src = data; await image.decode();
      if (version === logoVersion.current) setLogo(data);
    } catch { if (version === logoVersion.current) setError('This image could not be opened. Please choose another logo.'); }
    finally { if (version === logoVersion.current) setReadingLogo(false); }
  };
  const download = () => {
    if (!poster.current) return;
    const data = new XMLSerializer().serializeToString(poster.current);
    const url = URL.createObjectURL(new Blob([data], { type:'image/svg+xml;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'parking-entrance-poster.svg'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const artwork = (reference?: React.Ref<SVGSVGElement>) => <svg ref={reference} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 794 1123" role="img" aria-label={`Guest parking QR poster for ${name}`}>
    <rect width="794" height="1123" fill="#fff" />
    <rect width="794" height="18" fill="#5261db" />
    <rect x="38" y="38" width="718" height="1047" rx="24" fill="none" stroke="#dce1ed" strokeWidth="2" />
    {logo ? <image href={logo} x="297" y="65" width="200" height="90" preserveAspectRatio="xMidYMid meet" /> : <g><rect x="359" y="65" width="76" height="76" rx="20" fill="#17234a" /><text x="397" y="121" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="53" fontWeight="700" fill="#fff">P</text></g>}
    <text x="397" y="192" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="15" fontWeight="700" letterSpacing="4" fill="#5261db">GUEST PARKING</text>
    {titleLines.map((line, i) => <text key={i} x="397" y={240+i*39} textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="34" fontWeight="700" fill="#142044" direction={/[\u0600-\u06ff]/.test(line)?'rtl':'ltr'}>{line.trim()}</text>)}
    {lines(instruction,42).slice(0,3).map((line,i)=><text key={`instruction-${i}`} x="397" y={359+i*25} textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="21" fill="#48556f" direction={/[\u0600-\u06ff]/.test(line)?'rtl':'ltr'}>{line.trim()}</text>)}
    <rect x="192" y="426" width="410" height="410" rx="22" fill="#fff" stroke="#dce1ed" strokeWidth="2" />
    <g transform="translate(207 441)"><QRCodeSVG value={guestUrl} size={380} level="M" includeMargin bgColor="#ffffff" fgColor="#101a32" /></g>
    <text x="397" y="884" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="19" fontWeight="700" fill="#142044">01  SCAN     ·     02  RESERVE     ·     03  PARK</text>
    {lines(footer,48).slice(0,3).map((line,i)=><text key={`footer-${i}`} x="397" y={938+i*24} textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="18" fill="#48556f" direction={/[\u0600-\u06ff]/.test(line)?'rtl':'ltr'}>{line.trim()}</text>)}
    <text x="397" y="1024" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="13" fill="#68738a">{window.location.host}</text>
    <text x="397" y="1052" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="11" fill="#68738a">Open your camera and point it at the QR code</text>
  </svg>;
  return <section className="parking-poster-tool">
    <div className="section-header"><div><h2>Entrance QR &amp; poster</h2><p className="hint">A dedicated guest link for this building. Print it and display it at the entrance.</p></div></div>
    <div className="poster-editor-grid">
      <div className="poster-controls form-section">
        <div className="form-group"><label htmlFor="poster-name">Building / parking name</label><input id="poster-name" maxLength={70} value={name} onChange={e=>{editedName.current=true;setName(e.target.value);}} /></div>
        <div className="form-group"><label htmlFor="poster-instruction">Headline</label><input id="poster-instruction" maxLength={90} value={instruction} onChange={e=>setInstruction(e.target.value)} /></div>
        <div className="form-group"><label htmlFor="poster-footer">Instructions for guests</label><textarea id="poster-footer" maxLength={130} rows={3} value={footer} onChange={e=>setFooter(e.target.value)} /></div>
        <div className="form-group"><label htmlFor="poster-logo">Building logo</label><input id="poster-logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{void readLogo(e.target.files?.[0]);e.target.value='';}} /><small>PNG, JPG or WebP · up to 2 MB. A parking logo is included by default.</small></div>
        {logo&&<button className="btn-secondary" onClick={()=>{logoVersion.current++;setLogo('');setReadingLogo(false);}}>Remove logo</button>}
        {error&&<p role="alert" className="alert alert-error">{error}</p>}
        <div className="poster-link"><span>Guest reservation link</span><a href={guestUrl} target="_blank" rel="noreferrer">{guestUrl}</a></div>
        <div className="poster-actions">
          <button className="btn-primary" disabled={readingLogo||!name.trim()} onClick={()=>window.print()}>Print / Save PDF</button>
          <button className="btn-secondary" disabled={readingLogo||!name.trim()} onClick={download}>Download poster (SVG)</button>
          <button className="btn-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(guestUrl);setCopied(true);}catch{setError('Copy was unavailable. Select and copy the guest link above.');}}}>{copied?'Link copied':'Copy guest link'}</button>
        </div>
        <p className="hint">A4 portrait · keep the QR clear and unobstructed. In the print dialog, choose “Save as PDF” for a PDF copy.</p>
      </div>
      <div className="poster-preview" data-testid="parking-poster-preview">{artwork(poster)}</div>
    </div>
    {createPortal(<div className="parking-print-root">{artwork()}</div>,document.body)}
  </section>;
}
