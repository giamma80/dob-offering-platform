'use client';

import { leggiNumero } from '@/lib/ui/numero';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ModalitaAi, Offerta, Risultato } from '@/lib/engine';
import { useT } from '@/lib/i18n/client';
import { euro, perc } from '@/lib/ui/formato';
import { Icona } from '@/components/Icona';

/* Leve commerciali: footer fisso su due righe, etichette sopra e controlli sotto (mockup guscio.py FOOTER). */
function CampoPrezzo({ etichetta, valore, onChange, disabilitata }: {
  etichetta: string; valore: number; onChange: (v: number) => void; disabilitata?: boolean;
}) {
  const [testo, setTesto] = useState(valore.toLocaleString('it-IT'));
  useEffect(() => setTesto(valore.toLocaleString('it-IT')), [valore]);
  const conferma = () => {
    const v = leggiNumero(testo);
    if (Number.isFinite(v) && v >= 0) onChange(v); else setTesto(valore.toLocaleString('it-IT'));
  };
  return (
    <span className="foot__v">
      <input value={testo} aria-label={etichetta} disabled={disabilitata} inputMode="decimal"
        onChange={(e) => setTesto(e.target.value)} onBlur={conferma} onKeyDown={(e) => e.key === 'Enter' && conferma()} />
      <span>€</span>
    </span>
  );
}

/* Banda di prezzo: la barra mostra tre zone di margine (rosso sotto il pareggio, giallo fino al minimo per il
   margine desiderato, verde oltre); i due riferimenti sopra sono cliccabili e portano il prezzo a quel valore. */
const ZONA = { neg: 'var(--z-neg)', aperto: 'var(--z-open)', pos: 'var(--z-pos)' } as const;

function Banda({ etichetta, extra, tip, valore, max, soglie, margine, mg, onChange, onRipristina, disabilitata }: {
  etichetta: string; extra?: ReactNode; tip: string; valore: number; max: number;
  soglie: { pareggio: number; obiettivo: number }; margine: number; mg: number;
  onChange: (v: number) => void; onRipristina?: () => void; disabilitata?: boolean;
}) {
  const t = useT();
  const w = (x: number) => `${Math.max(0, Math.min(1, max ? x / max : 0)) * 100}%`;
  const zone = `linear-gradient(90deg, ${ZONA.neg} 0 ${w(soglie.pareggio)}, ${ZONA.aperto} ${w(soglie.pareggio)} ${w(soglie.obiettivo)}, ${ZONA.pos} ${w(soglie.obiettivo)} 100%)`;
  const colore = margine < -0.0005 || valore < soglie.pareggio - 0.005 ? ZONA.neg : valore < soglie.obiettivo - 0.005 ? ZONA.aperto : ZONA.pos;
  const chip = (nome: string, v: number, c: string, tt: string) => (
    <button type="button" className="foot__chip" disabled={disabilitata} title={`${tt} ${t('leva.chipTip')}`} onClick={() => onChange(v)}>
      <i style={{ background: c }} />{nome} {euro(v)}
    </button>
  );
  return (
    <>
      <div className="foot__h" title={tip}>
        <span className="foot__n">{etichetta}{extra}</span>
        {chip(t('leva.pareggio'), soglie.pareggio, ZONA.neg, t('leva.pareggioTip'))}
        {chip(t('leva.minimo', { m: perc(mg) }), soglie.obiettivo, ZONA.pos, t('leva.minimoTip'))}
      </div>
      <div className="foot__c">
        <CampoPrezzo etichetta={etichetta} valore={valore} onChange={onChange} disabilitata={disabilitata} />
        <span className="foot__z" style={{ ['--zone' as string]: zone }}>
          <input type="range" min={0} max={max} step={1000} value={Math.min(valore, max)} disabled={disabilitata}
            aria-label={etichetta} onChange={(e) => onChange(Number(e.target.value))} />
        </span>
        <span className="foot__m" style={{ color: colore }} title={t('leva.margine')}>{perc(margine)}</span>
        {onRipristina && <button type="button" className="foot__ric" title={t('leva.ripristina')} aria-label={t('leva.ripristina')} onClick={onRipristina}><Icona nome="ripristina" /></button>}
      </div>
    </>
  );
}

const estremo = (...v: number[]) => Math.max(10000, Math.ceil(Math.max(...v) * 2 / 1000) * 1000);

export function Footer({ o, r, solaLettura, onCanone, onSoftware, onSetup, onRipristinaCanone, onRipristinaSetup, onAi }: {
  o: Offerta; r: Risultato; solaLettura: boolean;
  onCanone: (v: number) => void; onSoftware: (v: number) => void; onSetup: (v: number) => void;
  onRipristinaCanone: () => void; onRipristinaSetup: () => void; onAi: (m: ModalitaAi) => void;
}) {
  const t = useT();
  const onp = o.approccio === 'on_premise';
  const sc = onp ? r.onPremise : r.saas;
  const mg = o.prezzo.margineVenduto;
  const setupPrezzo = sc.setup.prezzo + sc.customizzazione.prezzo;
  const setupCosto = sc.setup.costo + sc.customizzazione.costo;
  const setupMargine = setupPrezzo ? (setupPrezzo - setupCosto) / setupPrezzo : 0;
  const canone = onp ? o.leve.softwareOnPremise : r.saas.licenza.software;
  const canoneManuale = !onp && r.consumo.modello === 'costo' && !!o.leve.canoneManuale;
  const etichettaCanone = onp ? t('leva.softwareOnp') : t('leva.canoneSaas');
  const infoLic = onp && r.onPremise.licenza.totale !== o.leve.softwareOnPremise
    ? <span className="foot__lic"> · {t('leva.licenzaOnp', { v: euro(r.onPremise.licenza.totale) })}</span> : null;
  return (
    <footer className="foot" aria-label={t('leva.canoneSaas')}
      style={{ gridTemplateColumns: onp ? 'minmax(0,1.5fr) minmax(0,1.5fr) minmax(0,.9fr) auto' : 'minmax(0,1.5fr) minmax(0,1.5fr) auto' }}>
      <Banda etichetta={etichettaCanone} extra={infoLic} tip={t('leva.canoneTip')} valore={canone} max={estremo(sc.soglie.canone.obiettivo, canone)}
        soglie={sc.soglie.canone} margine={sc.annuo.marginePct} mg={mg}
        onChange={onp ? onSoftware : onCanone} onRipristina={canoneManuale && !solaLettura ? onRipristinaCanone : undefined} disabilitata={solaLettura} />
      <Banda etichetta={t('leva.setup')} tip={t('leva.setupTip')} valore={setupPrezzo} max={estremo(sc.soglie.setup.obiettivo, sc.setupListino)}
        soglie={sc.soglie.setup} margine={setupMargine} mg={mg}
        onChange={onSetup} onRipristina={o.leve.setupManuale !== undefined && !solaLettura ? onRipristinaSetup : undefined} disabilitata={solaLettura} />
      {onp && (
        <>
          <span className="foot__n">{t('leva.aiOnp')}</span>
          <div className="foot__c">
            <span className="foot__seg" role="radiogroup" aria-label={t('leva.aiOnp')}>
              {(['incluso', 'proxy', 'cliente'] as const).map((m) => (
                <b key={m} role="radio" tabIndex={0} aria-checked={o.leve.aiOnPremise === m}
                  className={o.leve.aiOnPremise === m ? 'on' : undefined}
                  aria-disabled={solaLettura}
                  onClick={() => !solaLettura && onAi(m)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !solaLettura && onAi(m)}>
                  {t(`leva.ai.${m}`)}
                </b>
              ))}
            </span>
          </div>
        </>
      )}
      <span className="foot__n r">{t('leva.primoAnno')} · {perc(sc.primoAnno.marginePct)}</span>
      <span className="foot__t">{euro(sc.primoAnno.prezzo)}</span>
    </footer>
  );
}
