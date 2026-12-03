/**
 * Rinomina dei codici di scheda: S1 → S3, o lo scambio S1 ↔ S2.
 *
 * Il codice è l'identità dell'apparecchiatura (vedi `equipmentCodes.ts`): non lo si ricava dalla
 * posizione, quindi cambiarlo vuol dire riscrivere, tutti insieme, il codice e ogni punto che lo
 * cita. Tutto passa da qui, e la ragione è una sola: un riferimento dimenticato non dà errore,
 * aggancia in silenzio un'apparecchiatura all'altra. Chi aggiunge un campo che nomina un codice
 * lo aggiunge qui, e il test di andata e ritorno (`rinominaCodici.test.ts`) lo verifica.
 *
 * La mappa nomina solo codici PRINCIPALI (S1, C2, NS3…). I derivati seguono da soli perché
 * hanno tutti la forma `<principale>.<n>`: il disoleatore C1.1 e le sue valvole C1.2, C1.3;
 * gli scambiatori E1.1, E1.2; le valvole dei serbatoi S1.1 e dei serbatoi interni NS3.1.
 *
 * Cosa NON è qui: i documenti del fascicolo, che stanno in due tabelle con la colonna `codice` e
 * si rinominano lato database nella stessa transazione del salvataggio (RPC
 * `rinomina_codici_scheda`), con la stessa regola sul principale.
 */
import { EQUIPMENT_LIMITS } from '@/types'
import type { SchedaDatiCompleta } from '@/types/technicalSheet'
import type { AdditionalInfo, SchemaPreferenze } from '@/services/relazione/types'
import type { LayoutSalvato } from '@/services/schemaImpianto/persistenza'
import type { SchemaAccessorioDipendente, SchemaValvolaSicurezza } from '@/services/schemaImpianto/types'
import {
  collegamentiRisolti,
  improntaPreferenze,
  preferenzeRisolteDaScheda,
} from '@/services/schemaImpianto/preferenze'
import {
  CHILD_ARRAYS,
  LINKED_ARRAYS,
  PARENT_ARRAYS,
  parseCode,
} from '@/services/fascicolo/codiciScheda'
import { compareCodes } from '@/utils/equipmentCodes'

/** Codice principale vecchio → nuovo. Uno scambio ha due voci, una rinomina una. */
export type MappaCodici = Record<string, string>

export type ArrayPrincipale = (typeof PARENT_ARRAYS)[number]

/**
 * Il codice dopo la rinomina. Tocca solo stringhe che sono esattamente un codice il cui principale
 * è nella mappa: gli id riservati dello schema (`UTENZE`, `bp1`, `M-…`) e il testo libero passano
 * intatti, e `SEP1` non viene mai scambiato per `S1` perché si confronta il principale intero.
 */
export function rinominaCodice(codice: string, mappa: MappaCodici): string {
  if (typeof codice !== 'string') return codice
  const p = parseCode(codice)
  if (!p) return codice
  const nuovo = mappa[`${p.prefix}${p.num}`]
  if (!nuovo) return codice
  return p.sub !== undefined ? `${nuovo}.${p.sub}` : nuovo
}

/** I codici fra cui scegliere per un'apparecchiatura: stesso prefisso, entro il massimo del tipo. */
export function codiciDisponibili(
  scheda: Partial<SchedaDatiCompleta>,
  array: ArrayPrincipale,
  attuale: string
): { codice: string; occupato: boolean }[] {
  const { prefix, max } = EQUIPMENT_LIMITS[array]
  const presenti = new Set(((scheda as any)[array] ?? []).map((r: any) => r?.codice))
  const out: { codice: string; occupato: boolean }[] = []
  for (let n = 1; n <= max; n++) {
    const codice = `${prefix}${n}`
    if (codice === attuale) continue
    out.push({ codice, occupato: presenti.has(codice) })
  }
  return out
}

/**
 * La mappa per portare `da` su `a`: una voce se `a` è libero, due (lo scambio) se è già preso.
 * Rifiuta ciò che la normalizzazione non accetterebbe — un prefisso diverso, un numero fuori dal
 * massimo del tipo — perché al primo caricamento lo riscriverebbe comunque.
 */
export function mappaPerRinomina(
  scheda: Partial<SchedaDatiCompleta>,
  array: ArrayPrincipale,
  da: string,
  a: string
): MappaCodici {
  const { prefix, max } = EQUIPMENT_LIMITS[array]
  const pa = parseCode(a)
  if (!pa || pa.sub !== undefined || pa.prefix !== prefix || pa.num < 1 || pa.num > max) {
    throw new Error(`Codice non ammesso per questo tipo: ${a}`)
  }
  const righe: any[] = (scheda as any)[array] ?? []
  if (!righe.some((r) => r?.codice === da)) throw new Error(`Apparecchiatura ${da} non trovata`)
  if (da === a) return {}
  return righe.some((r) => r?.codice === a) ? { [da]: a, [a]: da } : { [da]: a }
}

/**
 * La scheda con i codici rinominati. Gli array principali toccati si riordinano per codice:
 * relazione e tabelle li scorrono nell'ordine dell'array, e dopo uno scambio S1 ↔ S2 l'utente si
 * aspetta S1 prima di S2. Gli effetti di quel riordino sullo schema li neutralizza
 * `rinominaAdditionalInfo`.
 */
export function rinominaScheda<T extends Partial<SchedaDatiCompleta>>(scheda: T, mappa: MappaCodici): T {
  if (Object.keys(mappa).length === 0) return scheda
  const r = (c: string) => rinominaCodice(c, mappa)
  const out: Record<string, any> = { ...scheda }

  for (const array of PARENT_ARRAYS) {
    const righe = out[array]
    if (!Array.isArray(righe)) continue
    let toccato = false
    const nuove = righe.map((riga: any) => {
      const codice = r(riga?.codice)
      if (codice === riga?.codice) return riga
      toccato = true
      return { ...riga, codice }
    })
    out[array] = toccato ? [...nuove].sort((x, y) => compareCodes(x?.codice, y?.codice)) : nuove
  }

  for (const { array, ref } of CHILD_ARRAYS) {
    if (!Array.isArray(out[array])) continue
    out[array] = out[array].map((riga: any) => ({ ...riga, codice: r(riga?.codice), [ref]: r(riga?.[ref]) }))
  }

  for (const { array, ref } of LINKED_ARRAYS) {
    if (!Array.isArray(out[array])) continue
    out[array] = out[array].map((riga: any) => ({ ...riga, [ref]: r(riga?.[ref]) }))
  }

  // «Protetto dalle valvole»: posizioni (S1.1, C1.2…) che seguono il loro recipiente.
  for (const array of ['scambiatori', 'recipienti_filtro'] as const) {
    if (!Array.isArray(out[array])) continue
    out[array] = out[array].map((riga: any) =>
      Array.isArray(riga?.valvole_protezione)
        ? { ...riga, valvole_protezione: riga.valvole_protezione.map(r) }
        : riga
    )
  }

  return out as T
}

const uguali = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i])

/** Rinomina chiavi e/o valori di un record senza toccare il resto. */
const rinominaChiavi = <V>(o: Record<string, V> | undefined, r: (c: string) => string, valore = (v: V) => v) =>
  o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [r(k), valore(v)])) : o

function rinominaPreferenze(p: SchemaPreferenze | undefined, r: (c: string) => string): SchemaPreferenze | undefined {
  if (!p) return p
  return {
    ...p,
    ...(p.ordineCompressori ? { ordineCompressori: p.ordineCompressori.map(r) } : {}),
    ...(p.ordineLinea ? { ordineLinea: p.ordineLinea.map(r) } : {}),
    ...(p.ordineStadi ? { ordineStadi: p.ordineStadi.map(r) } : {}),
    ...(p.ordineSerbatoi ? { ordineSerbatoi: p.ordineSerbatoi.map(r) } : {}),
    ...(p.condense ? { condense: rinominaChiavi(p.condense, r) } : {}),
    ...(p.bypass ? { bypass: p.bypass.map((g) => ({ ...g, stadi: (g.stadi ?? []).map(r) })) } : {}),
  }
}

const rinominaValvole = (vs: SchemaValvolaSicurezza[] | undefined, r: (c: string) => string) =>
  vs?.map((v) => ({ ...v, codice: r(v.codice) }))

const rinominaAccessorio = (a: SchemaAccessorioDipendente | undefined, r: (c: string) => string) =>
  a ? { ...a, codice: r(a.codice), valvoleSicurezza: rinominaValvole(a.valvoleSicurezza, r) ?? [] } : a

/**
 * Il disegno segue le apparecchiature: ogni nodo tiene la propria posizione e cambia solo nome,
 * così chi corregge una numerazione sbagliata ritrova lo stesso schema con le sigle giuste.
 */
function rinominaLayout(l: LayoutSalvato, r: (c: string) => string): LayoutSalvato {
  return {
    ...l,
    nodi: l.nodi.map((n) => ({
      ...n,
      id: r(n.id),
      valvoleSicurezza: rinominaValvole(n.valvoleSicurezza, r) ?? [],
      ...(n.accessorio ? { accessorio: rinominaAccessorio(n.accessorio, r) } : {}),
      ...(n.accessoriAggiuntivi
        ? { accessoriAggiuntivi: n.accessoriAggiuntivi.map((a) => rinominaAccessorio(a, r)!) }
        : {}),
    })),
    archi: l.archi.map((a) => ({
      ...a,
      da: { ...a.da, nodo: r(a.da.nodo) },
      a: { ...a.a, nodo: r(a.a.nodo) },
    })),
  }
}

/** Rinomina ogni stringa di un valore JSON: per l'impronta, quando non si può ricalcolare. */
const rinominaJson = (v: unknown, r: (c: string) => string): unknown => {
  if (typeof v === 'string') return r(v)
  if (Array.isArray(v)) return v.map((x) => rinominaJson(x, r))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rinominaJson(x, r)]))
  return v
}

/**
 * `additional_info` con i codici rinominati.
 *
 * Servono le due schede, prima e dopo, perché alcuni dati dello schema hanno un default che
 * dipende dalla POSIZIONE nell'array (l'ordine della linea, il «primo serbatoio» a cui si
 * collegano i compressori), e `rinominaScheda` riordina. Dove il riordino cambierebbe quel
 * default, il valore di prima si fissa in modo esplicito: il disegno salvato non deve scoprirsi
 * diverso dalle scelte che dichiara.
 */
export function rinominaAdditionalInfo(
  info: AdditionalInfo | undefined,
  mappa: MappaCodici,
  schedaPrima: SchedaDatiCompleta,
  schedaDopo: SchedaDatiCompleta
): AdditionalInfo | undefined {
  if (!info || Object.keys(mappa).length === 0) return info
  const r = (c: string) => rinominaCodice(c, mappa)
  const out: AdditionalInfo = { ...info }

  if (info.compressoriGiri) out.compressoriGiri = rinominaChiavi(info.compressoriGiri, r)
  if (info.spessimetrica) out.spessimetrica = info.spessimetrica.map(r)

  // Collegamenti compressori → serbatoi: chiavi e valori. Se il default («tutti al primo
  // serbatoio») dopo il riordino punterebbe altrove, si fissano quelli che valevano prima.
  let collegamenti = rinominaChiavi(info.collegamentiCompressoriSerbatoi, r, (vs) => (vs ?? []).map(r))
  const collegamentiAttesi = rinominaChiavi(
    collegamentiRisolti(schedaPrima, info.collegamentiCompressoriSerbatoi), r, (vs) => vs.map(r)
  )!
  const collegamentiDopo = collegamentiRisolti(schedaDopo, collegamenti)
  const cambiati = Object.keys(collegamentiAttesi).some(
    (k) => !uguali(collegamentiAttesi[k], collegamentiDopo[k] ?? [])
  )
  if (cambiati) collegamenti = collegamentiAttesi
  if (collegamenti) out.collegamentiCompressoriSerbatoi = collegamenti

  // Preferenze dello schema: rinominate, e con l'ordine fissato se il riordino lo cambierebbe.
  // Senza disegno né preferenze salvate non c'è niente da tenere coerente: valgono i default.
  const risoltePrima = preferenzeRisolteDaScheda(schedaPrima, info.schemaPreferenze)
  let preferenze = rinominaPreferenze(info.schemaPreferenze, r)
  if (info.schemaLayout || info.schemaPreferenze) {
    const compressoriAttesi = risoltePrima.ordineCompressori.map(r)
    const lineaAttesa = risoltePrima.ordineLinea.map(r)
    const risolteDopo = preferenzeRisolteDaScheda(schedaDopo, preferenze)
    if (!uguali(risolteDopo.ordineCompressori, compressoriAttesi)) {
      preferenze = { ...preferenze, ordineCompressori: compressoriAttesi }
    }
    if (!uguali(risolteDopo.ordineLinea, lineaAttesa)) {
      preferenze = { ...preferenze, ordineLinea: lineaAttesa }
    }
  }
  if (preferenze) out.schemaPreferenze = preferenze

  if (info.schemaLayout) {
    const layout = rinominaLayout(info.schemaLayout, r)
    const impronta = info.schemaLayout.preferenzeApplicate
    if (impronta) {
      // Un disegno allineato alle proprie scelte resta allineato: l'impronta si ricalcola (le
      // condense vi stanno in ordine alfabetico, che uno scambio può alterare). Uno che non lo era
      // resta non allineato: si rinominano i codici e l'avviso «Rigenera da capo» resta dov'era.
      layout.preferenzeApplicate =
        impronta === improntaPreferenze(risoltePrima)
          ? improntaPreferenze(preferenzeRisolteDaScheda(schedaDopo, preferenze))
          : JSON.stringify(rinominaJson(JSON.parse(impronta), r))
    }
    out.schemaLayout = layout
  }

  return out
}
