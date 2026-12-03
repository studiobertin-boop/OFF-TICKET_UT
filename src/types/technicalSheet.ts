/**
 * Types per SCHEDA DATI DM329
 * Struttura dati per form raccolta informazioni sala compressori
 */
// Da codiciScheda (non importa nulla): nessun ciclo.
import { parseCode } from '@/services/fascicolo/codiciScheda'

// ============================================================================
// SEZIONE 1: DATI GENERALI
// ============================================================================

export interface DatiGenerali {
  data_sopralluogo: string // Formato gg/mm/aaaa
  nome_tecnico: string
  cliente: string // Suggerimento da DB
  installatore?: string // Nome installatore (suggerimento da DB)
  note_generali?: string
}

// ============================================================================
// SEZIONE 2: DATI IMPIANTO
// ============================================================================

export type AriaAspirataOption = 'Pulita' | 'Vapori' | 'Acidi' | 'Polveri' | 'Umidità' | 'Altro'
export type RaccoltaCondenserOption = 'Nessuna' | 'separatore' | 'tanica' | 'altro'

export interface DatiImpianto {
  /**
   * DEPRECATED — l'ubicazione dell'impianto vive ora solo sui campi di `requests` usati
   * dal codice pratica (`impianto_uguale_sede_legale`, `indirizzo_impianto`,
   * `denominazione_sala`). Questi tre restano per i record esistenti ma non alimentano
   * più la relazione: la duplicazione produceva valori discordi fra le due sorgenti.
   */
  sede_imp_uguale_legale: boolean
  sede_impianto: string
  indirizzo_impianto: string
  /** DEPRECATED — usare `requests.denominazione_sala` */
  denominazione_sala?: string
  locale_dedicato?: boolean
  locale_condiviso_con?: string
  aria_aspirata?: AriaAspirataOption[]
  raccolta_condense: RaccoltaCondenserOption // Obbligatorio - SELEZIONE SINGOLA
  accesso_locale_vietato?: boolean
  lontano_fonti_calore?: boolean
  lontano_materiale_infiammabile?: boolean // NUOVO - Obbligatorio
  fonti_calore_materiali_infiammabili?: string // Rinominato da fonti_calore_vicine
  fonti_calore_vicine?: string // DEPRECATED - mantenuto per retrocompatibilità
  diametri_collegamenti_sala?: string // DEPRECATED - testo libero, sostituito da dn_sala_*
  diametri_linee_distribuzione?: string // DEPRECATED - testo libero, sostituito da dn_distribuzione_*
  /**
   * Diametri nominali, sempre espressi in mm anche quando l'installatore ragiona in
   * pollici: la conversione avviene nel selettore di input, non in generazione, così
   * il confronto con la soglia di esclusione (DN 80) è univoco.
   */
  dn_sala_min?: number
  dn_sala_max?: number
  dn_distribuzione_min?: number
  dn_distribuzione_max?: number
}

// ============================================================================
// SEZIONE 3: SERBATOI (S1-S15)
// ============================================================================

export type FinituraInternaOption = 'VERNICIATO' | 'ZINCATO' | 'VITROFLEX' | 'ALTRO'
export type ScaricoOption = 'AUTOMATICO' | 'MANUALE' | 'ASSENTE'
export type CategoriaPED = 'I' | 'II' | 'III' | 'IV'

/**
 * Regime di certificazione CE di un recipiente, desunto dalla direttiva citata nel certificato.
 * RSP = recipiente semplice a pressione (87/404/CEE, 2009/105/CE, 2014/29/UE);
 * PED = attrezzatura a pressione (97/23/CE, 2014/68/UE).
 */
export type CertificazioneRecipiente = 'RSP' | 'PED'
export const CERTIFICAZIONE_OPTIONS = ['RSP', 'PED'] as const
export const CERTIFICAZIONE_LABELS: Record<CertificazioneRecipiente, string> = {
  RSP: 'RSP — recipiente semplice (2014/29/UE)',
  PED: 'PED — attrezzatura a pressione (2014/68/UE)',
}

/**
 * Campi comuni ai recipienti in pressione (serbatoio, disoleatore, scambiatore, recipiente
 * filtro): dichiarati sulla singola apparecchiatura perché riguardano lei sola.
 */
export interface CampiRecipiente {
  /** Sottoposto a verifica di integrità (prova spessimetrica). */
  spessimetrica?: boolean
  /** Regime di certificazione CE: lo propone il fascicolo leggendo il certificato. */
  certificazione?: CertificazioneRecipiente
}

/** Orientamento del serbatoio — usato nella descrizione dell'apparecchiatura. */
export type OrientamentoOption = 'VERTICALE' | 'ORIZZONTALE'

/** Ubicazione del serbatoio rispetto alla sala compressori. */
export type UbicazioneSerbatoioOption = 'SALA_COMPRESSORI' | 'LINEA_DISTRIBUZIONE' | 'ALTRO'

/** Fluido contenuto nel circuito servito dal recipiente. */
export type FluidoOption = 'ARIA' | 'AZOTO' | 'ALTRO'

export interface ValvolaSicurezza {
  marca?: string // OCR
  modello?: string // OCR
  n_fabbrica?: string // OCR
  anno?: number // NUOVO - intero (min 1980, max 2100)
  diametro?: string // Testo libero
  pressione_taratura?: number // RINOMINATO da pressione - Ptar (bar) - 1 decimale (min 0, max 100000)
  pressione?: number // DEPRECATED - mantenuto per retrocompatibilità
  ts_temperatura?: number // NUOVO - TS (°C) - intero (min 50, max 250) - NON visibile a tecnicoDM329
  ts?: string // TS libero (valore singolo o intervallo, es. "-10 ÷ +100") - precompilato da catalogo
  temperatura_max?: number // DEPRECATED - mantenuto per retrocompatibilità - TS (°C) - intero (min 0, max 500)
  volume_aria_scaricato?: number // NUOVO - Qmax (l/min) - intero (min 100, max 100000) - NON visibile a tecnicoDM329
  portata_max?: number // DEPRECATED - mantenuto per retrocompatibilità - Qmax (l/min) - intero (min 0, max 100000)
  categoria_ped?: CategoriaPED // NUOVO - Sempre "IV" readonly - NON visibile a tecnicoDM329
}

export interface Manometro {
  fondo_scala?: number // BAR (1 decimale, min 10, max 30)
  segno_rosso?: number // BAR (1 decimale, min 10, max 30)
}

export interface Serbatoio extends CampiRecipiente {
  codice: string // S1, S2, ... S15
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR - NON visibile a tecnicoDM329
  volume?: number // litri (intero, min 50, max 5000)
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  ps_pressione_max?: number // NUOVO - PS (bar) - 1 decimale (min 3.0, max 50.0) - NON visibile a tecnicoDM329
  ts_temperatura?: number // NUOVO - TS (°C) - intero (min 50, max 250) - NON visibile a tecnicoDM329
  ts?: string // TS libero (valore singolo o intervallo, es. "-10 ÷ +100") - precompilato da catalogo
  categoria_ped?: CategoriaPED // NUOVO - Select I/II/III/IV - NON visibile a tecnicoDM329
  finitura_interna?: FinituraInternaOption // Select singola
  ancorato_terra?: boolean
  scarico?: ScaricoOption // Select singola
  note?: string
  gia_denunciato?: boolean // NUOVO - flag "già denunciato"
  matricola_inail?: string // NUOVO - Matricola INAIL (testo libero)
  valvola_sicurezza: ValvolaSicurezza // OBBLIGATORIA
  valvole_aggiuntive?: ValvolaSicurezza[] // Valvole oltre la principale (es. S1.1 + S1.2)
  manometro?: Manometro
  orientamento?: OrientamentoOption // Default VERTICALE
  ubicazione?: UbicazioneSerbatoioOption // Default SALA_COMPRESSORI
  ubicazione_altro?: string // Obbligatorio se ubicazione = ALTRO
  fluido?: FluidoOption // Default ARIA
  fluido_altro?: string // Obbligatorio se fluido = ALTRO
  foto_targhetta?: string // URL o base64
}

// ============================================================================
// SEZIONE 4: COMPRESSORI (C1-C5)
// ============================================================================

/**
 * Tipo costruttivo del compressore. Proprietà dell'apparecchiatura a catalogo.
 * Determina anche la classificazione DM329: i compressori a pistoni non hanno
 * serbatoio disoleatore e quindi risultano privi di recipienti in pressione.
 */
export type TipoCompressore = 'VITE' | 'PISTONI' | 'SCROLL' | 'CENTRIFUGO'

/**
 * Regolazione della velocità di rotazione. È una proprietà costruttiva del modello, quindi vive
 * nel catalogo apparecchiature (`specs.giri`) e in scheda dati si legge soltanto.
 *
 * Ha senso solo sui compressori rotativi a vite: sugli altri tipi resta vuota.
 */
export type TipoGiri = 'fissi' | 'variabili'

export interface Compressore {
  codice: string // C1, C2, ... C5
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  tipo?: TipoCompressore // Default VITE - da catalogo apparecchiature
  giri?: TipoGiri // Sola lettura: viene dal catalogo apparecchiature
  silenziato?: boolean // Cabinato/silenziato - concorre alla descrizione dell'impianto
  n_fabbrica?: string // OCR
  materiale_n?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  pressione_max?: number // bar (1 decimale, min 10, max 30)
  volume_aria_prodotto?: number // FAD (l/min) - intero (min 0, max 100000) - NON visibile a tecnicoDM329
  fad?: number // DEPRECATED - mantenuto per retrocompatibilità - FAD (l/min) - Volume d'aria prodotto - intero (min 0, max 100000)
  note?: string
  ha_disoleatore?: boolean // Flag per relazione con disoleatore
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 5: DISOLEATORI (C1.1-C5.1) - DIPENDENTI DA COMPRESSORI
// ============================================================================

export interface Disoleatore extends CampiRecipiente {
  codice: string // C1.1, C2.1, ... C5.1
  compressore_associato: string // C1, C2, ... C5
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  volume?: number // litri (intero, min 50, max 5000)
  ps_pressione_max?: number // NUOVO - PS (bar) - 1 decimale (min 3.0, max 50.0) - NON visibile a tecnicoDM329
  pressione_max?: number // DEPRECATED - mantenuto per retrocompatibilità - bar (1 decimale, min 10, max 30)
  ts_temperatura?: number // NUOVO - TS (°C) - intero (min 50, max 250) - NON visibile a tecnicoDM329
  ts?: string // TS libero (valore singolo o intervallo, es. "-10 ÷ +100") - precompilato da catalogo
  categoria_ped?: CategoriaPED // NUOVO - Select I/II/III/IV - NON visibile a tecnicoDM329
  note?: string
  gia_denunciato?: boolean // NUOVO - flag "già denunciato"
  matricola_inail?: string // NUOVO - Matricola INAIL (testo libero)
  valvola_sicurezza: ValvolaSicurezza // OBBLIGATORIA
  valvole_aggiuntive?: ValvolaSicurezza[] // Valvole oltre la principale
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 6: ESSICCATORI (E1-E4)
// ============================================================================

export interface Essiccatore {
  codice: string // E1, E2, E3, E4
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  ps_pressione_max?: number // NUOVO - PS (bar) - 1 decimale (min 3.0, max 50.0) - NON visibile a tecnicoDM329
  pressione_max?: number // DEPRECATED - mantenuto per retrocompatibilità - bar (1 decimale, min 10, max 30)
  volume_aria_trattata?: number // Q (l/min) - Volume d'aria trattata - intero (min 0, max 100000) - NON visibile a tecnicoDM329
  ha_scambiatore?: boolean // Flag per relazione con scambiatore
  tipo?: TipoEssiccatore // Frigorifero / a membrana / ad adsorbimento - opzionale
  note?: string
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 7: SCAMBIATORI (E1.1-E4.2) - DIPENDENTI DA ESSICCATORI
// ============================================================================

export interface Scambiatore extends CampiRecipiente {
  codice: string // E1.1, E1.2, … E4.2 — fino a due per essiccatore
  essiccatore_associato: string // E1, E2, E3, E4
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  ps_pressione_max?: number // NUOVO - PS (bar) - 1 decimale (min 3.0, max 50.0) - NON visibile a tecnicoDM329
  pressione_max?: number // DEPRECATED - mantenuto per retrocompatibilità - bar (1 decimale, min 10, max 30)
  ts_temperatura?: number // NUOVO - TS (°C) - intero (min 50, max 250) - NON visibile a tecnicoDM329
  ts?: string // TS libero (valore singolo o intervallo, es. "-10 ÷ +100") - precompilato da catalogo
  temperatura_max?: number // DEPRECATED - mantenuto per retrocompatibilità - TS (°C) - Temperatura massima ammissibile - intero (min 0, max 500)
  volume?: number // litri (intero, min 50, max 5000) - NON visibile a tecnicoDM329
  categoria_ped?: CategoriaPED // NUOVO - Select I/II/III/IV - NON visibile a tecnicoDM329 - Calcolato da PS × Volume
  note?: string
  gia_denunciato?: boolean // Lo scambiatore è recipiente soggetto a verifica, quindi immatricolabile
  matricola_inail?: string // Matricola INAIL (testo libero)
  /**
   * Posizioni delle valvole di sicurezza che proteggono questo recipiente (es. ['S1.1']).
   * Lo scambiatore non ha una valvola propria: è protetto da valvole poste altrove
   * nell'impianto, e quali siano non è deducibile dai dati della scheda.
   */
  valvole_protezione?: string[]
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 8: FILTRI (F1-F8)
// ============================================================================

export interface RecipienteFiltro extends CampiRecipiente {
  codice: string // F1.1, F2.1, ... F8.1
  filtro_associato: string // F1, F2, ... F8
  marca?: string // Suggerimento DB + OCR - NON visibile a tecnicoDM329
  modello?: string // Suggerimento DB + OCR - NON visibile a tecnicoDM329
  n_fabbrica?: string // OCR - NON visibile a tecnicoDM329
  anno?: number // intero (min 1980, max 2100) - NON visibile a tecnicoDM329
  ps_pressione_max?: number // PS (bar) - 1 decimale (min 3.0, max 50.0) - NON visibile a tecnicoDM329
  ts_temperatura?: number // TS (°C) - intero (min 50, max 250) - NON visibile a tecnicoDM329
  ts?: string // TS libero (valore singolo o intervallo) - precompilato da catalogo
  volume?: number // litri (intero, min 50, max 5000) - NON visibile a tecnicoDM329
  categoria_ped?: CategoriaPED // Calcolata da PS × Volume, come per gli altri recipienti
  note?: string // NON visibile a tecnicoDM329
  gia_denunciato?: boolean // NUOVO - flag "già denunciato"
  matricola_inail?: string // NUOVO - Matricola INAIL (testo libero)
  /** Posizioni delle valvole di sicurezza che proteggono questo recipiente (es. ['S1.1']) */
  valvole_protezione?: string[]
  foto_targhetta?: string // NON visibile a tecnicoDM329
}

/**
 * Prefiltro (a monte dell'essiccatore), filtro di linea (a valle) o filtro a carboni attivi.
 * Il carboni attivi, come il filtro di linea, sta a valle dell'essiccatore: solo il prefiltro
 * risale la catena di trattamento (vedi `rangoTrattamento` in `buildSchemaModel`).
 */
export type TipoFiltro = 'PREFILTRO' | 'LINEA' | 'CARBONI_ATTIVI'

/**
 * Principio di funzionamento dell'essiccatore. Proprietà costruttiva del modello: viaggia col
 * catalogo (`specs.tipo_essiccatore`), come il tipo dei compressori. Vuoto = non dichiarato.
 */
export type TipoEssiccatore = 'FRIGORIFERO' | 'MEMBRANA' | 'ADSORBIMENTO'

export interface Filtro {
  codice: string // F1, F2, ... F8
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  tipo?: TipoFiltro // Default LINEA
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  ps_pressione_max?: number // PS (bar) - opzionale: non conta ai fini della completezza
  ts_temperatura?: number // TS (°C) legacy - opzionale
  ts?: string // TS libero (valore singolo o intervallo), precompilato da catalogo - opzionale
  note?: string
  ha_recipiente?: boolean // Flag per relazione con recipiente filtro
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 9: SEPARATORI (SEP1-SEP3)
// ============================================================================

export interface Separatore {
  codice: string // SEP1, SEP2, SEP3
  marca?: string // Suggerimento DB + OCR
  modello?: string // Suggerimento DB + OCR
  n_fabbrica?: string // OCR
  anno?: number // intero (min 1980, max 2100)
  note?: string
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 9B: GENERATORI DI AZOTO (N1-N3) E SERBATOI INTERNI (NS1-NS24)
// ============================================================================

export interface GeneratoreAzoto {
  codice: string // N1, N2, N3
  marca?: string
  modello?: string
  n_fabbrica?: string
  anno?: number // intero (min 1980, max 2100)
  ps_pressione_max?: number // PS (bar)
  ts_temperatura?: number // TS (°C) legacy
  ts?: string // TS libero (valore singolo o intervallo)
  portata?: number // l/min — portata d'ARIA in ingresso al generatore
  note?: string
  foto_targhetta?: string
}

/**
 * Serbatoio interno di un generatore di azoto: stessi campi del disoleatore, ma agganciato
 * al generatore (`generatore_associato`) invece che al compressore. La valvola di sicurezza
 * principale è obbligatoria, come per ogni recipiente.
 */
export interface SerbatoioGeneratore extends CampiRecipiente {
  codice: string // NS1, NS2, ... NS24
  generatore_associato: string // N1, N2, N3
  marca?: string
  modello?: string
  n_fabbrica?: string
  anno?: number
  volume?: number // litri
  ps_pressione_max?: number
  pressione_max?: number // DEPRECATED
  ts_temperatura?: number
  ts?: string
  categoria_ped?: CategoriaPED
  note?: string
  gia_denunciato?: boolean
  matricola_inail?: string
  valvola_sicurezza: ValvolaSicurezza // OBBLIGATORIA
  valvole_aggiuntive?: ValvolaSicurezza[]
  foto_targhetta?: string
}

// ============================================================================
// SEZIONE 10: ALTRI APPARECCHI
// ============================================================================

export interface AltriApparecchi {
  marca?: string // Suggerimento DB
  modello?: string // Suggerimento DB
  n_fabbrica?: string
  anno?: number // intero (min 1980, max 2100)
  note?: string
  descrizione?: string // DEPRECATED - mantenuto per retrocompatibilità - Campo libero multiriga
}

// ============================================================================
// STRUTTURA COMPLETA SCHEDA DATI
// ============================================================================

export interface SchedaDatiCompleta {
  // Metadata
  id_scheda?: string
  data_creazione?: string
  data_ultima_modifica?: string
  stato: 'bozza' | 'completa'

  // Sezioni
  dati_generali: DatiGenerali
  dati_impianto: DatiImpianto
  serbatoi: Serbatoio[] // max 15
  compressori: Compressore[] // max 5
  disoleatori: Disoleatore[] // max 5 (dipendenti da compressori)
  essiccatori: Essiccatore[] // max 4
  scambiatori: Scambiatore[] // max 2 per essiccatore (dipendenti da essiccatori)
  filtri: Filtro[] // max 8
  recipienti_filtro: RecipienteFiltro[] // max 8 (dipendenti da filtri)
  separatori: Separatore[] // max 3
  // Facoltativi: le schede precedenti al generatore di azoto non li hanno (`undefined`, non `[]`).
  generatori_azoto?: GeneratoreAzoto[] // max 3
  serbatoi_generatore?: SerbatoioGeneratore[] // max 8 per generatore, 24 in tutto
  altri_apparecchi?: AltriApparecchi
}

// ============================================================================
// CONFIGURAZIONE LIMITI APPARECCHIATURE
// ============================================================================

export const EQUIPMENT_LIMITS = {
  serbatoi: { min: 1, max: 15, prefix: 'S' },
  compressori: { min: 1, max: 5, prefix: 'C' },
  disoleatori: { min: 0, max: 5, prefix: 'C', suffix: '.1' }, // Dipendenti
  essiccatori: { min: 1, max: 4, prefix: 'E' },
  // Dipendenti. Per gli array dipendenti `max` limita il numero del PADRE (E1..E4), non quanti
  // figli ha: quello lo dice `figliMax` in `CHILD_ARRAYS` (due scambiatori per essiccatore).
  scambiatori: { min: 0, max: 4, prefix: 'E', suffix: '.1' },
  filtri: { min: 1, max: 8, prefix: 'F' },
  recipienti_filtro: { min: 0, max: 8, prefix: 'F', suffix: '.1' }, // Dipendenti da filtri
  separatori: { min: 1, max: 3, prefix: 'SEP' },
  generatori_azoto: { min: 0, max: 3, prefix: 'N' },
  // Dipendenti dal generatore, ma con codice proprio (NS1..NS24), non derivato dal padre.
  serbatoi_generatore: { min: 0, max: 24, prefix: 'NS' },
} as const

/** Serbatoi interni ammessi per ogni generatore (il totale è `EQUIPMENT_LIMITS.serbatoi_generatore.max`). */
export const MAX_SERBATOI_PER_GENERATORE = 8

/** Gli array della scheda che contengono recipienti a pressione: l'unica lista, da importare. */
export const ARRAY_RECIPIENTI = [
  'serbatoi',
  'disoleatori',
  'scambiatori',
  'recipienti_filtro',
  'serbatoi_generatore',
] as const

/**
 * Serbatoi interni del generatore dato, in ordine di codice (NS1, NS2, NS3): non l'ordine
 * dell'array, che dopo una cancellazione e una nuova aggiunta diverge da quello della tabella
 * e dello schema. Il sort è stabile: a parità di numero resta l'ordine della scheda.
 */
export function serbatoiDelGeneratore(
  scheda: Pick<SchedaDatiCompleta, 'serbatoi_generatore'>,
  codiceGeneratore: string
): SerbatoioGeneratore[] {
  return (scheda.serbatoi_generatore ?? [])
    .filter((s) => s.generatore_associato === codiceGeneratore)
    .sort((a, b) => (parseCode(a.codice)?.num ?? 0) - (parseCode(b.codice)?.num ?? 0))
}

/** Generatori di azoto in ordine di codice (N1, N2, N3), non nell'ordine dell'array. */
export function generatoriInOrdine(
  scheda: Pick<SchedaDatiCompleta, 'generatori_azoto'>
): GeneratoreAzoto[] {
  return [...(scheda.generatori_azoto ?? [])].sort(
    (a, b) => (parseCode(a.codice)?.num ?? 0) - (parseCode(b.codice)?.num ?? 0)
  )
}

/** Falso se il generatore ha già 8 serbatoi interni o la scheda ne ha già 24 in tutto. */
export function puoAggiungereSerbatoioGeneratore(
  scheda: Pick<SchedaDatiCompleta, 'serbatoi_generatore'>,
  codiceGeneratore: string
): boolean {
  return (
    serbatoiDelGeneratore(scheda, codiceGeneratore).length < MAX_SERBATOI_PER_GENERATORE &&
    (scheda.serbatoi_generatore ?? []).length < EQUIPMENT_LIMITS.serbatoi_generatore.max
  )
}

/**
 * Descrizione del serbatoio interno in ogni documento. È l'unico punto in cui la stringa viene
 * composta: non va riscritta altrove.
 */
export function descrizioneSerbatoioGeneratore(s: SerbatoioGeneratore): string {
  return `Serbatoio interno generatore di azoto ${s.generatore_associato}`
}

// ============================================================================
// HELPER TYPES PER VALIDAZIONE
// ============================================================================

export interface ValidationResult {
  valid: boolean
  errors: ValidationError[]
}

export interface ValidationError {
  section: string
  field?: string
  equipment_code?: string
  message: string
  type: 'required' | 'dependency' | 'range' | 'format'
}

// ============================================================================
// OPZIONI SELECT/MULTISELECT
// ============================================================================

export const ARIA_ASPIRATA_OPTIONS: AriaAspirataOption[] = [
  'Pulita',
  'Vapori',
  'Acidi',
  'Polveri',
  'Umidità',
  'Altro',
]

export const RACCOLTA_CONDENSE_OPTIONS: RaccoltaCondenserOption[] = [
  'Nessuna',
  'separatore',
  'tanica',
  'altro',
]

/**
 * Opzioni dei campi che alimentano la relazione tecnica DM329. Per ciascuna, le etichette
 * leggibili usate nei selettori e nel dialog del catalogo. I valori vuoti sono ammessi:
 * il motore applica il default indicato nel commento del rispettivo campo.
 */
export const TIPO_COMPRESSORE_OPTIONS: TipoCompressore[] = ['VITE', 'PISTONI', 'SCROLL', 'CENTRIFUGO']
export const TIPO_COMPRESSORE_LABELS: Record<string, string> = {
  VITE: 'Rotativo a vite',
  PISTONI: 'A pistoni',
  SCROLL: 'Scroll',
  CENTRIFUGO: 'Centrifugo',
}

export const TIPO_GIRI_OPTIONS: TipoGiri[] = ['fissi', 'variabili']
export const TIPO_GIRI_LABELS: Record<string, string> = {
  fissi: 'a giri fissi',
  variabili: 'a giri variabili (inverter)',
}

export const ORIENTAMENTO_OPTIONS: OrientamentoOption[] = ['VERTICALE', 'ORIZZONTALE']
export const ORIENTAMENTO_LABELS: Record<string, string> = {
  VERTICALE: 'Verticale',
  ORIZZONTALE: 'Orizzontale',
}

export const UBICAZIONE_SERBATOIO_OPTIONS: UbicazioneSerbatoioOption[] = [
  'SALA_COMPRESSORI',
  'LINEA_DISTRIBUZIONE',
  'ALTRO',
]
export const UBICAZIONE_SERBATOIO_LABELS: Record<string, string> = {
  SALA_COMPRESSORI: 'Sala compressori',
  LINEA_DISTRIBUZIONE: 'Linea di distribuzione',
  ALTRO: 'Altra posizione',
}

export const FLUIDO_OPTIONS: FluidoOption[] = ['ARIA', 'AZOTO', 'ALTRO']
export const FLUIDO_LABELS: Record<string, string> = {
  ARIA: 'Aria',
  AZOTO: 'Azoto',
  ALTRO: 'Altro fluido',
}

export const TIPO_FILTRO_OPTIONS: TipoFiltro[] = ['PREFILTRO', 'LINEA', 'CARBONI_ATTIVI']
export const TIPO_FILTRO_LABELS: Record<string, string> = {
  PREFILTRO: 'Prefiltro',
  LINEA: 'Filtro di linea',
  CARBONI_ATTIVI: 'Filtro a carboni attivi',
}

export const TIPO_ESSICCATORE_OPTIONS: TipoEssiccatore[] = ['FRIGORIFERO', 'MEMBRANA', 'ADSORBIMENTO']
/** Voci del menu in scheda dati. */
export const TIPO_ESSICCATORE_LABELS: Record<string, string> = {
  FRIGORIFERO: 'Frigorifero',
  MEMBRANA: 'A membrana',
  ADSORBIMENTO: 'Ad adsorbimento',
}
/** Denominazione completa, come la portano la lista e la legenda dello schema. */
export const DESCRIZIONE_ESSICCATORE: Record<string, string> = {
  FRIGORIFERO: 'Essiccatore frigorifero',
  MEMBRANA: 'Essiccatore a membrana',
  ADSORBIMENTO: 'Essiccatore ad adsorbimento',
}

/** «Essiccatore frigorifero», …; «Essiccatore» se il tipo non è stato dichiarato. */
export function descrizioneEssiccatore(e: { tipo?: string | null }): string {
  return (e.tipo && DESCRIZIONE_ESSICCATORE[e.tipo]) || 'Essiccatore'
}

/** «Prefiltro», «Filtro di linea», «Filtro a carboni attivi»; vuoto vale filtro di linea. */
export function descrizioneFiltro(f: { tipo?: string | null }): string {
  return TIPO_FILTRO_LABELS[f.tipo || 'LINEA'] ?? TIPO_FILTRO_LABELS.LINEA
}

/**
 * Diametri nominali proposti nei selettori DN. Il valore memorizzato è sempre il DN in mm:
 * l'etichetta riporta anche i pollici perché è così che l'installatore li dichiara, ma la
 * conversione avviene qui, all'ingresso, e non in fase di generazione della relazione
 * (la soglia di esclusione delle tubazioni, DN 80, dev'essere confrontabile).
 */
export const DN_OPTIONS: { dn: number; label: string }[] = [
  { dn: 15, label: 'DN15 (1/2")' },
  { dn: 20, label: 'DN20 (3/4")' },
  { dn: 25, label: 'DN25 (1")' },
  { dn: 32, label: 'DN32 (1"1/4)' },
  { dn: 40, label: 'DN40 (1"1/2)' },
  { dn: 50, label: 'DN50 (2")' },
  { dn: 65, label: 'DN65 (2"1/2)' },
  { dn: 80, label: 'DN80 (3")' },
  { dn: 100, label: 'DN100 (4")' },
  { dn: 125, label: 'DN125 (5")' },
  { dn: 150, label: 'DN150 (6")' },
  { dn: 200, label: 'DN200 (8")' },
]

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Genera codice automatico per apparecchiatura
 */
export const generateEquipmentCode = (
  prefix: string,
  index: number,
  suffix?: string
): string => {
  return `${prefix}${index}${suffix || ''}`
}

/**
 * Verifica se un compressore ha un disoleatore associato
 */
export const hasDisoleatore = (
  compressoreCodice: string,
  disoleatori: Disoleatore[]
): boolean => {
  return disoleatori.some((d) => d.compressore_associato === compressoreCodice)
}

/**
 * Verifica se un essiccatore ha uno scambiatore associato
 */
export const hasScambiatore = (
  essiccatoreCodice: string,
  scambiatori: Scambiatore[]
): boolean => {
  return scambiatori.some((s) => s.essiccatore_associato === essiccatoreCodice)
}

/**
 * Verifica se un filtro ha un recipiente associato
 */
export const hasRecipienteFiltro = (
  filtroCodice: string,
  recipienti: RecipienteFiltro[]
): boolean => {
  return recipienti.some((r) => r.filtro_associato === filtroCodice)
}

/**
 * Calcola percentuale completamento sezione
 */
export const calculateSectionCompletion = (
  section: any,
  requiredFields: string[]
): number => {
  if (!section) return 0

  const filledFields = requiredFields.filter((field) => {
    const value = section[field]
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === 'boolean') return true
    return value !== null && value !== undefined && value !== ''
  }).length

  return Math.round((filledFields / requiredFields.length) * 100)
}
