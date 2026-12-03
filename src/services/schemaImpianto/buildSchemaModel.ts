/**
 * Costruzione del modello logico dello schema (nodi + archi) a partire dai dati già
 * presenti in scheda — nessuna posizione qui, solo la struttura. Vedi `types.ts` per le
 * convenzioni desunte dai blocchi AutoCAD reali su cosa diventa un nodo autonomo e cosa un
 * accessorio disegnato sul nodo genitore.
 *
 * Riusa `elencaValvole`/`codiciValvole*` da `utils/valvoleImpianto.ts`: stessa numerazione
 * (S1.1, C1.2, …) già usata dal motore della relazione, non reinventata qui.
 */
import type {
  Compressore,
  Essiccatore,
  Filtro,
  GeneratoreAzoto,
  SchedaDatiCompleta,
  Separatore,
} from '@/types/technicalSheet'
import { descrizioneEssiccatore, descrizioneFiltro, descrizioneSerbatoioGeneratore } from '@/types/technicalSheet'
import { elencaValvole } from '@/utils/valvoleImpianto'
import { compareCodes } from '@/utils/equipmentCodes'
import { eCapoDiMonte, eTeeBypass, linearizzaConBypass, nodoGiunzioneBypass, ultimoScavalcato } from './bypass'
import type { Tarature } from './libreria'
// `import type` e non un import di valore: `preferenze.ts` importa `ordinaCatenaTrattamento` e
// `scaricaCondensa` da QUI, e un import vero chiuderebbe il cerchio. I tipi spariscono in
// compilazione, quindi a runtime la dipendenza resta a senso unico.
import type { PreferenzeRisolte } from './preferenze'
import { ancoraDi } from './symbols'
import type {
  SchemaAccessorioDipendente,
  SchemaArco,
  SchemaArcoStile,
  SchemaGruppo,
  SchemaModel,
  SchemaNodo,
  SchemaSegnoTubo,
  SchemaValvolaSicurezza,
} from './types'

export interface BuildSchemaModelInput {
  scheda: SchedaDatiCompleta
  /** `AdditionalInfo.collegamentiCompressoriSerbatoi` — { C1: ['S1','S2'] }. */
  collegamentiCompressoriSerbatoi: Record<string, string[]>
  /**
   * Le scelte dell'operatore GIA' RISOLTE (`preferenzeRisolteDaScheda`). Assenti: i default di
   * sempre — ordine per rango di tipo, condense per tipo, nessun by-pass — cosi' una pratica che
   * non ha mai aperto il pannello genera esattamente come prima.
   */
  preferenze?: PreferenzeRisolte
  /**
   * La libreria dei simboli, da cui si legge l'ESISTENZA delle ancore e mai la loro geometria
   * (vedi `ancoraMandata`).
   */
  libreria?: Tarature
}

/** Etichetta di tabella nello stesso formato delle relazioni storiche: "Compressore KAESER Mod. CSD 90 SFC". */
function etichetta(descrizione: string, marca?: string, modello?: string): string {
  return [descrizione, marca?.trim(), modello?.trim() ? `Mod. ${modello.trim()}` : undefined]
    .filter((parte): parte is string => Boolean(parte))
    .join(' ')
}

function valvoleDiRecipiente(
  valvoleImpianto: ReturnType<typeof elencaValvole>,
  recipiente: string
): SchemaValvolaSicurezza[] {
  return valvoleImpianto
    .filter((v) => v.recipiente === recipiente)
    .map((v) => ({ codice: v.pos, etichetta: etichetta('Valvola di sicurezza', v.valvola.marca, v.valvola.modello) }))
}

function buildAccessorioDisoleatore(
  scheda: SchedaDatiCompleta,
  compressoreCodice: string,
  valvoleImpianto: ReturnType<typeof elencaValvole>
): SchemaAccessorioDipendente | undefined {
  const diso = (scheda.disoleatori ?? []).find((d) => d.compressore_associato === compressoreCodice)
  if (!diso) return undefined
  return {
    codice: diso.codice,
    etichetta: etichetta('Serbatoio disoleatore', diso.marca, diso.modello),
    valvoleSicurezza: valvoleDiRecipiente(valvoleImpianto, diso.codice),
  }
}

function buildCompressoreNodo(
  c: Compressore,
  scheda: SchedaDatiCompleta,
  valvoleImpianto: ReturnType<typeof elencaValvole>
): SchemaNodo {
  return {
    id: c.codice,
    tipo: 'compressore',
    etichetta: etichetta('Compressore', c.marca, c.modello),
    // I compressori non hanno un campo ubicazione proprio in scheda: stanno sempre fisicamente
    // in sala compressori, a differenza dei serbatoi che possono essere spostati in linea.
    gruppo: 'SALA_COMPRESSORI',
    valvoleSicurezza: [],
    accessorio: buildAccessorioDisoleatore(scheda, c.codice, valvoleImpianto),
    origine: 'scheda',
  }
}

function buildSerbatoioNodi(
  scheda: SchedaDatiCompleta,
  valvoleImpianto: ReturnType<typeof elencaValvole>
): SchemaNodo[] {
  return (scheda.serbatoi ?? []).map((s) => ({
    id: s.codice,
    tipo: 'serbatoio',
    etichetta: etichetta('Serbatoio', s.marca, s.modello),
    orientamento: s.orientamento ?? 'VERTICALE',
    gruppo: (s.ubicazione ?? 'SALA_COMPRESSORI') as SchemaGruppo,
    valvoleSicurezza: valvoleDiRecipiente(valvoleImpianto, s.codice),
    origine: 'scheda',
  }))
}

function buildEssiccatoreNodo(e: Essiccatore, scheda: SchedaDatiCompleta): SchemaNodo {
  // Fino a due scambiatori per essiccatore (E1.1, E1.2): il primo resta in `accessorio`, dove i
  // layout salvati lo cercano, il secondo va in `accessoriAggiuntivi`.
  const accessori: SchemaAccessorioDipendente[] = (scheda.scambiatori ?? [])
    .filter((sc) => sc.essiccatore_associato === e.codice)
    .sort((a, b) => compareCodes(a.codice, b.codice))
    .map((scamb) => ({
      codice: scamb.codice,
      etichetta: etichetta('Scambiatore di calore', scamb.marca, scamb.modello),
      // Lo scambiatore non ha una valvola propria (protetto da valvole altrove, non
      // deducibili automaticamente — vedi commento su `valvole_protezione` nel tipo).
      valvoleSicurezza: [],
    }))
  return {
    id: e.codice,
    tipo: 'essiccatore',
    etichetta: etichetta(descrizioneEssiccatore(e), e.marca, e.modello),
    // Sta sempre in SALA_COMPRESSORI, a prescindere da dove la linea lo mette (dal 20-08-2026 un
    // essiccatore può precedere il serbatoio): solo il serbatoio può essere ubicato fuori sala
    // compressori (campo `ubicazione` in scheda). L'essiccatore ci resta sempre, altrimenti il
    // muro separerebbe sala compressori e linea di distribuzione anche quando non c'è nessuna
    // apparecchiatura vera fuori dalla sala.
    gruppo: 'SALA_COMPRESSORI',
    valvoleSicurezza: [],
    accessorio: accessori[0],
    ...(accessori.length > 1 ? { accessoriAggiuntivi: accessori.slice(1) } : {}),
    origine: 'scheda',
  }
}

function buildFiltroNodo(f: Filtro, scheda: SchedaDatiCompleta): SchemaNodo {
  const rec = (scheda.recipienti_filtro ?? []).find((r) => r.filtro_associato === f.codice)
  return {
    id: f.codice,
    tipo: 'filtro',
    etichetta: etichetta(descrizioneFiltro(f), f.marca, f.modello),
    prefiltro: f.tipo === 'PREFILTRO',
    // Stessa ragione dell'essiccatore (vedi lì): solo il serbatoio può stare fuori sala.
    gruppo: 'SALA_COMPRESSORI',
    valvoleSicurezza: [],
    accessorio: rec
      ? {
          codice: rec.codice,
          etichetta: etichetta('Recipiente filtro', rec.marca, rec.modello),
          valvoleSicurezza: [],
        }
      : undefined,
    origine: 'scheda',
  }
}

function buildSeparatoreNodo(sep: Separatore): SchemaNodo {
  return {
    id: sep.codice,
    tipo: 'separatore',
    etichetta: etichetta('Separatore', sep.marca, sep.modello),
    // Stessa ragione dell'essiccatore (vedi lì): solo il serbatoio può stare fuori sala. Vale
    // anche quando questo stesso nodo fa da pozzo di raccolta condense (raccolta_condense:
    // 'separatore' più sotto lo riusa per id: è la stessa apparecchiatura, non due) — a
    // differenza della tanica generica, che non è un'apparecchiatura vera e resta in linea.
    gruppo: 'SALA_COMPRESSORI',
    valvoleSicurezza: [],
    origine: 'scheda',
  }
}

/**
 * Il generatore di azoto, coi suoi serbatoi interni come accessori: `accessorio` il primo,
 * `accessoriAggiuntivi` gli altri, nell'ordine dei codici — la stessa forma dello scambiatore
 * sull'essiccatore, che è dove `righeLista` (renderSvg.ts) e `codiciOccupati` li cercano già.
 *
 * **Il simbolo non li disegna** (Ruling 6: nessun flag, `simboloGeneratoreAzoto` ignora gli
 * accessori per costruzione): fino a otto recipienti non stanno in un rettangolo 60×120, e il
 * disegno CAD di riferimento non li mostra. Stanno nella lista, ciascuno con le sue valvole.
 *
 * La descrizione del serbatoio interno viene da `descrizioneSerbatoioGeneratore` e da nessun altro
 * posto: è la stessa stringa in relazione, dichiarazioni e schema.
 *
 * `valvoleImpianto` si può passare (come fa `buildSchemaModel`, che l'ha già) o lasciare al
 * default: con al più tre generatori ricalcolarla costa nulla, e la firma resta quella del piano.
 */
export function buildGeneratoreNodo(
  g: GeneratoreAzoto,
  scheda: SchedaDatiCompleta,
  valvoleImpianto: ReturnType<typeof elencaValvole> = elencaValvole(scheda)
): SchemaNodo {
  const accessori: SchemaAccessorioDipendente[] = (scheda.serbatoi_generatore ?? [])
    .filter((s) => s.generatore_associato === g.codice)
    .sort((a, b) => compareCodes(a.codice, b.codice))
    .map((s) => ({
      codice: s.codice,
      etichetta: etichetta(descrizioneSerbatoioGeneratore(s), s.marca, s.modello),
      valvoleSicurezza: valvoleDiRecipiente(valvoleImpianto, s.codice),
    }))
  return {
    id: g.codice,
    tipo: 'generatore_azoto',
    etichetta: etichetta('Generatore di azoto', g.marca, g.modello),
    // Stessa ragione dell'essiccatore (vedi lì): solo il serbatoio può stare fuori sala.
    gruppo: 'SALA_COMPRESSORI',
    valvoleSicurezza: [],
    accessorio: accessori[0],
    ...(accessori.length > 1 ? { accessoriAggiuntivi: accessori.slice(1) } : {}),
    origine: 'scheda',
  }
}

/**
 * Nodo pozzo di raccolta condense, unico per l'intero impianto (`dati_impianto.raccolta_condense`
 * non è per-serbatoio). `null` se non c'è raccolta (niente rete di linee condense da disegnare).
 */
function buildNodoRaccoltaCondense(scheda: SchedaDatiCompleta): SchemaNodo | null {
  // In produzione il campo arriva sia come stringa sia come array di una voce (il select è
  // nato multiplo): senza normalizzare, l'array non matcha nessun caso e si finisce sul
  // pozzo generico anche quando la scheda dichiara un separatore.
  const grezzo = scheda.dati_impianto?.raccolta_condense
  const modo = (Array.isArray(grezzo) ? grezzo[0] : grezzo)?.toLowerCase()
  if (!modo || modo === 'nessuna') return null

  if (modo === 'separatore') {
    const primo = (scheda.separatori ?? [])[0]
    return primo
      ? buildSeparatoreNodo(primo)
      : {
          id: 'SEP',
          tipo: 'separatore',
          etichetta: 'Separatore',
          // A differenza di `buildSeparatoreNodo`: qui non c'è un'apparecchiatura vera in
          // scheda, solo il pozzo generico che la dichiarazione di raccolta condense impone —
          // stessa natura di `tanica`/'altro' qui sotto, non del separatore come stadio di
          // trattamento.
          gruppo: 'LINEA_DISTRIBUZIONE',
          valvoleSicurezza: [],
          origine: 'scheda',
        }
  }

  if (modo === 'tanica') {
    return {
      id: 'T',
      tipo: 'tanica',
      etichetta: 'Tanica raccolta condense',
      gruppo: 'LINEA_DISTRIBUZIONE',
      valvoleSicurezza: [],
      origine: 'scheda',
    }
  }

  // 'altro': nessun simbolo dedicato nei blocchi di riferimento — riusa la tanica generica.
  return {
    id: 'RC',
    tipo: 'tanica',
    etichetta: 'Raccolta condense',
    gruppo: 'LINEA_DISTRIBUZIONE',
    valvoleSicurezza: [],
    origine: 'scheda',
  }
}

/**
 * Nodi che scaricano condensa nel pozzo di raccolta. Sul compressore la condensa esce dal
 * disoleatore, quindi un compressore che non ne ha (tipicamente a pistoni) resta escluso.
 *
 * Esportata dal 18-08-2026: e' la regola di DEFAULT che il pannello delle preferenze mostra
 * spuntata finche' l'operatore non sceglie (`risolviPreferenze`). Nel Blocco 1 il pannello ne
 * usava una propria — `() => true` — e la spunta mostrata in finestra mentiva sul disegno che
 * sarebbe uscito: un compressore a pistoni compariva spuntato e non scaricava. Una domanda, una
 * risposta sola.
 */
export function scaricaCondensa(nodo: SchemaNodo): boolean {
  if (nodo.tipo === 'compressore') return Boolean(nodo.accessorio)
  // Il generatore di azoto scarica dal connettore in basso (`basso-out`, Task 8). Il pannello delle
  // preferenze non lo elenca — non è fra le famiglie di `famiglieDaScheda` — quindi per lui questa
  // regola non è solo il default: è la risposta (vedi le condense in `buildArchi`).
  return (
    nodo.tipo === 'serbatoio' || nodo.tipo === 'essiccatore' || nodo.tipo === 'filtro' || nodo.tipo === 'generatore_azoto'
  )
}

/**
 * Ordine di DEFAULT della catena di trattamento, come negli schemi reali: prefiltri →
 * essiccatori → filtri di linea. Non è più un vincolo sul disegno — dal 20-08-2026 l'operatore
 * può riordinare liberamente la sequenza (`ordineLinea`, preferenze.ts) — solo la proposta che
 * il generatore fa quando non ha scelto niente. Il pozzo di raccolta condense ne resta fuori
 * anche quando è un separatore: raccoglie condensa, non tratta l'aria di linea (vedi SEP
 * in 555_RELAZIONE_TECNICA).
 *
 * Esportata perché la usa anche `famiglieDaScheda` (preferenze.ts), per mostrare il pannello
 * nello stesso ordine di default con cui il generatore disegnerebbe senza scelte dell'operatore.
 */
export function ordinaCatenaTrattamento(
  nodi: SchemaNodo[],
  raccoltaCondense: SchemaNodo | null
): SchemaNodo[] {
  const rango = (nodo: SchemaNodo): number => {
    if (nodo.tipo === 'filtro') return nodo.prefiltro ? 0 : 200
    if (nodo.tipo === 'essiccatore') return 100
    return 300
  }
  // Solo gli stadi di trattamento: `lineaDiDefault` (più sotto, in `buildArchi`) antepone già
  // i serbatoi a quello che questa funzione ordina — includerli anche qui li disegnerebbe due
  // volte, una dal prepend e una dentro la catena.
  const stadi: SchemaNodo['tipo'][] = ['essiccatore', 'filtro', 'separatore']
  return nodi
    .filter((n) => stadi.includes(n.tipo) && n.id !== raccoltaCondense?.id)
    .map((nodo, indice) => ({ nodo, chiave: rango(nodo) + indice }))
    .sort((a, b) => a.chiave - b.chiave)
    .map((v) => v.nodo)
}

/**
 * Terminale della linea aria. Sempre presente quando c'è una linea da terminare: prima del
 * 12-08-2026 lo disegnava `renderUscitaUtenze` scegliendo da sé il nodo più a destra, una
 * regola che qui non si può nemmeno valutare — il modello si costruisce prima che le posizioni
 * esistano. La regola diventa topologica: l'ultimo stadio di trattamento, o il serbatoio da cui
 * la linea parte quando di stadi non ce ne sono.
 */
export const ID_UTENZE = 'UTENZE'

function nodoUtenze(): SchemaNodo {
  return {
    id: ID_UTENZE,
    tipo: 'utenze',
    // Due righe dal 17-08-2026: il committente vuole «aria» a capo sotto «Utenze». L'a capo sta
    // nell'etichetta e non in una regola che spezza da sé sull'ultima parola — così resta
    // modificabile dal dialogo, e nessun'altra etichetta se lo ritrova imposto.
    etichetta: 'Utenze\naria',
    gruppo: 'LINEA_DISTRIBUZIONE',
    valvoleSicurezza: [],
    // Origine 'scheda' e non 'manuale': fa parte della proposta automatica, quindi la
    // riconciliazione lo rimette se manca. Cancellarlo nell'editor lo fa tornare alla
    // riapertura, ed è la conseguenza accettata dal committente.
    origine: 'scheda',
  }
}

/**
 * Gli id della derivazione dei generatori di azoto (decisioni 9–11 del progetto): il terminale
 * dell'azoto e il TEE da cui il ramo parte. Come `UTENZE`, nessun codice di scheda li può
 * produrre — i prefissi di scheda sono lettere seguite da un numero (`N1`, `NS1`, `S1`…), e il
 * trattino non compare in nessuno; il `M-` dei nodi manuali comincia con un'altra lettera.
 *
 * Il TEE è una `'giunzione'`, la stessa dei by-pass (`nodoGiunzioneBypass`), ma **non** ne porta
 * la forma d'id (`BP1-IN`): `eTeeBypass` non deve riconoscerlo, o `quotaLineaProcesso`
 * abbasserebbe la linea, `gradinoVersoIlTee` gli piegherebbe i tubi e la riconciliazione lo
 * tratterebbe da capo di un ponte. Se un giorno il ramo avesse bisogno di altri TEE (collettori),
 * si chiamerebbero `DER-AZOTO-<n>`: `eDerivazioneAzoto` li riconosce già.
 */
export const ID_UTENZE_AZOTO = 'UTENZE-AZOTO'
export const ID_DERIVAZIONE_AZOTO = 'DER-AZOTO'

/** Vero per il TEE della derivazione dell'azoto (`DER-AZOTO`, `DER-AZOTO-<n>`). */
export function eDerivazioneAzoto(id: string): boolean {
  return id === ID_DERIVAZIONE_AZOTO || /^DER-AZOTO-\d+$/.test(id)
}

/**
 * Il terminale dell'azoto: uno solo, comunque siano i generatori (decisione 10: in parallelo, le
 * uscite raccolte da un collettore). Stesso simbolo e stessa origine di `nodoUtenze`, con
 * l'etichetta propria su due righe come «Utenze / aria».
 */
function nodoUtenzeAzoto(): SchemaNodo {
  return { ...nodoUtenze(), id: ID_UTENZE_AZOTO, etichetta: 'Utenze\nazoto' }
}

/**
 * L'ancora da cui un elemento della linea RICEVE l'aria: la mandata del compressore, e dal
 * 10-11-2026 anche il tubo che arriva dall'elemento a monte. Sul serbatoio è quella BASSA, come nei disegni
 * di riferimento — la dorsale scende con un gradino e si aggancia al fianco in basso, non a 160
 * unita' piu' in alto (convenzione 2). Su uno stadio di trattamento — dal 20-08-2026 la testa
 * della linea può essere un filtro o un essiccatore — quell'ancora non esiste, e si usa `sx`.
 *
 * Si legge l'ESISTENZA dell'ancora, mai la sua geometria: `sx-basso` non c'e' sul serbatoio
 * ORIZZONTALE (symbols/index.ts), non c'e' sul rombo, e una taratura permanente puo' toglierlo
 * anche al verticale. Chiederlo comunque farebbe ripiegare `posizioneAncora` sul centro del corpo
 * — un tubo attaccato in mezzo alla pancia: sbagliato ma plausibile, il peggior tipo di errore.
 */
function ancoraMandata(testa: SchemaNodo | undefined, libreria: Tarature): string {
  if (!testa) return 'sx'
  return ancoraDi(testa, 'sx-basso', libreria) ? 'sx-basso' : 'sx'
}

/**
 * L'ancora d'ingresso di un elemento IN MEZZO alla linea. Il serbatoio riceve dal basso anche
 * qui — l'aria entra in basso ed esce in alto (`dx`), in testa alla linea come dopo un filtro o
 * un altro serbatoio: richiesta del committente del 10-11-2026, che fino ad allora riattaccava a
 * mano all'attacco basso ogni tubo che il generatore posava su quello alto. Ogni altro elemento
 * riceve su `sx`, la sola ancora d'ingresso che ha.
 */
function ancoraIngresso(nodo: SchemaNodo, libreria: Tarature): string {
  return nodo.tipo === 'serbatoio' ? ancoraMandata(nodo, libreria) : 'sx'
}

/**
 * Quanto una valvola di intercettazione sta lontano dal gomito, lungo il tubo. Due passi di
 * griglia dal 18-08-2026, uno prima. **Un numero solo per la mandata del compressore
 * (convenzione 1) e per i montanti del ponte (convenzione 5)**: sono valvole che nel disegno
 * finiscono affiancate, e a misure diverse starebbero a quote diverse.
 */
const SCARTO_VALVOLA = 20

function buildArchi(nodi: SchemaNodo[], input: BuildSchemaModelInput, raccoltaCondense: SchemaNodo | null): SchemaArco[] {
  const archi: SchemaArco[] = []
  let contatore = 0
  const prossimoId = (prefisso: string) => `${prefisso}-${++contatore}`
  const libreria = input.libreria ?? {}

  /**
   * Valvola di intercettazione DUE passi di griglia lontano dal vertice dato, sul tratto che
   * scende. Erano uno fino al 18-08-2026, quando il committente le ha abbassate correggendo a mano
   * il disegno generato (convenzione 1, che diceva «un passo»: il disegno vero ne vuole due).
   *
   * **Lo stesso numero vale per le valvole del ponte** (convenzione 5): due valvole affiancate nel
   * disegno — quella della mandata e quella del montante di un by-pass — starebbero altrimenti a
   * quote diverse. Un test lega esplicitamente le due misure.
   *
   * `verso` dice da che parte del vertice sta la valvola LUNGO la polilinea: −1 sul tratto
   * entrante (il montante che sale verso il gomito), +1 su quello uscente (il montante che
   * ridiscende dopo il gomito).
   *
   * La `t` nasce a 0,5 come ripiego: se la geometria non si risolve la valvola compare a meta'
   * tubo, sbagliata ma visibile e correggibile a mano, che e' meglio di un'eccezione a meta'
   * generazione.
   */
  const valvolaAlVertice = (
    vertice: number,
    stileAValle?: SchemaArcoStile,
    verso: -1 | 1 = -1
  ): SchemaSegnoTubo => ({
    id: prossimoId('segno'),
    tipo: 'valvola_intercettazione',
    t: 0.5,
    stileAValle,
    ancoraggio: { tipo: 'vertice', vertice, scarto: verso * SCARTO_VALVOLA },
  })

  /** Valvola di intercettazione a meta' di un tratto: la riserva e quella al centro della corsa
   *  orizzontale del ponte, che dal Blocco 5 e' il tratto 0 per tutt'e due. */
  const valvolaAMeta = (tratto: number, stileAValle?: SchemaArcoStile): SchemaSegnoTubo => ({
    id: prossimoId('segno'),
    tipo: 'valvola_intercettazione',
    t: 0.5,
    stileAValle,
    ancoraggio: { tipo: 'meta', tratto },
  })

  /** Valvola di riserva, a meta' del primo tratto (convenzione 6). */
  const valvolaDiRiserva = (): SchemaSegnoTubo[] => [valvolaAMeta(0)]

  // L'ordine scelto dall'operatore vince su quello di default; senza preferenze resta serbatoi in
  // testa e poi `ordinaCatenaTrattamento`, il generatore di sempre.
  // A differenza del filtro dentro `ordinaCatenaTrattamento`, qui non serve escludere per id il
  // pozzo di raccolta condense: `buildNodoRaccoltaCondense` non restituisce mai un `tipo:
  // 'serbatoio'` (solo 'tanica' o 'separatore'), quindi nessun nodo che passa questo filtro può
  // essere lui.
  const serbatoiDiScheda = nodi.filter((n) => n.tipo === 'serbatoio')
  const lineaDiDefault = [...serbatoiDiScheda, ...ordinaCatenaTrattamento(nodi, raccoltaCondense)]
  const catenaLinea = input.preferenze
    ? input.preferenze.ordineLinea
        .map((id) => lineaDiDefault.find((n) => n.id === id))
        .filter((n): n is SchemaNodo => Boolean(n))
    : lineaDiDefault

  // Le giunzioni dei by-pass entrano nella sequenza della linea: da qui in giu' si ragiona sulla
  // SEQUENZA (elementi e TEE insieme), non piu' sulla catena dei soli stadi. Un gruppo non
  // contiguo, vuoto o su elementi che la linea non ha cade qui senza rumore (vedi `bypass.ts`).
  const { sequenza, ponti } = linearizzaConBypass(catenaLinea, input.preferenze?.bypass ?? [])

  // Convenzione 6: la valvola di riserva e' quella con cui l'operatore isola la sezione. Con un
  // by-pass che scavalca il primo (o l'ultimo) elemento quella valvola c'e' gia' sul ponte, e
  // metterne una seconda a un passo di distanza e' cio' che nei riferimenti non si vede.
  //
  // Si chiede alla SEQUENZA (il tipo del nodo) e non all'elenco dei gruppi delle preferenze: e'
  // la stessa regola, detta dove e' vera anche quando il gruppo e' caduto — `linearizzaConBypass`
  // non lascia il TEE nella sequenza se il gruppo non e' disegnabile (non contiguo, vuoto), quindi
  // guardare il nodo invece della lista risponde giusto anche in quel caso.
  const capoDiTee = (nodo: SchemaNodo | undefined) => nodo?.tipo === 'giunzione'

  // **Il by-pass che chiude la linea porta il capo di valle IN ALTO, sulla quota del ponte**
  // (10-11-2026, dal disegno corretto a mano dal committente). Dopo di lui c'è solo il terminale
  // utenze: lasciandolo sulla linea, il terminale nasceva a un passo dal flessibile che scende dal
  // ponte, con la scritta sopra il tubo. In alto il ponte arriva dritto, l'ultimo stadio ci sale
  // col suo flessibile, e la linea prosegue verso le utenze da lì.
  //
  // Solo per gli stadi di trattamento: un by-pass che si chiude su un serbatoio ha già il capo di
  // valle alla quota della sua uscita. E solo senza annidamenti sull'ultimo elemento — due capi
  // di valle di fila restano sulla linea, come sempre.
  const indiceUltimo = sequenza.length - 1
  const precedeUltimo = sequenza[indiceUltimo - 1]
  const valleSulPonte =
    indiceUltimo > 0 &&
    eTeeBypass(sequenza[indiceUltimo].id) &&
    !eCapoDiMonte(sequenza[indiceUltimo].id) &&
    !capoDiTee(precedeUltimo) &&
    precedeUltimo.tipo !== 'serbatoio'
      ? sequenza[indiceUltimo].id
      : undefined

  // **La testa della linea, non il primo serbatoio**: dal 20-08-2026 la mandata del compressore
  // arriva a cio' che sta per primo nella sequenza, qualunque sia il suo tipo. Un filtro si mette
  // davanti proprio perche' l'aria ci passi PRIMA di entrare nel serbatoio, e disegnare la mandata
  // sul serbatoio la farebbe scavalcare il filtro che l'operatore ha appena messo in testa.
  //
  // `collegamentiCompressoriSerbatoi` non cambia significato: resta «quale compressore alimenta
  // quale serbatoio», ed e' da li' che `engine/valvole.ts` ricava la portata delle valvole di
  // sicurezza. Qui se ne legge solo SE disegnare una mandata e da quale compressore parte: un
  // compressore dichiarato contro due serbatoi disegna un solo arco, non due.
  const testa = sequenza[0]
  // Quando la testa è il TEE di monte di un by-pass la mandata lo prende dal BASSO, e la sua forma
  // la scrive il layout (`forma: 'collettore'`, vedi `SchemaFormaArco`): montante, collettore e
  // risalita sull'ascissa del TEE — lo stesso disegno della mandata su un serbatoio, che ha il
  // montante con la valvola sopra il compressore. Fino al 10-11-2026 arrivava su `sx`, e il tubo
  // usciva di fianco dal compressore.
  const testaTee = testa ? eCapoDiMonte(testa.id) : false
  for (const [compressoreId, serbatoiIds] of Object.entries(input.collegamentiCompressoriSerbatoi)) {
    if (serbatoiIds.length === 0 || !testa) continue
    archi.push({
      id: prossimoId('flex'),
      da: { nodo: compressoreId, ancora: 'alto-out' },
      a: { nodo: testa.id, ancora: testaTee ? 'basso' : ancoraMandata(testa, libreria) },
      stile: 'flessibile',
      ...(testaTee ? { forma: 'collettore' as const } : {}),
      // Il montante sale flessibile fino alla valvola, e da li' in su e' rigido (convenzione 1):
      // il vertice 1 della rotta flessibile e' il punto in cui il montante incontra la dorsale,
      // e lo scarto e' quanto la valvola sta sotto di essa.
      segni: [valvolaAlVertice(1, 'standard')],
    })
  }

  // Gli elementi della sequenza si collegano a due a due, senza piu' distinguere il tipo: un
  // serbatoio in mezzo alla linea riceve e manda sulle stesse ancore `sx`/`dx` di uno stadio.
  for (let i = 0; i < sequenza.length - 1; i++) {
    // Dal capo di MONTE di un by-pass la linea esce dal BASSO: quel TEE sta alla quota
    // dell'uscita del serbatoio (Blocco 5) e il tubo scende sulla sua ascissa fino alla punta
    // dell'elemento scavalcato. E' il LATO imposto a dare la forma.
    const dalCapoDiMonte = eCapoDiMonte(sequenza[i].id)
    // Convenzione 6: la valvola di riserva è quella con cui l'operatore isola la sezione, e con
    // un by-pass quella valvola sta già sul ponte. La domanda è quindi sul capo di ARRIVO — «questo
    // tratto sfocia in un TEE?» — non su quello di partenza: prima del 20-08-2026 l'arco era
    // «serbatoio → sequenza[0]» e i due capi coincidevano per accidente della struttura (il
    // serbatoio stava fuori dalla sequenza, e sequenza[0] era proprio l'arrivo). Ora che il
    // serbatoio è dentro la sequenza, sequenza[0] è la testa e non è più l'arrivo del tratto i.
    const primoTratto = i === 0 && !capoDiTee(sequenza[i + 1])
    // **Il serbatoio scavalcato si collega RIGIDO, con una valvola per parte** (10-11-2026, dal
    // disegno corretto a mano dal committente). In ingresso il tubo scende dal TEE di monte
    // sull'ascissa del TEE e piega verso l'attacco basso: la valvola sta a metà di quel tratto
    // orizzontale (il tratto 1), davanti al serbatoio. In uscita il capo di valle sta alla quota
    // dell'attacco alto (`disponiSequenza`, layout.ts), e la valvola sta a metà del tratto
    // dritto che li unisce. Uno stadio di trattamento resta invece appeso al ponte con due
    // flessibili (convenzione 5): la valvola sotto il TEE, e il flessibile da lì in giù.
    const versoSerbatoio = dalCapoDiMonte && sequenza[i + 1].tipo === 'serbatoio'
    const dalSerbatoioAlCapoDiValle =
      sequenza[i].tipo === 'serbatoio' && ultimoScavalcato(sequenza, i + 1)?.id === sequenza[i].id
    if (sequenza[i + 1].id === valleSulPonte) {
      // L'ultimo stadio sale al capo di valle, che sta in alto: flessibile dallo stadio fino alla
      // valvola, due passi sotto il TEE, e rigido da lì in su. È lo specchio del montante che
      // scende dal capo di monte. La rotta ha tre vertici — stadio, piede del montante, TEE — e
      // il vertice 2 è il TEE, che riceve dal basso.
      archi.push({
        id: prossimoId('std'),
        da: { nodo: sequenza[i].id, ancora: 'dx' },
        a: { nodo: sequenza[i + 1].id, ancora: 'basso' },
        stile: 'flessibile',
        segni: [valvolaAlVertice(2, 'standard', -1)],
      })
      continue
    }
    archi.push({
      id: prossimoId('std'),
      da: { nodo: sequenza[i].id, ancora: dalCapoDiMonte ? 'basso' : 'dx' },
      a: { nodo: sequenza[i + 1].id, ancora: ancoraIngresso(sequenza[i + 1], libreria) },
      stile: 'standard',
      ...(versoSerbatoio
        ? { segni: [valvolaAMeta(1)] }
        : dalCapoDiMonte
          ? { segni: [valvolaAlVertice(0, 'flessibile', 1)] }
          : dalSerbatoioAlCapoDiValle
            ? { segni: [valvolaAMeta(0)] }
            : primoTratto
              ? { segni: valvolaDiRiserva() }
              : {}),
    })
  }

  // Tubazione finale verso le utenze. Il nodo esiste solo se ha da chi partire, quindi qui si
  // decide anche se `buildSchemaModel` deve aggiungerlo (vedi `sorgente`, sotto).
  //
  // **Con i generatori di azoto quell'arco si spezza su un TEE** (decisioni 9–11): la linea
  // dell'aria prosegue verso le utenze, e dal TEE parte il ramo che alimenta i generatori in
  // PARALLELO — un arco per generatore, tutti dallo stesso TEE, sull'ingresso in alto — e le loro
  // uscite convergono su un solo terminale «Utenze azoto». I generatori non sono elementi della
  // sequenza (non stanno in `ordineLinea`): è per questo che una pratica senza generatori non vede
  // né TEE né ramo, e i suoi archi restano quelli di sempre, id compresi.
  //
  // Il TEE sta su questo arco e non altrove perché la derivazione è «in fondo a tutto»
  // (decisione 11): dopo l'ultimo elemento, e quindi anche dopo il capo di valle di un by-pass
  // che scavalca l'ultimo elemento — è lui, in quel caso, `ultimo`.
  //
  // La valvola di riserva resta sul primo tratto, quello che parte dall'ultimo elemento: è la
  // stessa che c'era prima del TEE, e isola l'impianto a valle — aria e azoto insieme.
  const ultimo = sequenza[sequenza.length - 1]
  const generatori = nodi.filter((n) => n.tipo === 'generatore_azoto')
  if (ultimo) {
    const derivazione = generatori.length > 0
    archi.push({
      id: prossimoId('ut'),
      da: { nodo: ultimo.id, ancora: 'dx' },
      a: derivazione ? { nodo: ID_DERIVAZIONE_AZOTO, ancora: 'sx' } : { nodo: ID_UTENZE, ancora: 'in' },
      stile: 'standard',
      ...(capoDiTee(ultimo) ? {} : { segni: valvolaDiRiserva() }),
    })
    if (derivazione) {
      archi.push({
        id: prossimoId('ut'),
        da: { nodo: ID_DERIVAZIONE_AZOTO, ancora: 'dx' },
        a: { nodo: ID_UTENZE, ancora: 'in' },
        stile: 'standard',
      })
      // Il ramo esce dal BASSO del TEE: i generatori stanno sotto la linea (`disponiDerivazione`,
      // layout.ts), e il lato imposto è ciò che fa imboccare il TEE in verticale.
      for (const g of generatori) {
        archi.push({
          id: prossimoId('der'),
          da: { nodo: ID_DERIVAZIONE_AZOTO, ancora: 'basso' },
          a: { nodo: g.id, ancora: 'in-alto' },
          stile: 'standard',
        })
      }
      for (const g of generatori) {
        archi.push({
          id: prossimoId('az'),
          da: { nodo: g.id, ancora: 'out-alto' },
          a: { nodo: ID_UTENZE_AZOTO, ancora: 'in' },
          stile: 'standard',
        })
      }
    }
  }

  // I ponti DOPO tutti gli archi della linea, e non e' indifferente: da una giunzione di by-pass
  // escono due archi, e `catenaDagliArchi` (layout.ts) segue il primo che trova. Emettendo il
  // ponte per primo la catena salterebbe tutti gli stadi scavalcati.
  //
  // Non e' pero' l'unica difesa — sarebbe fragile, basta che un domani qualcuno riordini questa
  // funzione: `catenaDagliArchi` salta gli archi `forma: 'ponte'` per conto suo, e il test che lo
  // fissa mette il ponte per primo di proposito.
  for (const ponte of ponti) {
    // Un by-pass che si chiude su un SERBATOIO non porta la valvola sulla gamba che scende: quella
    // valvola è già sull'uscita del serbatoio (vedi sopra), e la gamba resta rigida. Restano tre
    // valvole per by-pass, come vuole la convenzione 5 — cambia solo dove sta la terza.
    const indiceValle = sequenza.findIndex((n) => n.id === ponte.fine)
    const chiudeSuSerbatoio = ultimoScavalcato(sequenza, indiceValle)?.tipo === 'serbatoio'
    // Col capo di valle in alto il ponte gli arriva di fianco, dritto: nessuna gamba che scende,
    // e la terza valvola sta sul montante dell'ultimo stadio (vedi sopra).
    const dritto = ponte.fine === valleSulPonte
    archi.push({
      id: prossimoId('bp'),
      // Il capo di monte si stacca di FIANCO — il ponte corre alla sua stessa quota, che dal
      // Blocco 5 e' quella dell'uscita del serbatoio — e quello di valle riceve dall'ALTO, perche'
      // il ponte gli scende addosso. I due lati imposti sono cio' che da' al ponte la sua forma
      // anche senza il gomito che il layout gli scrive.
      da: { nodo: ponte.inizio, ancora: 'dx' },
      a: { nodo: ponte.fine, ancora: dritto ? 'sx' : 'alto' },
      // RIGIDO dalla partenza (Blocco 5): la corsa orizzontale e' rigida, e la valvola del gomito
      // passa a flessibile la sola gamba che scende sul capo di valle (convenzione 5). La terza
      // valvola del by-pass non e' piu' qui: sta sul montante che scende dal capo di monte.
      stile: 'standard',
      forma: 'ponte',
      segni: [
        // Tratto 0 = la corsa orizzontale, vertice 1 = il gomito. Li fissa `risolviPonti`
        // (segniAncorati.ts), che emette esattamente UN gomito: cambiarne il numero sposta
        // entrambe le valvole.
        valvolaAMeta(0),
        ...(chiudeSuSerbatoio || dritto ? [] : [valvolaAlVertice(1, 'flessibile', 1)]),
      ],
    })
  }

  if (raccoltaCondense) {
    // La tanica riceve dall'alto; il separatore, quando fa da pozzo, riceve di fianco — la
    // corsia condense negli schemi storici entra nel suo vertice sinistro, non dal cielo
    // (555_RELAZIONE_TECNICA_00-2025.pdf pag. 3).
    const ancoraArrivo = raccoltaCondense.tipo === 'separatore' ? 'sx' : 'alto-in'
    for (const nodo of nodi) {
      if (nodo.id === raccoltaCondense.id) continue
      // Il flag per apparecchiatura, col default per tipo gia' applicato da `risolviPreferenze`:
      // dal 18-08-2026 la selezione non e' piu' per tipo (convenzione 7).
      //
      // Il generatore di azoto fa eccezione: il pannello non lo elenca, quindi le preferenze non
      // lo nominano mai e chiederlo a loro lo lascerebbe senza scarico appena l'operatore apre il
      // pannello una volta. Per lui vale sempre la regola per tipo.
      const daPreferenze = input.preferenze && nodo.tipo !== 'generatore_azoto'
      if (daPreferenze ? input.preferenze.condense.has(nodo.id) : scaricaCondensa(nodo)) {
        archi.push({
          id: prossimoId('cond'),
          da: { nodo: nodo.id, ancora: 'basso-out' },
          a: { nodo: raccoltaCondense.id, ancora: ancoraArrivo },
          stile: 'condensa',
        })
      }
    }
  }

  return archi
}

/**
 * Riordina secondo l'elenco scelto dall'operatore. L'ordine dell'ARRAY e' l'ordine del disegno:
 * `layoutSchema` filtra per tipo e dispone in fila nell'ordine in cui trova i nodi qui. Riordinare
 * a valle, nel layout, vorrebbe dire avere due ordinamenti — che e' esattamente il difetto che
 * `catenaDagliArchi` e' nato per chiudere.
 *
 * `indexOf` torna -1 per un id non nominato, che lo porterebbe in testa: non capita, perche'
 * `risolviPreferenze` restituisce elenchi COMPLETI (ogni apparecchiatura di scheda ci compare,
 * nominata o no). Sta scritto perche' chi passa di qui non lo sa.
 */
function perElenco(elenco: string[] | undefined, elementi: SchemaNodo[]): SchemaNodo[] {
  if (!elenco) return elementi
  return [...elementi].sort((a, b) => elenco.indexOf(a.id) - elenco.indexOf(b.id))
}

export function buildSchemaModel(input: BuildSchemaModelInput): SchemaModel {
  const { scheda } = input
  const valvoleImpianto = elencaValvole(scheda)

  const nodi: SchemaNodo[] = [
    ...perElenco(
      input.preferenze?.ordineCompressori,
      (scheda.compressori ?? []).map((c) => buildCompressoreNodo(c, scheda, valvoleImpianto))
    ),
    // Un elenco solo per tutta la linea, dal 20-08-2026: `perElenco` con `ordineLinea` mette i
    // serbatoi e gli stadi nell'ordine scelto dall'operatore, intrecciati come li ha voluti.
    ...perElenco(input.preferenze?.ordineLinea, [
      ...buildSerbatoioNodi(scheda, valvoleImpianto),
      ...(scheda.essiccatori ?? []).map((e) => buildEssiccatoreNodo(e, scheda)),
      ...(scheda.filtri ?? []).map((f) => buildFiltroNodo(f, scheda)),
      ...(scheda.separatori ?? []).map(buildSeparatoreNodo),
    ]),
    // I generatori di azoto FUORI da `perElenco(ordineLinea)`: non sono elementi della linea, ma
    // un ramo appeso in fondo (decisioni 9–11). Nell'ordine dei codici, che è quello in cui il
    // layout li affianca e la lista li elenca — dopo la linea, prima del pozzo di raccolta.
    ...[...(scheda.generatori_azoto ?? [])]
      .sort((a, b) => compareCodes(a.codice, b.codice))
      .map((g) => buildGeneratoreNodo(g, scheda, valvoleImpianto)),
  ]

  const raccoltaCondense = buildNodoRaccoltaCondense(scheda)
  if (raccoltaCondense && !nodi.some((n) => n.id === raccoltaCondense.id)) {
    nodi.push(raccoltaCondense)
  }

  // Il terminale entra nei nodi solo se `buildArchi` ha davvero una sorgente da cui farlo
  // partire: un arco verso un nodo assente, o un nodo senza tubazione, sarebbero entrambi
  // incoerenti. Si decide guardando gli archi appena costruiti, unica fonte.
  const archi = buildArchi(nodi, input, raccoltaCondense)
  if (archi.some((a) => a.a.nodo === ID_UTENZE)) nodi.push(nodoUtenze())
  // Il terminale dell'azoto con la stessa regola: esiste se un'uscita di generatore ci arriva.
  if (archi.some((a) => a.a.nodo === ID_UTENZE_AZOTO)) nodi.push(nodoUtenzeAzoto())

  // Le giunzioni dei by-pass entrano come il terminale: guardando gli ARCHI appena costruiti,
  // unica fonte. Un gruppo caduto in `linearizzaConBypass` non ha lasciato archi, e cosi' non
  // lascia nemmeno due TEE appesi nel vuoto. L'ordine nell'array non conta per loro — non stanno
  // in nessuna riga di `layoutSchema`, ci arrivano da `catenaDagliArchi` — ma resta deterministico
  // perche' segue quello degli archi.
  //
  // Il TEE della derivazione dell'azoto passa di qui anche lui: stesso nodo, stessa ragione. Lo
  // dispone pero' `disponiDerivazione` (layout.ts), non `catenaDagliArchi`, che lo esclude.
  const giunzione = (id: string) => eTeeBypass(id) || eDerivazioneAzoto(id)
  for (const id of new Set(archi.flatMap((a) => [a.da.nodo, a.a.nodo]).filter(giunzione))) {
    nodi.push(nodoGiunzioneBypass(id))
  }

  return { nodi, archi }
}

/** Estremi dei valori dichiarati in una coppia di DN, o `null` se non ne è dichiarato nessuno. */
function estremiDn(valori: (number | undefined)[]): { min: number; max: number } | null {
  const noti = valori.filter((v): v is number => typeof v === 'number' && v > 0)
  if (noti.length === 0) return null
  return { min: Math.min(...noti), max: Math.max(...noti) }
}

/** «Ø15 a Ø25mm», oppure «Ø15mm» quando gli estremi coincidono o ne è noto uno solo. */
function misuraDn({ min, max }: { min: number; max: number }): string {
  return min === max ? `Ø${min}mm` : `Ø${min} a Ø${max}mm`
}

/**
 * Nota sui diametri stampata sotto lo schema, come nelle relazioni storiche. Vuota se la scheda
 * non dichiara diametri: il riquadro sparisce invece di annunciare una misura che nessuno ha
 * rilevato. Legge i DN in mm e non i vecchi campi a testo libero.
 *
 * Le due coppie si leggono separate: fino al 17-08-2026 i quattro valori finivano in un unico
 * min/max, e i diametri delle linee di distribuzione si mescolavano a quelli dei collegamenti in
 * sala senza mai essere nominati. Dentro ciascuna coppia gli estremi si ricavano comunque dai
 * valori presenti, perché in scheda capita di trovarli scambiati.
 *
 * Senza collegamenti in sala non si stampa nulla, nemmeno se le linee di distribuzione sono
 * dichiarate: scelta del committente, il riquadro parla dei collegamenti.
 */
export function notaTubazioni(scheda: SchedaDatiCompleta): string[] {
  const d = scheda.dati_impianto
  const sala = estremiDn([d?.dn_sala_min, d?.dn_sala_max])
  if (!sala) return []

  const righe = [`Collegamenti effettuati con tubazioni da ${misuraDn(sala)}`]
  const distribuzione = estremiDn([d?.dn_distribuzione_min, d?.dn_distribuzione_max])
  if (distribuzione) righe.push(`Linee effettuate con tubazioni da ${misuraDn(distribuzione)}`)
  return righe
}

/** Il motore può generare solo se c'è almeno un collegamento compressore→serbatoio dichiarato. */
export function puoGenerareSchema(input: BuildSchemaModelInput): boolean {
  const haCompressoreESerbatoio = (input.scheda.compressori?.length ?? 0) > 0 && (input.scheda.serbatoi?.length ?? 0) > 0
  const haCollegamenti = Object.values(input.collegamentiCompressoriSerbatoi).some((s) => s.length > 0)
  return haCompressoreESerbatoio && haCollegamenti
}
