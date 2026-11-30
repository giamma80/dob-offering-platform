import type { Config, FiguraId, Offerta, Quota, RigaGg, Scaglione, Sistema } from './types';

/* Regole di calcolo DOB, versione 2. Riferimento: docs/design-v2.md §5–§7, §13–§14.

   - tariffa = costo ÷ (1 − margine sul venduto), arrotondata al centesimo (listino)
   - costi condivisi ricorrenti ÷ (N + 1), N = clienti già attivi
   - tre voci per il cliente: Messa in opera, Adeguamento infrastruttura, Canone annuo */

export const r2 = (v: number) => Math.round(v * 100) / 100;

export interface Riga extends RigaGg {
  costo: number;
  prezzo: number;
}

export interface Blocco {
  righe: Riga[];
  quote: Riga[];
  gg: number;
  costo: number;
  prezzo: number;
}

export interface VoceRicorrente { id: string; nome: string; costo: number }

export interface Scenario {
  attivo: boolean;
  /** setup = base applicativa con le sue voci parametriche + adeguamento dell'infrastruttura (voce libera) */
  setup: Blocco & { reevoServizi: number; infrastruttura: Riga[] };
  customizzazione: Blocco;
  /** messa in opera = base applicativa + customizzazioni + voci parametriche (senza infrastruttura) */
  messaInOpera: { gg: number; costo: number; prezzo: number };
  /** adeguamento dell'infrastruttura: target CI/CD on-premise o ambienti SaaS, più i servizi una tantum ReeVo; fuori dalle voci parametriche */
  infrastruttura: { gg: number; costo: number; prezzo: number };
  licenza: { totale: number; software: number; consumo: number; manutenzione: number; aiRifatturata: number };
  ricorrenti: VoceRicorrente[];
  costoRicorrente: number;
  primoAnno: { prezzo: number; costo: number; margine: number; marginePct: number };
  annuo: { margine: number; marginePct: number };
  soglia: number;            // canone minimo: sotto, avviso
  sottoSoglia: boolean;
  /** prezzi di riferimento per le due leve: pareggio (margine zero) e minimo per il margine desiderato.
     Canone: valore della leva software; setup: prezzo di messa in opera, con customizzazioni e infrastruttura. */
  soglie: { canone: { pareggio: number; obiettivo: number }; setup: { pareggio: number; obiettivo: number } };
  /** prezzo del setup a listino, prima di un eventuale prezzo scelto a mano */
  setupListino: number;
}

export interface Risultato {
  tariffe: Record<FiguraId, number>;
  n: number;
  consumo: {
    fasce: (Scaglione & { tx: number; importo: number; marginePct?: number; sottoMargine?: boolean })[]; totale: number;
    modello: 'costo' | 'listino'; costoPratica: number; prezzoBase: number;
  };
  /** pratiche dell'offerta più quelle già impegnate dai clienti attivi, contro la capacità dell'infrastruttura */
  capacita: { totale: number; impegnate: number; usata: number; supera: boolean } | null;
  aiAnno: number;
  saas: Scenario;
  onPremise: Scenario;
  /** voci una tantum dai vincoli (es. supporto on demand): si quotano a parte, fuori dal primo anno */
  vincoliUnaTantum: Riga[];
}

export function tariffe(cfg: Config, o: Offerta): Record<FiguraId, number> {
  const m = o.prezzo.margineVenduto;
  return Object.fromEntries(
    cfg.figure.map((f) => [f.id, o.prezzo.tariffe[f.id] ?? (m >= 1 ? 0 : r2(f.costo / (1 - m)))])
  ) as Record<FiguraId, number>;
}

function costoFigura(cfg: Config, id: FiguraId) {
  return cfg.figure.find((f) => f.id === id)?.costo ?? 0;
}

function riga(cfg: Config, t: Record<FiguraId, number>, v: RigaGg): Riga {
  return { ...v, costo: v.gg * costoFigura(cfg, v.figura), prezzo: v.gg * t[v.figura] };
}

/** Quote a cascata: ognuna si applica al cumulato che la precede. */
function blocco(cfg: Config, t: Record<FiguraId, number>, voci: RigaGg[], quote: Quota[], pct: Offerta['stima']['quote']): Blocco {
  const righe = voci.map((v) => riga(cfg, t, v));
  let gg = righe.reduce((a, r) => a + r.gg, 0);
  const qs = quote.map((q) => {
    const qgg = Math.round(gg * (pct[q.id] ?? q.pct));
    gg += qgg;
    return riga(cfg, t, { id: q.id, nome: q.nome, gg: qgg, figura: q.figura });
  });
  const tutte = [...righe, ...qs];
  return {
    righe, quote: qs, gg,
    costo: tutte.reduce((a, r) => a + r.costo, 0),
    prezzo: tutte.reduce((a, r) => a + r.prezzo, 0)
  };
}

export function consumo(scaglioni: Scaglione[], volume: number) {
  const fasce = scaglioni.map((s) => {
    const alto = s.a === null ? Infinity : s.a;
    const tx = Math.max(0, Math.min(volume, alto) - s.da + 1);
    return { ...s, tx, importo: tx * s.prezzo };
  });
  return { fasce, totale: fasce.reduce((a, f) => a + f.importo, 0) };
}

/* ------------------------------------------------------------------ moduli DOB */

/** Moduli inclusi: tutti nella piattaforma completa, quelli scelti in configurazione light. */
/** OCR document management incluso nell'offerta (di default sì). */
export function ocrIncluso(o: Offerta): boolean {
  return o.assessment.ocr !== false;
}

/** Documenti per transazione che la piattaforma analizza: zero se l'OCR è spento. */
export function documentiAnalizzati(o: Offerta): number {
  return ocrIncluso(o) ? o.assessment.documentiPerPratica : 0;
}

export function moduliAttivi(cfg: Config, o: Offerta): string[] {
  const mod = (cfg.moduli ?? []).filter((m) => m.id !== 'ocr' || ocrIncluso(o));
  if (!o.assessment.light) return mod.map((m) => m.id);
  return mod.filter((m) => m.nativo || (o.assessment.moduli ?? []).includes(m.id)).map((m) => m.id);
}

/** Quota dell'impianto pagata: somma dei pesi dei moduli inclusi sul totale (1 = piattaforma completa). */
export function fattoreImpianto(cfg: Config, o: Offerta): number {
  const mod = cfg.moduli ?? [];
  const tot = mod.reduce((a, m) => a + m.peso, 0);
  if ((!o.assessment.light && ocrIncluso(o)) || !tot) return 1;
  const att = moduliAttivi(cfg, o);
  return mod.filter((m) => att.includes(m.id)).reduce((a, m) => a + m.peso, 0) / tot;
}

/** Il modulo spento che blocca una voce di catalogo, se c'è. Una voce condivisa da più moduli
   (es. Cleverchain: Screening AML e Rischio di Credito) resta disponibile finché almeno uno è incluso. */
export function moduloBloccante(cfg: Config, o: Offerta, tipo: 'connettori' | 'integrazioni', id: string) {
  const att = moduliAttivi(cfg, o);
  const legati = (cfg.moduli ?? []).filter((m) => (m[tipo] ?? []).includes(id));
  if (!legati.length || legati.some((m) => att.includes(m.id))) return null;
  return legati[0];
}

/** Base applicativa (impianto della piattaforma), ridotta in proporzione ai moduli inclusi. */
export function vociBase(cfg: Config, o: Offerta): RigaGg[] {
  const f = fattoreImpianto(cfg, o);
  return o.stima.base.map((b) => ({ ...b, gg: f === 1 ? b.gg : Math.round(b.gg * f * 10) / 10 }));
}

/** Sistemi da integrare normalizzati: accetta anche il formato precedente (solo nome). */
export function sistemi(o: Offerta): Sistema[] {
  return (o.assessment.sistemi ?? []).map((x, i) =>
    typeof x === 'string' ? { id: `sis-${i}-${x.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, nome: x, complessita: 'media' as const, tipo: 'altri' as const } : x);
}

/** Connettore di catalogo che copre davvero un sistema (selezionabile: non bloccato da moduli, sezione accesa). */
export function coperturaSistema(cfg: Config, o: Offerta, s: Sistema): string | null {
  if (!s.copertoDa) return null;
  if ((o.soluzione.sezioniOff ?? []).includes('connettori')) return null;
  if (!cfg.catalogo.connettori.some((c) => c.id === s.copertoDa)) return null;
  if (moduloBloccante(cfg, o, 'connettori', s.copertoDa)) return null;
  return s.copertoDa;
}

/** Voci di customizzazione, ognuna con gruppo e origine. La base applicativa non è qui: sta nel setup.
   1. integrazioni: una per sistema da integrare non coperto da un connettore
   2. catalogo: connettori e integrazioni scelti (o che coprono un sistema), voci custom di Soluzione
   3. moduli: voci fisse e opzioni a classi dei moduli inclusi
   4. stima: voci aggiunte dal delivery */
export function vociCustomizzazione(cfg: Config, o: Offerta): RigaGg[] {
  const gg = (id: string, def: number) => o.stima.gg[id] ?? def;
  const sso = !!o.vincoli.sso;
  const off = o.soluzione.sezioniOff ?? [];
  const conOn = !off.includes('connettori'), intOn = !off.includes('integrazioni');
  const att = moduliAttivi(cfg, o);
  const nomeModulo = (tipo: 'connettori' | 'integrazioni', id: string) =>
    (cfg.moduli ?? []).find((m) => att.includes(m.id) && (m[tipo] ?? []).includes(id))?.nome;

  /* 1. sistemi */
  const sis = sistemi(o);
  const coperture = new Map<string, string[]>();
  const integrazioniSistema: RigaGg[] = [];
  const is = cfg.integrazioneSistema ?? { bassa: 5, media: 10, alta: 20, figura: 'dev' as const };
  for (const s of sis) {
    const c = coperturaSistema(cfg, o, s);
    if (c) coperture.set(c, [...(coperture.get(c) ?? []), s.nome]);
    else integrazioniSistema.push({
      id: s.id, nome: `Integrazione ${s.nome}`, gg: gg(s.id, is[s.complessita] ?? is.media), figura: is.figura,
      gruppo: 'integrazioni', origine: `sistema:${s.nome}`
    });
  }

  /* 2. catalogo */
  const con = conOn ? cfg.catalogo.connettori.filter((c) =>
    (o.soluzione.connettori.includes(c.id) || coperture.has(c.id)) && !moduloBloccante(cfg, o, 'connettori', c.id)) : [];
  const int = intOn ? cfg.catalogo.integrazioni.filter(
    (c) => o.soluzione.integrazioni.includes(c.id) && (c.vincolo !== 'sso' || sso) && !moduloBloccante(cfg, o, 'integrazioni', c.id)
  ) : [];
  const catalogo: RigaGg[] = [
    ...con.map((c) => ({ id: c.id, nome: c.nome, gg: gg(c.id, c.gg), figura: c.figura, gruppo: 'catalogo' as const,
      origine: coperture.has(c.id) ? `copre:${coperture.get(c.id)!.join(', ')}` : nomeModulo('connettori', c.id) ? `modulo:${nomeModulo('connettori', c.id)}` : 'catalogo' })),
    ...int.map((c) => ({ id: c.id, nome: c.nome, gg: gg(c.id, c.gg), figura: c.figura, gruppo: 'catalogo' as const,
      origine: c.vincolo === 'sso' ? 'vincolo:SSO' : nomeModulo('integrazioni', c.id) ? `modulo:${nomeModulo('integrazioni', c.id)}` : 'catalogo' })),
    ...(conOn ? o.soluzione.connettoriCustom : []).map((c) => ({ ...c, gruppo: 'catalogo' as const, origine: 'soluzione' })),
    ...(intOn ? o.soluzione.integrazioniCustom : []).map((c) => ({ ...c, gruppo: 'catalogo' as const, origine: 'soluzione' }))
  ];

  /* 3. moduli */
  const moduli: RigaGg[] = [];
  for (const m of cfg.moduli ?? []) {
    if (!att.includes(m.id)) continue;
    if (m.customizzazione) moduli.push({ ...m.customizzazione, gg: gg(m.customizzazione.id, m.customizzazione.gg), gruppo: 'moduli', origine: `modulo:${m.nome}` });
    const op = m.opzioneClassi, scelta = o.assessment.opzioniModuli?.[m.id];
    if (op && scelta?.attiva) {
      const def = op.impianto + op.perClasse * Math.max(0, scelta.classi);
      moduli.push({ id: op.id, nome: `${op.nome} · ${scelta.classi} classi`, gg: gg(op.id, def), figura: op.figura, gruppo: 'moduli', origine: `modulo:${m.nome}` });
    }
  }

  /* 4. aggiunte in stima */
  const extra = (o.stima.extra ?? []).map((c) => ({ ...c, gruppo: 'stima' as const, origine: 'stima' }));

  return [...integrazioniSistema, ...catalogo, ...moduli, ...extra];
}

export function calcola(cfg: Config, o: Offerta): Risultato {
  const t = tariffe(cfg, o);
  const m = o.prezzo.margineVenduto;
  const cc = cfg.costiCondivisi;
  const n = Math.max(1, cc.clientiAttivi + 1);
  const volume = o.assessment.volumeAnnuo;
  const quoteCust = cfg.quote.filter((q) => q.ambito === 'customizzazione');
  /* le voci parametriche del setup (testing, PM, contingenza, garanzia) si applicano alla sola base applicativa */
  const quoteSetup = cfg.quote;
  const base = vociBase(cfg, o);
  /* setup = base con le voci parametriche, più l'adeguamento dell'infrastruttura come voce libera */
  const setupCon = (infra: RigaGg[]) => {
    const b = blocco(cfg, t, base, quoteSetup, o.stima.quote);
    const ri = infra.map((v) => riga(cfg, t, v));
    return {
      ...b, righe: [...b.righe, ...ri], infrastruttura: ri,
      gg: b.gg + ri.reduce((a, r) => a + r.gg, 0),
      costo: b.costo + ri.reduce((a, r) => a + r.costo, 0),
      prezzo: b.prezzo + ri.reduce((a, r) => a + r.prezzo, 0)
    };
  };

  /* Customizzazione: identica nei due scenari */
  const customizzazione = blocco(cfg, t, vociCustomizzazione(cfg, o), quoteCust, o.stima.quote);

  /* Setup SaaS: ambienti sul nostro cloud + quota dei servizi ReeVo */
  const amb = cfg.catalogo.ambientiSaas;
  const setupSaasBase = setupCon(
    [{ id: 'ambienti-saas', nome: 'Ambienti SaaS', gg: o.stima.gg['ambienti-saas'] ?? amb.numero * amb.ggPerAmbiente, figura: amb.figura }]);
  const reevoServizi = cc.reevoServiziUnaTantum / n;
  const setupSaas = {
    ...setupSaasBase,
    reevoServizi,
    costo: setupSaasBase.costo + reevoServizi,
    prezzo: setupSaasBase.prezzo + (m >= 1 ? 0 : reevoServizi / (1 - m))
  };

  /* Setup on-premise: adeguamento al target CI/CD del cliente, voce libera */
  const target = cfg.catalogo.cicd.find((c) => c.id === o.soluzione.cicd) ?? cfg.catalogo.cicd[0];
  const cicdOn = !(o.soluzione.sezioniOff ?? []).includes('cicd');
  const setupOnp = { ...setupCon(cicdOn
    ? [{ id: target.id, nome: `Adeguamento ${target.nome}`, gg: o.stima.gg[target.id] ?? target.gg, figura: target.figura }] : []), reevoServizi: 0 };

  const aiAnno = volume * documentiAnalizzati(o) * cfg.ai.perDocumento;

  /* Vincoli */
  const attivo = (id: string) => !!o.vincoli[id as keyof Offerta['vincoli']];
  const importoVincolo = (id: string, def: number) => o.importiVincoli[id as keyof Offerta['importiVincoli']] ?? def;
  const vincoliUnaTantum: Riga[] = [];
  const ricVincoli = (licenza: number): VoceRicorrente[] => {
    const out: VoceRicorrente[] = [];
    for (const v of cfg.vincoli) {
      if (!attivo(v.id)) continue;
      const e = v.effetto;
      if (e.tipo === 'ricorrente_fisso') out.push({ id: v.id, nome: v.nome, costo: importoVincolo(v.id, e.importo) });
      if (e.tipo === 'ricorrente_pct_licenza') out.push({ id: v.id, nome: `Riserva ${v.nome}`, costo: importoVincolo(v.id, licenza * e.pct) });
    }
    return out;
  };
  /* Modello "costo": il prezzo del consumo e il canone discendono dal costo, in modo che il margine sia quello dichiarato.
     Le riserve in percentuale della licenza (penali KPI) stringono il divisore; i vincoli fissi si sommano al costo del canone. */
  const costoModello = cfg.consumo?.modello === 'costo';
  const costoPratica = documentiAnalizzati(o) * cfg.ai.perDocumento + (cfg.consumo?.costoExtraPratica ?? 0);
  const fissiVincoli = cfg.vincoli.reduce((a, v) => {
    if (!attivo(v.id)) return a;
    if (v.effetto.tipo === 'ricorrente_fisso') return a + importoVincolo(v.id, v.effetto.importo);
    if (v.effetto.tipo === 'ricorrente_pct_licenza' && o.importiVincoli[v.id as keyof Offerta['importiVincoli']] !== undefined) return a + importoVincolo(v.id, 0);
    return a;
  }, 0);
  const riservaPct = cfg.vincoli.reduce((a, v) =>
    attivo(v.id) && v.effetto.tipo === 'ricorrente_pct_licenza' && o.importiVincoli[v.id as keyof Offerta['importiVincoli']] === undefined ? a + v.effetto.pct : a, 0);
  const divisore = Math.max(0.01, 1 - m - riservaPct);
  const prezzoBase = costoModello && m < 1 ? costoPratica / divisore : 0;
  const scaglioniEff = costoModello
    ? o.prezzo.scaglioni.map((s) => ({ ...s, prezzo: r2(prezzoBase * (1 - (s.sconto ?? 0))) }))
    : o.prezzo.scaglioni;
  const consBase = consumo(scaglioniEff, volume);
  const minimo = cfg.consumo?.margineMinimo ?? 0;
  const cons = {
    ...consBase, modello: (costoModello ? 'costo' : 'listino') as 'costo' | 'listino', costoPratica, prezzoBase,
    fasce: consBase.fasce.map((f) => {
      if (!costoModello || !(f.prezzo > 0)) return f;
      const marginePct = 1 - riservaPct - costoPratica / f.prezzo;
      return { ...f, marginePct, sottoMargine: marginePct < minimo };
    })
  };
  for (const v of cfg.vincoli) {
    if (attivo(v.id) && v.effetto.tipo === 'una_tantum_gg') {
      vincoliUnaTantum.push(riga(cfg, t, { id: v.id, nome: v.nome, gg: v.effetto.gg, figura: v.effetto.figura }));
    }
  }

  /* SaaS */
  const ricBase: VoceRicorrente[] = [
    { id: 'reevo', nome: 'Accantonamento ReeVo, quota', costo: cc.reevo.reduce((a, r) => a + r.mese, 0) * 12 / n },
    { id: 'n8n',   nome: 'Canone n8n e OCR, quota',    costo: cc.n8nOcrMese * 12 / n },
    { id: 'ams',   nome: 'AMS ed esercizio, quota',     costo: cc.amsSaasAnno / n },
    { id: 'supp',  nome: 'Supporto interno ALTEN, quota', costo: cc.supportoAnno / n }
  ];
  const costoBaseSaas = ricBase.reduce((a, v) => a + v.costo, 0);
  /* canone calcolato dal costo: copre la quota dei costi condivisi e i vincoli fissi al margine dichiarato */
  const canoneCosto = m >= 1 ? 0 : r2((costoBaseSaas + fissiVincoli) / divisore);
  const canoneSaas = costoModello && !o.leve.canoneManuale ? canoneCosto : o.leve.canoneSaas;
  const licSaas = canoneSaas + cons.totale;
  /* nel modello "costo" l'AI e il costo variabile per pratica pesano sul SaaS */
  const ricAiSaas: VoceRicorrente[] = costoModello ? [{ id: 'ai', nome: 'Elaborazione AI e costo per pratica', costo: volume * costoPratica }] : [];
  const ricSaas = [...ricBase, ...ricAiSaas, ...ricVincoli(licSaas)];
  const saas = scenario(o.approccio !== 'on_premise', setupSaas, customizzazione,
    { totale: licSaas, software: canoneSaas, consumo: cons.totale, manutenzione: 0, aiRifatturata: 0 },
    ricSaas, costoModello ? canoneCosto : (m >= 1 ? 0 : costoBaseSaas / (1 - m)), canoneSaas,
    { ricAt: (lic) => [...ricBase, ...ricAiSaas, ...ricVincoli(lic)], altriLic: cons.totale, margine: m, setupManuale: o.leve.setupManuale });

  /* On-premise */
  const ai = o.leve.aiOnPremise;
  const man = o.leve.manutenzioneOnPremise;
  const costoMan = man.attiva ? man.gg * costoFigura(cfg, man.figura) : 0;
  const prezzoMan = man.attiva ? man.gg * t[man.figura] : 0;
  const aiRif = ai === 'proxy' && m < 1 ? aiAnno / (1 - m) : 0;
  const consOnp = o.prezzo.consumoOnPremise ? cons.totale : 0;
  const licOnp = o.leve.softwareOnPremise + prezzoMan + aiRif + consOnp;
  const ricOnpBase: VoceRicorrente[] = [
    ...(ai !== 'cliente' ? [{ id: 'ai', nome: ai === 'proxy' ? 'Elaborazione AI in proxy' : 'Elaborazione AI inclusa', costo: aiAnno }] : []),
    ...(man.attiva ? [{ id: 'manutenzione', nome: 'Manutenzione on-premise', costo: costoMan }] : [])
  ];
  const ricOnp: VoceRicorrente[] = [...ricOnpBase, ...ricVincoli(licOnp)];
  const onPremise = scenario(o.approccio !== 'saas', setupOnp, customizzazione,
    { totale: licOnp, software: o.leve.softwareOnPremise, consumo: consOnp, manutenzione: prezzoMan, aiRifatturata: aiRif },
    ricOnp, ai === 'incluso' ? aiAnno : 0, o.leve.softwareOnPremise,
    { ricAt: (lic) => [...ricOnpBase, ...ricVincoli(lic)], altriLic: prezzoMan + aiRif + consOnp, margine: m, setupManuale: o.leve.setupManuale });

  const cap = cfg.capacita;
  const capacita = cap ? { totale: cap.pratichePerAnno, impegnate: cap.praticheImpegnate, usata: cap.praticheImpegnate + volume,
    supera: cap.praticheImpegnate + volume > cap.pratichePerAnno } : null;
  return { tariffe: t, n, consumo: cons, capacita, aiAnno, saas, onPremise, vincoliUnaTantum };
}

function scenario(
  attivo: boolean,
  setup: Scenario['setup'],
  customizzazione: Blocco,
  licenza: Scenario['licenza'],
  ricorrenti: VoceRicorrente[],
  soglia: number,
  canone: number,
  opz: { ricAt: (lic: number) => VoceRicorrente[]; altriLic: number; margine: number; setupManuale?: number }
): Scenario {
  const setupListino = setup.prezzo + customizzazione.prezzo;
  ({ setup, customizzazione } = scalaPrezzi(setup, customizzazione, opz.setupManuale));
  const costoRicorrente = ricorrenti.reduce((a, v) => a + v.costo, 0);
  const infra = setup.infrastruttura;
  const reevoPrezzo = setup.prezzo - setup.righe.concat(setup.quote).reduce((a, r) => a + r.prezzo, 0);
  const infrastruttura = {
    gg: infra.reduce((a, r) => a + r.gg, 0),
    costo: infra.reduce((a, r) => a + r.costo, 0) + setup.reevoServizi,
    prezzo: infra.reduce((a, r) => a + r.prezzo, 0) + reevoPrezzo
  };
  const messaInOpera = {
    gg: setup.gg - infrastruttura.gg + customizzazione.gg,
    costo: setup.costo - infrastruttura.costo + customizzazione.costo,
    prezzo: setup.prezzo - infrastruttura.prezzo + customizzazione.prezzo
  };
  const prezzo = setup.prezzo + customizzazione.prezzo + licenza.totale;
  const costo = setup.costo + customizzazione.costo + costoRicorrente;
  return {
    attivo, setup, customizzazione, messaInOpera, infrastruttura, licenza, ricorrenti, costoRicorrente,
    primoAnno: { prezzo, costo, margine: prezzo - costo, marginePct: prezzo ? (prezzo - costo) / prezzo : 0 },
    annuo: {
      margine: licenza.totale - costoRicorrente,
      marginePct: licenza.totale ? (licenza.totale - costoRicorrente) / licenza.totale : 0
    },
    soglia,
    sottoSoglia: canone < soglia,
    soglie: {
      canone: sogliaCanone(opz.ricAt, opz.altriLic, opz.margine),
      setup: sogliaSetup(setup.costo + customizzazione.costo, opz.margine)
    },
    setupListino
  };
}

/** Il prezzo del setup scelto a mano scala in proporzione tutte le voci di prezzo; i costi non cambiano. */
function scalaPrezzi(setup: Scenario['setup'], cust: Blocco, prezzo: number | undefined) {
  const listino = setup.prezzo + cust.prezzo;
  if (prezzo === undefined || !(listino > 0)) return { setup, customizzazione: cust };
  const k = Math.max(0, prezzo) / listino;
  const mappa = new Map<Riga, Riga>();
  const sc = (r: Riga) => { const n = { ...r, prezzo: r.prezzo * k }; mappa.set(r, n); return n; };
  const righe = setup.righe.map(sc), quote = setup.quote.map(sc);
  const infrastruttura = setup.infrastruttura.map((r) => mappa.get(r) ?? sc(r));
  return {
    setup: { ...setup, righe, quote, infrastruttura, prezzo: setup.prezzo * k },
    customizzazione: { ...cust, righe: cust.righe.map(sc), quote: cust.quote.map(sc), prezzo: cust.prezzo * k }
  };
}

/** Costi ricorrenti come funzione affine della licenza (a + b·licenza): le riserve in % pesano sul prezzo,
   quindi il prezzo per un dato margine è a ÷ (1 − margine − b). Il risultato è il valore della sola leva software. */
function sogliaCanone(ricAt: (lic: number) => VoceRicorrente[], altriLic: number, margine: number) {
  const tot = (lic: number) => ricAt(lic).reduce((a, v) => a + v.costo, 0);
  const a = tot(0), b = (tot(1000) - a) / 1000;
  const prezzo = (mg: number) => Math.max(0, a / Math.max(0.01, 1 - mg - b) - altriLic);
  return { pareggio: r2(prezzo(0)), obiettivo: r2(prezzo(margine)) };
}

function sogliaSetup(costo: number, margine: number) {
  return { pareggio: r2(costo), obiettivo: r2(margine < 1 ? costo / (1 - margine) : costo) };
}

/** Margine cumulato su un orizzonte di anni (sostenibilità). */
export function cumulato(s: Scenario, anni: number, crescita = 0) {
  const out: { anno: number; ricavo: number; costo: number; margine: number }[] = [];
  let ricavo = s.setup.prezzo + s.customizzazione.prezzo;
  let costo = s.setup.costo + s.customizzazione.costo;
  for (let a = 1; a <= anni; a++) {
    const f = Math.pow(1 + crescita, a - 1);
    ricavo += s.licenza.software + (s.licenza.totale - s.licenza.software) * f;
    costo += s.costoRicorrente;
    out.push({ anno: a, ricavo, costo, margine: ricavo - costo });
  }
  return out;
}

/* ------------------------------------------------------------------ serie e composizioni
   Lettura nel tempo (grafico ad area) e lettura per composizione (barra spezzata) dello stesso dato. */

export interface PuntoMese { mese: number; unaTantum: number; licenza: number; extra: number; ricavo: number; costo: number; margine: number }

/** Ricavo e costo cumulati mese per mese sui mesi del contratto (default 36).
   Una tantum al mese 0, licenza e costi ricorrenti lineari, voci una tantum dai vincoli a fine contratto. */
export function serieMensile(s: Scenario, extra: Riga[], mesi = 36): PuntoMese[] {
  const una = s.setup.prezzo + s.customizzazione.prezzo;
  const costoUna = s.setup.costo + s.customizzazione.costo;
  const extraP = extra.reduce((a, r) => a + r.prezzo, 0);
  const extraC = extra.reduce((a, r) => a + r.costo, 0);
  return Array.from({ length: mesi + 1 }, (_, m) => {
    const licenza = (s.licenza.totale * m) / 12;
    const ex = m === mesi ? extraP : 0;
    const ricavo = una + licenza + ex;
    const costo = costoUna + (s.costoRicorrente * m) / 12 + (m === mesi ? extraC : 0);
    return { mese: m, unaTantum: una, licenza, extra: ex, ricavo, costo, margine: ricavo - costo };
  });
}

export interface Fetta { id: string; valore: number }

/** Composizione del ricavo sull'orizzonte: messa in opera, adeguamento dell'infrastruttura, canone annuo × anni, voci dai vincoli. */
export function composizioneRicavo(s: Scenario, extra: Riga[], anni = 3): Fetta[] {
  return [
    { id: 'messa', valore: s.messaInOpera.prezzo },
    { id: 'infra', valore: s.infrastruttura.prezzo },
    { id: 'licenza', valore: s.licenza.totale * anni },
    { id: 'extra', valore: extra.reduce((a, r) => a + r.prezzo, 0) }
  ];
}

/** Composizione del ricavo fra costi e margine sull'orizzonte. */
export function composizioneMargine(s: Scenario, extra: Riga[], anni = 3): Fetta[] {
  const giornate = s.setup.costo + s.customizzazione.costo + extra.reduce((a, r) => a + r.costo, 0);
  const ricorrenti = s.costoRicorrente * anni;
  const ricavo = composizioneRicavo(s, extra, anni).reduce((a, f) => a + f.valore, 0);
  return [
    { id: 'giornate', valore: giornate },
    { id: 'ricorrenti', valore: ricorrenti },
    { id: 'margine', valore: ricavo - giornate - ricorrenti }
  ];
}

/** Margine annuo SaaS al variare dei clienti sul multi-tenant (divisore N + 1). */
export function sensibilitaClienti(cfg: Config, o: Offerta, divisori: number[]) {
  return divisori.map((d) => {
    const c = { ...cfg, costiCondivisi: { ...cfg.costiCondivisi, clientiAttivi: Math.max(0, d - 1) } };
    const r = calcola(c, o);
    const quota = r.saas.ricorrenti.filter((v) => ['reevo', 'n8n', 'ams', 'supp'].includes(v.id)).reduce((a, v) => a + v.costo, 0);
    return { divisore: d, quotaRicorrente: quota, margineAnnuo: r.saas.annuo.margine };
  });
}
