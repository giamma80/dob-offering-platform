import type { Config, Offerta } from './types';
import { specchiettoManager } from './manager';

/* Cruscotto margini e costi operativi: le offerte lette insieme, a valori previsti.
   Per ogni offerta si prende lo scenario principale (SaaS, o on-premise se è l'unico) nei totali;
   un secondo scenario compare come riga a parte, fuori dai totali. */
export interface OffertaPortafoglio { id: string; cliente: string; stato: string; approccio: 'saas' | 'on_premise' | 'entrambi'; dati: Offerta }

export interface Valori { prezzo: number; costo: number; margine: number; marginePct: number }

export interface RigaMargine extends Valori {
  id: string; cliente: string; stato: string; scenario: 'saas' | 'on_premise';
  setup: Valori; canone: Valori;
  /** margine sul venduto del primo anno sotto l'obiettivo di sistema */
  sotto: boolean;
  /** conta nei totali del portafoglio */
  inTotale: boolean;
}

export interface VoceCostoOperativo { id: string; nome: string; costo: number; quota: number }

export interface Portafoglio {
  righe: RigaMargine[];
  totale: Valori & { setup: Valori; canone: Valori };
  /** costi ricorrenti annui sommati sulle offerte nei totali, dal più alto */
  costiOperativi: VoceCostoOperativo[];
  /** obiettivo di margine sul venduto (parametro di sistema) */
  obiettivo: number;
}

const valori = (prezzo: number, costo: number): Valori => ({ prezzo, costo, margine: prezzo - costo, marginePct: prezzo ? (prezzo - costo) / prezzo : 0 });
const somma = (a: Valori, b: Valori): Valori => valori(a.prezzo + b.prezzo, a.costo + b.costo);
const zero = valori(0, 0);

export function portafoglio(cfgPer: (o: OffertaPortafoglio) => Config, offerte: OffertaPortafoglio[]): Portafoglio {
  const righe: RigaMargine[] = [];
  const costi = new Map<string, { nome: string; costo: number }>();
  let setup = zero, canone = zero, obiettivo = 0;
  for (const o of offerte) {
    const cfg = cfgPer(o);
    obiettivo = obiettivo || cfg.margineVenduto;
    const scenari = (['saas', 'on_premise'] as const).filter((x) => x === 'saas' ? o.approccio !== 'on_premise' : o.approccio !== 'saas');
    scenari.forEach((sc, i) => {
      const m = specchiettoManager(cfg, o.dati, sc);
      const v = valori(m.primoAnno.prezzo, m.primoAnno.costo);
      const inTotale = i === 0;
      righe.push({
        id: o.id, cliente: o.cliente, stato: o.stato, scenario: sc, ...v,
        setup: valori(m.setup.prezzo, m.setup.costo), canone: valori(m.canone.prezzo, m.canone.costo),
        sotto: v.marginePct < cfg.margineVenduto - 0.0005, inTotale
      });
      if (!inTotale) return;
      setup = somma(setup, valori(m.setup.prezzo, m.setup.costo));
      canone = somma(canone, valori(m.canone.prezzo, m.canone.costo));
      for (const c of m.canone.costi) {
        const k = costi.get(c.id) ?? { nome: c.nome ?? c.id, costo: 0 };
        k.costo += c.costo; costi.set(c.id, k);
      }
    });
  }
  const tot = [...costi.values()].reduce((a, c) => a + c.costo, 0);
  const costiOperativi = [...costi.entries()].map(([id, c]) => ({ id, nome: c.nome, costo: c.costo, quota: tot ? c.costo / tot : 0 }))
    .sort((a, b) => b.costo - a.costo);
  return { righe, totale: { ...somma(setup, canone), setup, canone }, costiOperativi, obiettivo };
}
