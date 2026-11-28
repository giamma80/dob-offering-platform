import Link from 'next/link';
import { configOfferta, elencoOfferte } from '@/lib/dati';
import { portafoglio } from '@/lib/engine';
import { t as traduci } from '@/lib/i18n/server';
import type { Chiave } from '@/lib/i18n/dizionari';
import { euro, perc } from '@/lib/ui/formato';
import { TabellaOrdinabile } from '@/components/TabellaOrdinabile';
import { MenuUtente } from '@/components/utente/MenuUtente';

const NEG = 'var(--signal-negative)';

/* Barra del margine sul venduto: il tratto verticale è l'obiettivo di sistema. */
function Barra({ valore, obiettivo, sotto }: { valore: number; obiettivo: number; sotto: boolean }) {
  const max = Math.max(0.8, obiettivo * 1.6);
  const w = (x: number) => `${Math.max(0, Math.min(1, x / max)) * 100}%`;
  return (
    <span style={{ position: 'relative', display: 'inline-block', width: 96, height: 8, borderRadius: 4, background: 'var(--line-soft)', verticalAlign: 'middle' }}>
      <span style={{ position: 'absolute', inset: '0 auto 0 0', width: w(valore), borderRadius: 4, background: sotto ? NEG : 'var(--surface-brand)' }} />
      <span style={{ position: 'absolute', top: -3, bottom: -3, left: w(obiettivo), width: 2, background: 'var(--ink-secondary)' }} />
    </span>
  );
}

export default async function Margini() {
  const [offerte, t] = await Promise.all([elencoOfferte(), traduci()]);
  const configs = new Map(await Promise.all(offerte.map(async (o) => [o.id, (await configOfferta(o)).dati] as const)));
  const p = portafoglio((o) => configs.get(o.id)!, offerte.map((o) => ({ id: o.id, cliente: o.cliente, stato: o.stato, approccio: o.approccio, dati: o.dati })));
  const tot = p.totale;
  const sottoTot = tot.marginePct < p.obiettivo - 0.0005 && p.righe.length > 0;
  const kpi = [
    { k: 'sm.prezzo' as Chiave, v: euro(tot.prezzo) },
    { k: 'sm.costo' as Chiave, v: euro(tot.costo) },
    { k: 're.margine' as Chiave, v: euro(tot.margine), neg: tot.margine < 0 },
    { k: 'sm.marginePct' as Chiave, v: perc(tot.marginePct), neg: sottoTot }
  ];
  return (
    <div className="shell">
      <aside className="subnav" aria-label="Sottosezioni">
        <p className="subnav__title">{t('mon.margini')}</p>
        <a className="subnav__a" aria-current="page" href="#"><span>{t('mar.perOfferta')}</span><small>{p.righe.length}</small></a>
        <MenuUtente />
      </aside>
      <main className="content">
        <h1 className="ttl">{t('mon.margini')}</h1>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }} title={t('mar.totaliTip')}>
          {kpi.map((x) => (
            <div className="alt-kpi" key={x.k}>
              <p className="alt-kpi__label">{t(x.k)}</p>
              <p className="alt-kpi__value" style={{ color: x.neg ? NEG : undefined, fontSize: 26, lineHeight: '30px' }}>{x.v}</p>
            </div>
          ))}
        </div>
        <div className="alt-card">
          <div className="alt-card__head"><h2 className="alt-card__title" title={t('mar.obiettivoTip')}>{t('mar.perOfferta')}</h2></div>
          <div className="alt-card__body">
            <TabellaOrdinabile
              colonne={[
                { nome: t('off.cliente') }, { nome: t('off.approccio') }, { nome: t('off.stato') },
                { nome: `${t('sm.setup')} %`, num: true }, { nome: `${t('re.licenza')} %`, num: true },
                { nome: t('sm.prezzo'), num: true }, { nome: t('sm.costo'), num: true }, { nome: t('re.margine'), num: true },
                { nome: t('sm.marginePct'), num: true }
              ]}
              righe={p.righe.map((r) => ({
                key: `${r.id}-${r.scenario}`,
                celle: [
                  { v: r.cliente, html: <Link href={`/offerta/${r.id}/manager?sc=${r.scenario}`}><strong>{r.cliente}</strong></Link> },
                  { v: t(`approccio.${r.scenario}` as Chiave), html: <span style={{ opacity: r.inTotale ? 1 : .6 }}>{t(`approccio.${r.scenario}` as Chiave)}</span> },
                  { v: t(`stato.${r.stato}` as Chiave) },
                  { v: r.setup.marginePct, html: perc(r.setup.marginePct) },
                  { v: r.canone.marginePct, html: perc(r.canone.marginePct) },
                  { v: r.prezzo, html: euro(r.prezzo) },
                  { v: r.costo, html: euro(r.costo) },
                  { v: r.margine, html: <span style={{ color: r.margine < 0 ? NEG : undefined }}>{euro(r.margine)}</span> },
                  { v: r.marginePct, html: (
                    <span title={r.sotto ? t('mar.sotto') : undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end', color: r.sotto ? NEG : undefined, fontWeight: r.sotto ? 700 : undefined }}>
                      <Barra valore={r.marginePct} obiettivo={p.obiettivo} sotto={r.sotto} />{perc(r.marginePct)}
                    </span>
                  ) }
                ]
              }))}
              totale={[{ v: t('sm.totale') }, { v: '' }, { v: '' }, { v: tot.setup.marginePct, html: perc(tot.setup.marginePct) }, { v: tot.canone.marginePct, html: perc(tot.canone.marginePct) },
                { v: tot.prezzo, html: euro(tot.prezzo) }, { v: tot.costo, html: euro(tot.costo) }, { v: tot.margine, html: euro(tot.margine) }, { v: tot.marginePct, html: perc(tot.marginePct) }]}
            />
          </div>
        </div>
        <div className="alt-card">
          <div className="alt-card__head"><h2 className="alt-card__title" title={t('mar.costiTip')}>{t('mar.costiOp')}</h2></div>
          <div className="alt-card__body">
            <TabellaOrdinabile
              colonne={[{ nome: t('mar.voce') }, { nome: `${t('sm.costo')} ${t('sp.anno')}`, num: true }, { nome: t('mar.quota'), num: true }]}
              righe={p.costiOperativi.map((c) => ({
                key: c.id,
                celle: [
                  { v: c.nome },
                  { v: c.costo, html: euro(c.costo) },
                  { v: c.quota, html: (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end' }}>
                      <span style={{ display: 'inline-block', width: 96, height: 8, borderRadius: 4, background: 'var(--line-soft)' }}>
                        <span style={{ display: 'block', width: `${c.quota * 100}%`, height: '100%', borderRadius: 4, background: 'var(--surface-brand)' }} />
                      </span>{perc(c.quota)}
                    </span>
                  ) }
                ]
              }))}
              totale={[{ v: t('sm.totale') }, { v: tot.canone.costo, html: euro(tot.canone.costo) }, { v: 1, html: perc(p.costiOperativi.length ? 1 : 0) }]}
            />
          </div>
        </div>
      </main>
      <aside className="rail" aria-label="Obiettivo">
        <div className="rail__card" title={t('mar.obiettivoTip')}>
          <p className="rail__h">{t('mar.obiettivo')}</p>
          <div className="rail__stat"><span>{t('sm.marginePct')}</span><b>{perc(p.obiettivo)}</b></div>
          <div className="rail__stat"><span>{t('sm.setup')}</span><b>{perc(tot.setup.marginePct)}</b></div>
          <div className="rail__stat"><span>{t('re.licenza')}</span><b>{perc(tot.canone.marginePct)}</b></div>
          <div className="rail__stat"><span>{t('mar.sotto')}</span><b>{p.righe.filter((r) => r.inTotale && r.sotto).length}</b></div>
        </div>
      </aside>
    </div>
  );
}
