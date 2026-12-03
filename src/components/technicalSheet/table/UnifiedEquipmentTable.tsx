import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useFieldArray, useFormContext, useWatch, type Control } from 'react-hook-form'
import {
  Box, Card, Typography, Button, Tooltip, Menu, MenuItem,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
} from '@mui/material'
import { Add as AddIcon, ChevronRight as ChevronRightIcon } from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { radii } from '@/theme/tokens'
import { AzioneIcona, CompletenessBar, CompletenessDot } from '@/components/common'
import { completezzaRiga, type Completezza } from '@/utils/schedaCompleteness'
import { ALTEZZA_BARRA } from '../TechnicalSheetHeader'
import { cellTdSx, PAD_CELLA, PAD_TITOLO_AZIONE } from './EquipmentCells'
import { useCellePrincipali } from './useCellePrincipali'
import { EquipmentDetailDialog, type DettaglioRiga, type RigaFascicolo } from './EquipmentDetailDialog'
import { nomeFileFascicolo } from '@/utils/practiceCode'
import { codiciValvoleDisoleatore, codiciValvoleSerbatoio } from '@/utils/valvoleImpianto'
import { SingleOCRButton } from '../SingleOCRButton'
import { useTecnicoDM329Visibility } from '@/hooks/useTecnicoDM329Visibility'
import { normalizeDiametroValvola, readSpec } from '@/services/equipmentAudit'
import { rowKeyOf, useEquipmentCatalogContext } from '../EquipmentCatalogContext'
import { VALVOLE_ROW_PREFIX } from '@/hooks/useHydrateCatalogOrigini'
import { useCampoExit } from './useCampoExit'
import { useRowCatalogDivergence } from '@/hooks/useRowCatalogDivergence'
import { useCatalogoPerTipi } from '@/hooks/useCatalogoPerTipo'
import { matchEquipment, type Candidato, type MotivoAmbiguita } from '@/utils/equipmentMatcher'
import { EquipmentMatchDialog } from '../EquipmentMatchDialog'
import { equipmentCatalogApi } from '@/services/api/equipmentCatalog'
import { UpdateCatalogDialog } from '../UpdateCatalogDialog'
import type { EquipmentCatalogItem } from '@/types'
import { calculateCategoriaPED } from '@/utils/categoriaPedCalculator'
import { EQUIPMENT_LIMITS, type EquipmentCatalogType } from '@/types'
import { MAX_SERBATOI_PER_GENERATORE, puoAggiungereSerbatoioGeneratore } from '@/types/technicalSheet'
import {
  childCode, collectCodes, compareCodes, figliMax, nextFreeChildCode, nextFreeCode, pruneSchedaRefs,
} from '@/utils/equipmentCodes'
import type { OCRExtractedData } from '@/types/ocr'
import {
  EQUIPMENT_DEFS, NEW_EQUIPMENT_KINDS, nuovaRiga,
  type EquipmentKind, type NewEquipmentKind, type EquipmentTypeDef,
} from './equipmentConfig'
import { useQueryClient } from '@tanstack/react-query'
import { fascicoloDocumentiApi } from '@/services/api/fascicoloDocumenti'
import { type MovimentoPratica } from '@/services/fascicolo/scadenza'
import { useAperturaApparecchiatura } from '../AperturaApparecchiatura'
import { PARENT_ARRAYS } from '@/services/fascicolo/codiciScheda'
import { codiciDisponibili, type ArrayPrincipale } from '@/utils/rinominaCodici'

/**
 * Colonne della tabella, con larghezza e allineamento dichiarati.
 *
 * Le larghezze non si calcolano sul contenuto: a `min-width: max-content` il passo delle
 * colonne cambiava da una riga all'altra e un numero di fabbrica lungo disallineava tutte
 * le altre. Le prime quattro restano agganciate a sinistra durante lo scorrimento.
 *
 * `conAzione` marca le colonne che mettono un pulsante a destra del valore: la loro
 * intestazione arretra di quella misura, altrimenti si appoggia al bordo della colonna
 * mentre le cifre finiscono venti pixel prima.
 */
interface ColDef {
  w: number
  sticky?: number
  titolo?: string
  unita?: string
  aria?: string
  align?: 'left' | 'right' | 'center'
  conAzione?: boolean
}

const COLONNE: ColDef[] = [
  { w: 34,  sticky: 0,   aria: 'stato di compilazione', align: 'center' },
  { w: 96,  sticky: 34,  aria: 'azioni' },
  { w: 92,  sticky: 130, titolo: 'Cod.' },
  { w: 32,  sticky: 222, aria: 'aggiunta a catalogo', align: 'center' },
  // Marca e modello: la cella le contiene entrambe, e a colonne troppo disuguali il
  // confine fra i due input non coincide con quello fra le due testate.
  { w: 168, titolo: 'Marca' },
  { w: 194, titolo: 'Modello' },
  { w: 74,  titolo: 'PS', unita: 'bar', align: 'right' },
  { w: 116, titolo: 'Capacità', unita: 'l · l/min', align: 'right', conAzione: true },
  { w: 130, titolo: 'TS', unita: '°C', align: 'center', conAzione: true },
  { w: 56,  titolo: 'Cat.' },
  { w: 62,  titolo: 'Anno', align: 'right' },
  { w: 150, titolo: 'N° fabbrica' },
]

const COL_COUNT = COLONNE.length
const LARGHEZZA_TABELLA = COLONNE.reduce((n, c) => n + c.w, 0)

/** Ascissa del primo montante del binario e passo di rientro per livello, in px. */
const BINARIO_X = 11
const RIENTRO_LIVELLO = 13

/** Celle agganciate a sinistra: restano visibili mentre la tabella scorre in orizzontale. */
const congelata = (left: number) => ({
  position: 'sticky' as const,
  left,
  zIndex: 1,
  bgcolor: 'background.paper',
})

/**
 * Righe da rendere, ordinate per codice. `i` resta l'indice reale nell'array di React Hook Form:
 * l'ordinamento riguarda solo la resa, non i percorsi dei campi.
 *
 * Il codice si legge dai valori osservati (`values`), che sono la fonte autorevole: è lì che
 * finiscono sia le modifiche dell'utente sia le riscritture esterne (batch OCR, normalizzazione).
 * `fields` di `useFieldArray` resta solo come ripiego al primo render, prima che l'osservazione
 * abbia prodotto un valore.
 */
const sortedEntries = (fields: any[], values: any[] | undefined) =>
  fields
    .map((f: any, i: number) => ({ f, i, code: (values?.[i]?.codice ?? f?.codice ?? '') as string }))
    .sort((a, b) => compareCodes(a.code, b.code))

/** Codici correnti di un array, per calcolare il prossimo numero libero. */
const codesOf = (fields: any[], values: any[] | undefined) =>
  fields.map((f: any, i: number) => values?.[i]?.codice ?? f?.codice)

const KIND_COLOR: Record<EquipmentKind, string> = {
  serbatoio: '#5aa6d6', compressore: '#d8a900', disoleatore: '#c99a00', essiccatore: '#4fa564',
  scambiatore: '#3f8f55', filtro: '#e07a4a', recipiente: '#c96a3f', separatore: '#b061c4', valvola: '#8892a0',
  generatore: '#2bb3a8', serbatoio_generatore: '#23948b',
}

interface OcrRef { equipmentType: EquipmentCatalogType; equipmentIndex: number; componentType?: 'valvola_sicurezza' }

/**
 * Montante del binario che lega una riga collegata alla propria principale: uno per ogni
 * livello di annidamento, del colore dell'antenato cui appartiene.
 *
 * `continua` dice se sotto questa riga il ramo di quel livello prosegue: dove non prosegue
 * il montante si ferma a metà riga, e il gruppo si chiude invece di sembrare interrotto.
 */
interface Guida { color: string; continua: boolean }

/** Applica dati OCR ai campi della riga (generico per tutti i tipi). */
const applyOcr = (def: EquipmentTypeDef, base: string, data: OCRExtractedData, setValue: (n: string, v: any) => void) => {
  if (data.marca) setValue(`${base}.marca`, data.marca)
  if (data.modello) setValue(`${base}.modello`, data.modello)
  if (data.n_fabbrica) setValue(`${base}.n_fabbrica`, data.n_fabbrica)
  if (data.anno) setValue(`${base}.anno`, data.anno)
  // La capacità del generatore di azoto è la portata d'aria in l/min, che l'estrazione restituisce
  // a parte: `volume` è la capacità in litri dei recipienti.
  const capacita = def.kind === 'generatore' ? data.portata_aria : data.volume
  if (def.capacitaField && capacita != null) setValue(`${base}.${def.capacitaField}`, capacita)
  if (def.pressioneField && data.pressione_max != null) setValue(`${base}.${def.pressioneField}`, data.pressione_max)
  if (data.ts && def.kind === 'generatore') setValue(`${base}.ts`, data.ts)
  if (data.materiale_n && def.extra.some((e) => e.name === 'materiale_n')) setValue(`${base}.materiale_n`, data.materiale_n)
  // Il diametro fa parte della chiave di variante: quel che la targhetta dice va ricondotto
  // alla scala canonica, altrimenti la lettura reintroduce le grafie che non distinguono.
  if (def.kind === 'valvola' && (data as any).diametro_pressione) {
    setValue(`${base}.diametro`, normalizeDiametroValvola((data as any).diametro_pressione))
  }
  if (def.mandatoryValvola && data.valvola_sicurezza) {
    const v = data.valvola_sicurezza
    if (v.marca) setValue(`${base}.valvola_sicurezza.marca`, v.marca)
    if (v.modello) setValue(`${base}.valvola_sicurezza.modello`, v.modello)
    if (v.n_fabbrica) setValue(`${base}.valvola_sicurezza.n_fabbrica`, v.n_fabbrica)
    if ((v as any).diametro_pressione) {
      setValue(`${base}.valvola_sicurezza.diametro`, normalizeDiametroValvola((v as any).diametro_pressione))
    }
  }
  if (def.kind === 'serbatoio' && data.manometro) {
    if (data.manometro.fondo_scala) setValue(`${base}.manometro.fondo_scala`, data.manometro.fondo_scala)
    if (data.manometro.segno_rosso) setValue(`${base}.manometro.segno_rosso`, data.manometro.segno_rosso)
  }
}

/** Auto-calc Categoria PED (PS × capacità) — attivo solo per i tipi con autoPed. */
const useAutoPed = (control: Control<any>, base: string, def: EquipmentTypeDef, enabled: boolean) => {
  const { setValue } = useFormContext()
  const ps = useWatch({ control, name: def.pressioneField ? `${base}.${def.pressioneField}` : `${base}.__noPs` })
  const cap = useWatch({ control, name: def.capacitaField ? `${base}.${def.capacitaField}` : `${base}.__noCap` })
  useEffect(() => {
    if (!enabled || !def.autoPed) return
    const cat = calculateCategoriaPED(ps, cap)
    if (cat) setValue(`${base}.categoria_ped`, cat, { shouldValidate: true })
  }, [ps, cap, enabled, base, def.autoPed, setValue])
}

interface EqRowProps {
  control: Control<any>
  def: EquipmentTypeDef
  base: string
  code: string
  /** Chiave della riga nella mappa delle provenienze dal catalogo. */
  rowKey: string
  /** Chiamata quando il fuoco lascia una cella della riga: verifica lo scostamento dal catalogo. */
  onCampoExit: () => void
  /** Applica al form i dati tecnici della voce scelta a catalogo. */
  onSelected: (specs: Record<string, any>, item?: EquipmentCatalogItem) => void
  /** Riceve i dati letti dalla targhetta e decide se agganciarli al catalogo. */
  onOcrLetto: (dati: OCRExtractedData) => void
  /** Un montante per ogni livello di annidamento; vuoto per le righe principali. */
  guide: Guida[]
  /**
   * Colore del montante che scende da questa riga alle proprie collegate, dalla metà in giù.
   *
   * Senza, il binario delle collegate comincia dal bordo alto della loro prima riga e sembra
   * spuntare dal nulla: il ramo va fatto partire da chi lo genera.
   */
  discendente?: string
  adv: boolean
  ocr: OcrRef
  /** Posizione nell'elenco navigabile della finestra dei dettagli. */
  indice: number
  onSelect: (indice: number) => void
  selezionata: boolean
}

const EqRow = ({
  control, def, base, code, rowKey, onCampoExit, onSelected, onOcrLetto, guide, discendente, adv, ocr, indice, onSelect, selezionata,
}: EqRowProps) => {
  // Il confine è la cella: la verifica scatta anche passando da una colonna all'altra della
  // stessa riga, non solo lasciando la riga.
  const campoExit = useCampoExit(onCampoExit, 'td')
  useAutoPed(control, base, def, adv)

  const color = KIND_COLOR[def.kind]
  const depth = guide.length

  // Completezza della riga: conteggio su valori già in memoria, nessuna scrittura.
  const valoriRiga = useWatch({ control, name: base })
  const completezza = completezzaRiga(def, valoriRiga)

  /**
   * Cella che ospita il «+» dell'autocomplete. È uno stato e non un ref perché il
   * portale ha bisogno di un nodo già montato: con un ref il primo render lo troverebbe
   * ancora nullo e il pulsante non comparirebbe finché la riga non cambia per altro.
   */
  const [cellaAggiunta, setCellaAggiunta] = useState<HTMLElement | null>(null)

  const celle = useCellePrincipali({
    control, def, base, adv, onSelected, contenitoreAggiunta: cellaAggiunta,
  })
  const modelloHidden = celle.nascosta('modello')

  const apri = () => onSelect(indice)

  /** Le celle agganciate seguono la riga anche nel colore di selezione. */
  const fondoCongelato = selezionata ? alpha(color, 0.16) : undefined

  /** Ultima riga del gruppo: chiude il blocco con il filetto pieno delle principali. */
  const chiudeGruppo = depth > 0 && guide.every((g) => !g.continua)

  /**
   * Stili delle celle della riga, in un oggetto solo.
   *
   * Tre condizioni indipendenti li toccano — selezione, appartenenza a un gruppo,
   * profondità — e scriverle come tre voci `'& > td'` separate significherebbe che
   * l'ultima cancella le precedenti: una riga collegata e selezionata perderebbe il
   * proprio fondo.
   */
  const stiliCella = {
    ...(selezionata ? { bgcolor: alpha(color, 0.12) } : {}),
    // Filetto interno più tenue fra le righe di uno stesso gruppo: il legame si vede
    // prima del confine.
    ...(depth > 0 && !chiudeGruppo
      ? { borderBottomColor: (t: any) => alpha(t.palette.divider, 0.45) }
      : {}),
    ...(depth > 0 ? { fontSize: '0.78rem' } : {}),
  }

  /**
   * Le righe collegate sono più basse e con un carattere più piccolo delle principali: si
   * leggono come un dettaglio della riga sopra invece che come apparecchiature di pari
   * grado. Si comprime solo il verticale — toccare i rientri orizzontali romperebbe
   * l'allineamento delle colonne fra righe di livello diverso.
   */
  const compressioneFiglia = depth > 0 ? {
    '& .MuiInputBase-input, & .MuiSelect-select, & .MuiAutocomplete-input': {
      fontSize: '0.78rem !important',
      paddingTop: '2px !important',
      paddingBottom: '2px !important',
    },
  } : {}

  return (
    <Box
      component="tr"
      {...campoExit}
      sx={{
        '&:hover > td': { bgcolor: alpha(color, 0.06) },
        '& > td': stiliCella,
        ...compressioneFiglia,
      }}
    >
      {/* STATO DI COMPILAZIONE */}
      <Box component="td" sx={{ ...cellTdSx, ...congelata(COLONNE[0].sticky!), bgcolor: fondoCongelato ?? 'background.paper', textAlign: 'center' }}>
        <CompletenessDot completezza={completezza} soggetto={code} />
      </Box>

      {/* AZIONI: dettagli e lettura targhetta. Il pulsante porta la parola «Dettagli» e non
          una sola freccia: era l'unica via al pannello di destra e nessuno la trovava.
          Eliminazione e apparecchiature collegate stanno nella finestra, dove c'è spazio per
          dire cosa fanno invece di affidarlo a due icone da 20px. */}
      <Box component="td" sx={{ ...cellTdSx, ...congelata(COLONNE[1].sticky!), bgcolor: fondoCongelato ?? 'background.paper', px: 0.25, whiteSpace: 'nowrap' }}>
        <Box sx={{ display: 'flex', gap: 0.25, alignItems: 'center', '& .MuiIconButton-root': { p: 0.25 } }}>
          <Button
            size="small"
            variant={selezionata ? 'contained' : 'outlined'}
            onClick={apri}
            aria-label={`Dettagli di ${code}`}
            endIcon={<ChevronRightIcon />}
            sx={{
              minWidth: 0, px: 0.6, py: 0, fontSize: '0.66rem', lineHeight: 1.9,
              textTransform: 'none', whiteSpace: 'nowrap',
              '& .MuiButton-endIcon': { ml: 0.2, '& svg': { fontSize: '0.85rem' } },
            }}
          >
            Dettagli
          </Button>
          <SingleOCRButton equipmentType={ocr.equipmentType} equipmentIndex={ocr.equipmentIndex} componentType={ocr.componentType} onOCRComplete={onOcrLetto} />
        </Box>
      </Box>

      {/* COD. — anche il codice apre i dettagli: è il modo più diretto di dire «questa riga».
          I montanti del binario scendono da qui: è la colonna dove il legame fra una
          collegata e la sua principale è leggibile senza spiegazioni. */}
      <Box
        component="td"
        sx={{
          // Niente `position: relative` qui: `congelata` la rende già `sticky`, che è
          // altrettanto un elemento posizionato — i montanti del binario si ancorano a
          // lei lo stesso, mentre `relative` le toglierebbe l'aggancio a sinistra.
          ...cellTdSx, ...congelata(COLONNE[2].sticky!),
          bgcolor: fondoCongelato ?? 'background.paper',
          pl: `${PAD_CELLA + depth * RIENTRO_LIVELLO}px`, pr: 0.5,
          whiteSpace: 'nowrap',
          fontWeight: depth === 0 ? 700 : 600,
          color: depth === 0 ? color : 'text.secondary',
          fontSize: depth === 0 ? '0.82rem' : '0.76rem',
        }}
      >
        {guide.map((g, l) => (
          <Fragment key={l}>
            {/* Il montante che si ferma a metà riga è la chiusura del ramo, e va disegnato
                solo dove quel ramo si chiude davvero: sul proprio figlio diretto (il livello
                che porta il baffo). Su una riga più profonda — la valvola di un disoleatore,
                C1.2 — i montanti degli antenati si fermavano a metà anche loro, e accanto al
                baffo si leggevano come un secondo gancio di collegamento. */}
            {(g.continua || l === depth - 1) && (
              <Box sx={{
                position: 'absolute', left: `${BINARIO_X + l * RIENTRO_LIVELLO}px`,
                top: 0, bottom: g.continua ? 0 : '50%', width: '1.5px',
                bgcolor: alpha(g.color, 0.45),
              }} />
            )}
            {l === depth - 1 && (
              <Box sx={{
                position: 'absolute', left: `${BINARIO_X + l * RIENTRO_LIVELLO}px`,
                top: 'calc(50% - 0.75px)', width: 9, height: '1.5px',
                bgcolor: alpha(g.color, 0.45),
              }} />
            )}
          </Fragment>
        ))}
        {/* Il ramo verso le proprie collegate parte da qui, a metà riga: sotto, la prima
            collegata lo riprende dal proprio bordo alto e il binario risulta continuo. */}
        {discendente && (
          <Box sx={{
            position: 'absolute', left: `${BINARIO_X + depth * RIENTRO_LIVELLO}px`,
            top: '50%', bottom: 0, width: '1.5px',
            bgcolor: alpha(discendente, 0.45),
          }} />
        )}
        <Tooltip title={`Dettagli di ${code}`} placement="top">
          <Box
            component="button"
            type="button"
            onClick={apri}
            aria-label={`Dettagli di ${code}`}
            sx={{
              position: 'relative', p: 0, border: 0, background: 'none', font: 'inherit', color: 'inherit',
              cursor: 'pointer', textDecoration: 'underline', textDecorationStyle: 'dotted',
              textUnderlineOffset: '3px', textDecorationColor: alpha(color, 0.5),
              '&:hover': { textDecorationStyle: 'solid', textDecorationColor: 'currentColor' },
            }}
          >
            {code}
          </Box>
        </Tooltip>
      </Box>

      {/* AGGIUNTA A CATALOGO: colonna propria, subito dopo il codice. Il pulsante
          arriva per portale dall'autocomplete, che sa se la voce manca a catalogo. */}
      <Box
        component="td"
        ref={setCellaAggiunta}
        sx={{ ...cellTdSx, ...congelata(COLONNE[3].sticky!), bgcolor: fondoCongelato ?? 'background.paper', textAlign: 'center', lineHeight: 0 }}
      />

      {/* MARCA / MOD. */}
      {modelloHidden ? (
        <>
          <Box component="td" sx={cellTdSx}>{celle.soloMarca}</Box>
          <Box component="td" sx={cellTdSx} />
        </>
      ) : (
        <Box component="td" colSpan={2} sx={cellTdSx}>
          {/* Nessun rientro sulla cella e i due autocomplete a metà esatta: così il
              confine fra Marca e Modello cade dove cade quello fra le due testate.
              Il rientro del testo lo mette l'autocomplete stesso (denseInputSx). */}
          <Box sx={{ '& > div': { display: 'flex', gap: 0 }, '& > div > .MuiAutocomplete-root': { flex: '1 1 0', minWidth: 0 } }}>
            {celle.marcaModello(true)}
          </Box>
        </Box>
      )}

      {/* PRESSIONE — viene prima della capacità: è la PS a determinare quale variante di
          modello si sta censendo, e quindi quale volume/FAD/Qmax il catalogo propone. */}
      <Box component="td" sx={cellTdSx}>{celle.ps}</Box>
      {/* CAPACITÀ — si sceglie fra i valori che il catalogo dichiara per il modello */}
      <Box component="td" sx={cellTdSx}>{celle.capacita}</Box>
      {/* TS */}
      <Box component="td" sx={cellTdSx}>{celle.ts}</Box>
      {/* CAT. */}
      <Box component="td" sx={cellTdSx}>{celle.cat}</Box>
      {/* ANNO */}
      <Box component="td" sx={cellTdSx}>{celle.anno}</Box>
      {/* N.F. */}
      <Box component="td" sx={cellTdSx}>{celle.nf}</Box>
    </Box>
  )
}

/**
 * Conferma di eliminazione in sospeso. NON si usa `window.confirm`: basta che una volta
 * l'utente spunti «impedisci a questa pagina di creare altre finestre di dialogo» perché
 * il browser risponda `false` a ogni conferma successiva senza mostrarla, e da lì in poi
 * tutti i cestini della scheda risultano muti fino al ricaricamento della pagina.
 */
interface PendingDelete { testo: string; conferma: () => void }
type AskDelete = (label: string, code: string, conferma: () => void) => void

/**
 * Targhetta già letta che aspetta una decisione dell'operatore.
 *
 * Si porta dietro tutto quel che serve ad applicarla dopo: la riga cui appartiene (`def`,
 * `base`), il suo applicatore di catalogo, e l'identità con cui verificare — al momento
 * della risposta, che può arrivare molto più tardi — che a quel percorso ci sia ancora la
 * stessa apparecchiatura.
 */
interface TarghettaInAttesa {
  datiOcr: OCRExtractedData
  candidati: Candidato[]
  motivo: MotivoAmbiguita
  def: EquipmentTypeDef
  base: string
  identita: { path: string; value: string }
  applica: (specs: Record<string, any>, item?: EquipmentCatalogItem) => void
}

interface UnifiedEquipmentTableProps {
  control: Control<any>
  errors: any
  /** Completezza dell'insieme, già calcolata dal form. */
  completezza: Completezza
  righeComplete: { complete: number; totali: number }
  /** Azioni della barra strumenti che non appartengono alla tabella (batch OCR). */
  azioni?: ReactNode
  /** Codice pratica e cliente: servono a nominare il fascicolo di ogni apparecchiatura. */
  codicePratica?: string
  ragioneSociale?: string
  /** Pratica a cui appartengono i fascicoli: serve a salvarne e a rileggerne i documenti. */
  requestId?: string
  /** Stato e date della pratica: da qui si ricava quando i documenti dei fascicoli scadono. */
  movimenti?: MovimentoPratica
  /**
   * Rinomina o scambio del codice di un'apparecchiatura principale. La esegue la pagina, che ha
   * in mano il salvataggio automatico: assente, il pulsante non compare.
   */
  onRinominaCodice?: (array: ArrayPrincipale, da: string, a: string) => Promise<void>
}

export const UnifiedEquipmentTable = ({
  control, completezza, righeComplete, azioni, codicePratica = '', ragioneSociale = '', requestId = '', movimenti,
  onRinominaCodice,
}: UnifiedEquipmentTableProps) => {
  const queryClient = useQueryClient()
  const { showAdvancedFields: adv, showRecipienteFiltro, isTecnicoDM329 } = useTecnicoDM329Visibility()
  const { setValue, getValues } = useFormContext()
  const { setOrigine } = useEquipmentCatalogContext()
  const divergenza = useRowCatalogDivergence()
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null)
  const [pending, setPending] = useState<PendingDelete | null>(null)
  /** Targhetta in attesa di una decisione dell'operatore. */
  const [daScegliere, setDaScegliere] = useState<TarghettaInAttesa | null>(null)

  /**
   * I tipi di catalogo che questa tabella può ospitare, stabili fra i render.
   *
   * L'elenco si ricava da `EQUIPMENT_DEFS`, che è una costante di modulo: non dipende da
   * quante righe la scheda abbia e non cambia mai. È la condizione perché il caricamento del
   * catalogo resti **una sola** chiamata, qui nel corpo della tabella. Dentro `EqRow` — che è
   * istanziato una volta per riga — il numero di hook cambierebbe a ogni aggiunta o
   * eliminazione di apparecchiatura, che è esattamente ciò che le regole degli hook vietano.
   */
  const tipiInTabella = useMemo(
    () => [...new Set(Object.values(EQUIPMENT_DEFS).map((d) => d.catalogType))],
    []
  )
  const catalogoPerTipo = useCatalogoPerTipi(tipiInTabella)

  /**
   * Riga con i dettagli aperti, come posizione nell'elenco delle righe rese.
   *
   * Si tiene l'indice e non l'oggetto perché la finestra scorre da un'apparecchiatura
   * all'altra: con l'oggetto la freccia «successiva» non avrebbe da nessuna parte l'ordine
   * in cui le righe compaiono in tabella, che è l'ordine in cui ci si aspetta di scorrerle.
   */
  const [aperta, setAperta] = useState<number | null>(null)
  const chiudiDettaglio = () => setAperta(null)

  const ask: AskDelete = (label, code, conferma) =>
    setPending({ testo: `Confermi di voler eliminare ${label} ${code}?`, conferma })

  const serbatoi = useFieldArray({ control, name: 'serbatoi' })
  const compressori = useFieldArray({ control, name: 'compressori' })
  const disoleatori = useFieldArray({ control, name: 'disoleatori' })
  const essiccatori = useFieldArray({ control, name: 'essiccatori' })
  const scambiatori = useFieldArray({ control, name: 'scambiatori' })
  const filtri = useFieldArray({ control, name: 'filtri' })
  const recipienti = useFieldArray({ control, name: 'recipienti_filtro' })
  const separatori = useFieldArray({ control, name: 'separatori' })
  const generatori = useFieldArray({ control, name: 'generatori_azoto' })
  const serbatoiGen = useFieldArray({ control, name: 'serbatoi_generatore' })

  // I codici vengono dai valori del form, non da `fields`: vedi sortedEntries.
  const serbatoiVals = useWatch({ control, name: 'serbatoi' }) as any[] | undefined
  const compressoriVals = useWatch({ control, name: 'compressori' }) as any[] | undefined
  const disoleatoriVals = useWatch({ control, name: 'disoleatori' }) as any[] | undefined
  const essiccatoriVals = useWatch({ control, name: 'essiccatori' }) as any[] | undefined
  const scambiatoriVals = useWatch({ control, name: 'scambiatori' }) as any[] | undefined
  const filtriVals = useWatch({ control, name: 'filtri' }) as any[] | undefined
  const recipientiVals = useWatch({ control, name: 'recipienti_filtro' }) as any[] | undefined
  const separatoriVals = useWatch({ control, name: 'separatori' }) as any[] | undefined
  const generatoriVals = useWatch({ control, name: 'generatori_azoto' }) as any[] | undefined
  const serbatoiGenVals = useWatch({ control, name: 'serbatoi_generatore' }) as any[] | undefined

  const fieldArrays: Record<string, { replace: (v: any[]) => void }> = {
    serbatoi, compressori, disoleatori, essiccatori,
    scambiatori, filtri, recipienti_filtro: recipienti, separatori,
    generatori_azoto: generatori, serbatoi_generatore: serbatoiGen,
  }

  /**
   * Ripulisce i riferimenti rimasti appesi dopo un'eliminazione.
   *
   * Serve perché i codici si riassegnano: eliminato C1, il compressore creato dopo torna a
   * chiamarsi C1 ed erediterebbe il disoleatore orfano e le valvole ancora citate come
   * protezione altrove — è così che una riga nuova compare già popolata.
   *
   * `replace` solo sugli array effettivamente cambiati: rigenera gli id di `useFieldArray` e
   * quindi rimonta le righe, cosa che non ha senso pagare su un array intatto.
   */
  const dopoEliminazione = () => {
    // La finestra punta a una posizione nell'elenco: dopo un'eliminazione l'elenco cambia
    // e quella posizione indica un'altra apparecchiatura. Si chiude.
    setAperta(null)

    const attuale = getValues() as Record<string, any>
    const { scheda, changed } = pruneSchedaRefs(attuale)
    if (changed) {
      for (const [nome, fa] of Object.entries(fieldArrays)) {
        if (scheda[nome] !== attuale[nome]) fa.replace(scheda[nome] ?? [])
      }
    }

    // I codici si riassegnano: senza questa potatura un'apparecchiatura nuova che eredita il
    // numero di una eliminata si ritroverebbe in casa i documenti di quella vecchia.
    if (requestId) {
      const validi = [...collectCodes(scheda)]
      fascicoloDocumentiApi
        .eliminaOrfani(requestId, validi)
        .then((n) => { if (n > 0) queryClient.invalidateQueries({ queryKey: ['fascicolo-documenti'] }) })
        .catch((e) => console.error('Pulizia dei documenti orfani non riuscita:', e))
    }
  }

  /**
   * Valvole aggiuntive di un recipiente.
   *
   * Non passano da `useFieldArray`: vivono dentro un array già gestito da uno, e un secondo
   * field array annidato terrebbe l'elenco delle righe dentro il componente che lo monta —
   * mentre la finestra dei dettagli ha bisogno che l'elenco completo, valvole comprese, si
   * possa costruire qui, dove si sa in che ordine le righe compaiono.
   */
  const aggiuntiveDi = (recipiente: any): any[] => recipiente?.valvole_aggiuntive ?? []

  const appendiValvola = (base: string, correnti: any[]) =>
    setValue(`${base}.valvole_aggiuntive`, [...correnti, nuovaRiga(EQUIPMENT_DEFS.valvola, null)], { shouldDirty: true })

  const rimuoviValvola = (base: string, correnti: any[], j: number) => {
    setValue(`${base}.valvole_aggiuntive`, correnti.filter((_, k) => k !== j), { shouldDirty: true })
    dopoEliminazione()
  }

  /** Conteggio e massimo per i tipi creabili: serve a disabilitare la voce di menu. */
  const newKindState: Record<NewEquipmentKind, { count: number; max: number }> = {
    serbatoio: { count: serbatoi.fields.length, max: EQUIPMENT_LIMITS.serbatoi.max },
    compressore: { count: compressori.fields.length, max: EQUIPMENT_LIMITS.compressori.max },
    essiccatore: { count: essiccatori.fields.length, max: EQUIPMENT_LIMITS.essiccatori.max },
    filtro: { count: filtri.fields.length, max: EQUIPMENT_LIMITS.filtri.max },
    separatore: { count: separatori.fields.length, max: EQUIPMENT_LIMITS.separatori.max },
    generatore: { count: generatori.fields.length, max: EQUIPMENT_LIMITS.generatori_azoto.max },
  }

  const addNew = (kind: EquipmentKind) => {
    setMenuAnchor(null)
    switch (kind) {
      case 'serbatoio': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.serbatoi.prefix, codesOf(serbatoi.fields, serbatoiVals), EQUIPMENT_LIMITS.serbatoi.max)
        if (codice) serbatoi.append(nuovaRiga(EQUIPMENT_DEFS.serbatoio, codice))
        break
      }
      case 'compressore': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.compressori.prefix, codesOf(compressori.fields, compressoriVals), EQUIPMENT_LIMITS.compressori.max)
        if (codice) compressori.append(nuovaRiga(EQUIPMENT_DEFS.compressore, codice, { ha_disoleatore: false }))
        break
      }
      case 'essiccatore': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.essiccatori.prefix, codesOf(essiccatori.fields, essiccatoriVals), EQUIPMENT_LIMITS.essiccatori.max)
        if (codice) essiccatori.append(nuovaRiga(EQUIPMENT_DEFS.essiccatore, codice, { ha_scambiatore: false }))
        break
      }
      case 'filtro': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.filtri.prefix, codesOf(filtri.fields, filtriVals), EQUIPMENT_LIMITS.filtri.max)
        if (codice) filtri.append(nuovaRiga(EQUIPMENT_DEFS.filtro, codice, { ha_recipiente: false }))
        break
      }
      case 'separatore': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.separatori.prefix, codesOf(separatori.fields, separatoriVals), EQUIPMENT_LIMITS.separatori.max)
        if (codice) separatori.append(nuovaRiga(EQUIPMENT_DEFS.separatore, codice))
        break
      }
      case 'generatore': {
        const codice = nextFreeCode(EQUIPMENT_LIMITS.generatori_azoto.prefix, codesOf(generatori.fields, generatoriVals), EQUIPMENT_LIMITS.generatori_azoto.max)
        if (codice) generatori.append(nuovaRiga(EQUIPMENT_DEFS.generatore, codice))
        break
      }
    }
  }

  /**
   * Applica al form i dati tecnici della voce scelta a catalogo, e annota da dove vengono.
   *
   * L'annotazione è il termine di paragone per accorgersi, più tardi, che l'utente ha
   * scostato un valore dal default del catalogo, ed è la riga su cui riscrivere se decide di
   * riportarcelo. Si conserva la voce intera, non la sua pressione: due varianti dello stesso
   * modello possono dichiararne una uguale e si confonderebbero fra loro.
   *
   * Arriva sempre dopo una chiamata di rete: se nel frattempo un'eliminazione ha fatto scalare
   * gli indici, `base` non indica più quella riga e scrivere sporcherebbe quella subentrata.
   * Prima di scrivere si verifica che al percorso ci sia ancora il codice atteso.
   *
   * Per le valvole l'identità è quella del recipiente che le porta: la valvola non memorizza
   * un codice proprio, la sua posizione è calcolata.
   */
  const selettoreCatalogo =
    (def: EquipmentTypeDef, base: string, rowKey: string, identita: { path: string; value: string }) =>
      (specs: Record<string, any>, item?: EquipmentCatalogItem) => {
        if (getValues(identita.path) !== identita.value) return
        Object.entries(def.specsMap).forEach(([specKey, field]) => {
          const v = readSpec(def.catalogType, specs, specKey)
          if (v === null) return
          setValue(`${base}.${field}`, field === 'ts' ? String(v) : v)
        })
        if (!item) return
        setOrigine(rowKey, { catalogItem: item, appliedSpecs: (item.specs ?? {}) as Record<string, unknown> })
      }

  /** Handler di fine compilazione di un campo: verifica lo scostamento dai dati di catalogo. */
  const uscita = (def: EquipmentTypeDef, base: string, rowKey: string, code: string) => () =>
    divergenza.verificaRiga({ tipo: def.catalogType, base, rowKey, codice: code })

  /**
   * Applica alla riga la voce di catalogo riconosciuta dalla targhetta.
   *
   * Due passaggi, in quest'ordine. Prima la targhetta per intero, con la strada di sempre:
   * porta dati che al modello non appartengono e che il catalogo non ha — numero di
   * fabbrica, anno, e quel che si legge sulla stessa foto dei componenti a bordo (la valvola
   * di un serbatoio, i due indici del manometro). Poi il catalogo, che sovrascrive marca,
   * modello e dati tecnici: su quelli è lui la fonte autorevole, ed è il motivo per cui si
   * fa il riconoscimento.
   *
   * Il secondo passaggio è `applica`, cioè `selettoreCatalogo`: lo stesso applicatore della
   * selezione manuale. È lì che si registra la provenienza della riga, e dalla provenienza
   * dipendono il controllo di scostamento e la riscrittura a catalogo. Scrivere i valori a
   * mano li lascerebbe orfani, che è il difetto che questo lavoro corregge.
   */
  const applicaCandidato = (
    def: EquipmentTypeDef,
    base: string,
    dati: OCRExtractedData,
    candidato: Candidato,
    applica: (specs: Record<string, any>, item?: EquipmentCatalogItem) => void
  ) => {
    applyOcr(def, base, dati, setValue)
    setValue(`${base}.marca`, candidato.riga.marca)
    setValue(`${base}.modello`, candidato.riga.modello)
    applica((candidato.riga.specs ?? {}) as Record<string, any>, candidato.riga)
    // A voce usata: è il conteggio che ordina i suggerimenti dell'autocomplete. Non si aspetta
    // e il fallimento si ingoia — la scheda è già compilata comunque. Il `catch` vuoto serve:
    // `incrementUsage` rilancia l'errore e `void` scarta il valore, non il rifiuto, che senza
    // handler diventerebbe una unhandled rejection (nel progetto non c'è alcun listener
    // `unhandledrejection` che la raccolga).
    equipmentCatalogApi.incrementUsage(candidato.riga.id).catch(() => {})
  }

  /**
   * La riga è ancora quella per cui la targhetta era stata letta.
   *
   * Fra la lettura e la scrittura passa una chiamata di rete, e con il popup di scelta anche
   * il tempo che l'operatore ci mette a rispondere: se nel frattempo un'eliminazione ha fatto
   * scalare gli indici, `base` non indica più quell'apparecchiatura e scrivere sporcherebbe
   * quella subentrata. Stessa guardia, e stessa ragione, di `selettoreCatalogo`.
   */
  const ancoraLaStessaRiga = (identita: { path: string; value: string }) =>
    getValues(identita.path) === identita.value

  /**
   * Dati appena letti da una targhetta: si tenta di ricondurli a una voce di catalogo.
   *
   * Tre esiti. Riconoscimento certo: si applica e basta. Ambiguo: si mette la targhetta in
   * attesa e si chiede all'operatore quale voce sia. Nessuna corrispondenza: si scrive quel
   * che la targhetta dice, che è la strada di sempre — l'apparecchiatura è davvero nuova per
   * il catalogo, e il «+» dell'autocomplete comparirà per invitare a censirla.
   */
  const ocrLetto = (
    def: EquipmentTypeDef,
    base: string,
    identita: { path: string; value: string },
    applica: (specs: Record<string, any>, item?: EquipmentCatalogItem) => void,
    righeCatalogo: EquipmentCatalogItem[]
  ) => (dati: OCRExtractedData) => {
    if (!ancoraLaStessaRiga(identita)) return

    const esito = matchEquipment(def.kind, dati, righeCatalogo)

    if (esito.esito === 'certo') {
      applicaCandidato(def, base, dati, esito.candidato, applica)
      return
    }
    if (esito.esito === 'ambiguo') {
      setDaScegliere({
        datiOcr: dati, candidati: esito.candidati, motivo: esito.motivo, def, base, identita, applica,
      })
      return
    }
    applyOcr(def, base, dati, setValue)
  }

  /**
   * Righe della tabella e, in parallelo, l'elenco su cui la finestra dei dettagli scorre.
   *
   * I due nascono insieme perché devono avere lo stesso ordine: la freccia «successiva»
   * porta all'apparecchiatura che si vede sotto, non a quella che capita dopo nel modello dati.
   */
  const rows: ReactNode[] = []
  const voci: DettaglioRiga[] = []

  /**
   * Fascicolo di un'apparecchiatura: nome del file e apparecchiature che entrano nel contesto.
   *
   * Le valvole e l'apparecchiatura principale si passano come percorsi del form, non come
   * valori: è la finestra a osservarli, così i dati di targa con cui si riconoscono i documenti
   * restano quelli correnti anche mentre li si corregge.
   */
  const fascicoloDi = (args: {
    code: string
    valvole?: { codice: string; base: string }[]
    principale?: { codice: string; base: string; def: EquipmentTypeDef } | null
  }): RigaFascicolo => ({
    nomeFile: nomeFileFascicolo(codicePratica, args.code, ragioneSociale),
    valvole: args.valvole ?? [],
    principale: args.principale ?? null,
    requestId,
    codice: args.code,
    movimenti,
  })

  /** Aggiunge una riga alla tabella e la relativa voce all'elenco navigabile. */
  const aggiungiRiga = (args: {
    key: string
    def: EquipmentTypeDef
    base: string
    code: string
    rowKey: string
    guide: Guida[]
    /** Colore del ramo che scende alle collegate di questa riga; assente se non ne ha. */
    discendente?: string
    ocr: OcrRef
    onDelete: (() => void) | null
    append: DettaglioRiga['append']
    /** Identità per le scritture asincrone; per le valvole è quella del recipiente. */
    identita: { path: string; value: string }
    /** Assente per le valvole: il loro certificato entra nel fascicolo del recipiente. */
    fascicolo?: RigaFascicolo | null
  }) => {
    const { key, def, base, code, rowKey, guide, discendente, ocr, onDelete, append, identita } = args
    const onSelected = selettoreCatalogo(def, base, rowKey, identita)
    const onExit = uscita(def, base, rowKey, code)
    const indice = voci.length
    // Rinominabile chi sta direttamente in un array principale (`serbatoi.3`): le valvole hanno
    // un percorso più lungo, i figli stanno in array dipendenti.
    const [arrayDiRiga, , ...oltre] = base.split('.')
    const array = (PARENT_ARRAYS as readonly string[]).includes(arrayDiRiga) && oltre.length === 0
      ? (arrayDiRiga as ArrayPrincipale)
      : null
    voci.push({
      def, base, code, color: KIND_COLOR[def.kind], onSelected, onExit, onDelete, append,
      fascicolo: args.fascicolo ?? null,
      rinomina: onRinominaCodice && array
        ? {
            disponibili: () => codiciDisponibili(getValues(), array, code),
            esegui: (nuovo) => onRinominaCodice(array, code, nuovo),
          }
        : null,
    })
    rows.push(
      <EqRow
        key={key}
        control={control}
        def={def}
        base={base}
        code={code}
        rowKey={rowKey}
        onCampoExit={onExit}
        onSelected={onSelected}
        onOcrLetto={ocrLetto(def, base, identita, onSelected, catalogoPerTipo[def.catalogType] ?? [])}
        guide={guide}
        discendente={discendente}
        adv={adv}
        ocr={ocr}
        indice={indice}
        onSelect={setAperta}
        selezionata={aperta === indice}
      />
    )
  }

  /**
   * Recipiente con valvola di sicurezza obbligatoria e valvole aggiuntive appendibili
   * (S1.1 + S1.2, C1.2 + C1.3): un recipiente può averne più d'una e la relazione le enumera
   * tutte. Le valvole scendono di un livello rispetto al recipiente che le porta.
   */
  const aggiungiRecipienteConValvole = (args: {
    key: string
    def: EquipmentTypeDef
    /** Nome dell'array della scheda, per la chiave delle provenienze dal catalogo. */
    arrayName: string
    base: string
    code: string
    valori: any
    guide: Guida[]
    ocr: OcrRef
    ocrValvola: OcrRef
    onDelete: () => void
    posizioni: (count: number) => string[]
    /** Apparecchiatura che lo contiene: il compressore del disoleatore. */
    principale?: { codice: string; base: string; def: EquipmentTypeDef } | null
  }) => {
    const { key, def, arrayName, base, code, valori, guide, ocr, ocrValvola, onDelete, posizioni } = args
    const aggiuntive = aggiuntiveDi(valori)
    const pos = posizioni(aggiuntive.length + 1)
    const identita = { path: `${base}.codice`, value: code }

    /** Percorso della j-esima valvola: la prima è quella obbligatoria, le altre sono appese. */
    const baseValvola = (j: number) => (j === 0 ? `${base}.valvola_sicurezza` : `${base}.valvole_aggiuntive.${j - 1}`)

    /**
     * Le guide arrivano come le ha volute il chiamante: chi genera la riga sa se sotto di lei
     * il ramo dell'antenato prosegue, e forzarlo qui a `continua` lasciava scendere un
     * montante che nessuna riga successiva riprendeva — il pezzo orfano sotto C1.1.
     *
     * Il ramo che invece parte per forza è il proprio: il recipiente porta sempre almeno la
     * valvola principale.
     */
    aggiungiRiga({
      key, def, base, code, rowKey: rowKeyOf(arrayName, code),
      guide, discendente: KIND_COLOR[def.kind], ocr, onDelete, identita,
      append: { label: 'Valvola di sicurezza', onClick: () => appendiValvola(base, aggiuntive) },
      fascicolo: fascicoloDi({
        code,
        valvole: pos.map((codice, j) => ({ codice, base: baseValvola(j) })),
        principale: args.principale,
      }),
    })

    /**
     * Le valvole scendono di un livello rispetto al recipiente. L'ultima chiude il proprio
     * ramo e quelli degli antenati che si chiudevano già sul recipiente; un ramo antenato che
     * prosegue oltre (il generatore di azoto, sotto il cui NS1 viene ancora NS2) resta aperto
     * fino al recipiente successivo.
     */
    for (let j = 0; j <= aggiuntive.length; j++) {
      const prosegue = j < aggiuntive.length
      const codiceValvola = pos[j]
      aggiungiRiga({
        key: `${key}-v${j}`,
        def: EQUIPMENT_DEFS.valvola,
        base: baseValvola(j),
        code: codiceValvola,
        rowKey: rowKeyOf(VALVOLE_ROW_PREFIX, codiceValvola),
        guide: [
          ...guide.map((g) => ({ ...g, continua: g.continua || prosegue })),
          { color: KIND_COLOR[def.kind], continua: prosegue },
        ],
        ocr: ocrValvola,
        onDelete: j === 0 ? null : () => ask('la valvola', codiceValvola, () => rimuoviValvola(base, aggiuntive, j - 1)),
        append: null,
        identita,
      })
    }
  }

  // ── Ordine dell'impianto: compressori, serbatoi, essiccatori, filtri, altre.
  //    Non è l'ordine dei codici né quello del modello dati: è quello in cui l'aria
  //    attraversa la sala, ed è come il tecnico percorre l'impianto compilando.

  sortedEntries(compressori.fields, compressoriVals).forEach(({ f, i, code }) => {
    const dIdx = (disoleatoriVals ?? disoleatori.fields).findIndex((d: any) => d?.compressore_associato === code)
    const colore = KIND_COLOR.compressore
    aggiungiRiga({
      key: `c-${f.id}`, def: EQUIPMENT_DEFS.compressore, base: `compressori.${i}`, code,
      rowKey: rowKeyOf('compressori', code), guide: [],
      discendente: dIdx >= 0 ? colore : undefined,
      ocr: { equipmentType: 'Compressori', equipmentIndex: i },
      identita: { path: `compressori.${i}.codice`, value: code },
      onDelete: () => ask('il compressore', code, () => { if (dIdx >= 0) disoleatori.remove(dIdx); compressori.remove(i); dopoEliminazione() }),
      append: dIdx === -1
        ? { label: 'Disoleatore', onClick: () => { disoleatori.append(nuovaRiga(EQUIPMENT_DEFS.disoleatore, `${code}.1`, { compressore_associato: code })); setValue(`compressori.${i}.ha_disoleatore`, true) } }
        : null,
      fascicolo: fascicoloDi({ code }),
    })
    if (dIdx >= 0) {
      aggiungiRecipienteConValvole({
        key: `c-${f.id}-d`, def: EQUIPMENT_DEFS.disoleatore, arrayName: 'disoleatori',
        base: `disoleatori.${dIdx}`, code: `${code}.1`,
        valori: (disoleatoriVals ?? disoleatori.fields)[dIdx],
        // Il disoleatore è l'unica collegata del compressore: il ramo del compressore si
        // chiude qui, sul suo baffo, e non deve proseguire sotto verso le valvole.
        guide: [{ color: colore, continua: false }],
        ocr: { equipmentType: 'Disoleatori', equipmentIndex: dIdx },
        ocrValvola: { equipmentType: 'Disoleatori', equipmentIndex: dIdx, componentType: 'valvola_sicurezza' },
        onDelete: () => ask('il disoleatore', `${code}.1`, () => { disoleatori.remove(dIdx); setValue(`compressori.${i}.ha_disoleatore`, false); dopoEliminazione() }),
        posizioni: (n) => codiciValvoleDisoleatore(`${code}.1`, n),
        principale: { codice: code, base: `compressori.${i}`, def: EQUIPMENT_DEFS.compressore },
      })
    }
  })

  sortedEntries(serbatoi.fields, serbatoiVals).forEach(({ f, i, code }) => {
    aggiungiRecipienteConValvole({
      key: `s-${f.id}`, def: EQUIPMENT_DEFS.serbatoio, arrayName: 'serbatoi',
      base: `serbatoi.${i}`, code,
      valori: (serbatoiVals ?? serbatoi.fields)[i],
      guide: [],
      ocr: { equipmentType: 'Serbatoi', equipmentIndex: i },
      ocrValvola: { equipmentType: 'Serbatoi', equipmentIndex: i, componentType: 'valvola_sicurezza' },
      onDelete: () => ask('il serbatoio', code, () => { serbatoi.remove(i); dopoEliminazione() }),
      posizioni: (n) => codiciValvoleSerbatoio(code, n),
    })
  })

  sortedEntries(essiccatori.fields, essiccatoriVals).forEach(({ f, i, code }) => {
    // Un essiccatore può contenere fino a due scambiatori (E1.1, E1.2). Si elencano per codice e
    // non per ordine d'inserimento: eliminato E1.1 e aggiunto di nuovo, torna sopra E1.2.
    const figli = (scambiatoriVals ?? scambiatori.fields)
      .map((s: any, idx: number) => ({ s, idx }))
      .filter(({ s }) => s?.essiccatore_associato === code)
      .sort((a, b) => compareCodes(a.s?.codice, b.s?.codice))
    const codiceNuovo = nextFreeChildCode(code, figli.map(({ s }) => s?.codice), figliMax('scambiatori'))
    aggiungiRiga({
      key: `e-${f.id}`, def: EQUIPMENT_DEFS.essiccatore, base: `essiccatori.${i}`, code,
      rowKey: rowKeyOf('essiccatori', code), guide: [],
      discendente: figli.length > 0 ? KIND_COLOR.essiccatore : undefined,
      ocr: { equipmentType: 'Essiccatori', equipmentIndex: i },
      identita: { path: `essiccatori.${i}.codice`, value: code },
      onDelete: () => ask("l'essiccatore", code, () => { if (figli.length > 0) scambiatori.remove(figli.map(({ idx }) => idx)); essiccatori.remove(i); dopoEliminazione() }),
      append: codiceNuovo
        ? { label: 'Scambiatore', onClick: () => { scambiatori.append(nuovaRiga(EQUIPMENT_DEFS.scambiatore, codiceNuovo, { essiccatore_associato: code })); setValue(`essiccatori.${i}.ha_scambiatore`, true) } }
        : null,
      fascicolo: fascicoloDi({ code }),
    })
    figli.forEach(({ s, idx }, k) => {
      const codiceScamb: string = s?.codice ?? childCode(code, k + 1)
      aggiungiRiga({
        key: `e-${f.id}-s-${scambiatori.fields[idx]?.id ?? k}`, def: EQUIPMENT_DEFS.scambiatore, base: `scambiatori.${idx}`, code: codiceScamb,
        rowKey: rowKeyOf('scambiatori', codiceScamb),
        // Il ramo dell'essiccatore scende fino all'ultimo scambiatore e si chiude lì.
        guide: [{ color: KIND_COLOR.essiccatore, continua: k < figli.length - 1 }],
        ocr: { equipmentType: 'Scambiatori', equipmentIndex: idx },
        identita: { path: `scambiatori.${idx}.codice`, value: codiceScamb },
        onDelete: () => ask('lo scambiatore', codiceScamb, () => { scambiatori.remove(idx); setValue(`essiccatori.${i}.ha_scambiatore`, figli.length > 1); dopoEliminazione() }),
        append: null,
        fascicolo: fascicoloDi({
          code: codiceScamb,
          principale: { codice: code, base: `essiccatori.${i}`, def: EQUIPMENT_DEFS.essiccatore },
        }),
      })
    })
  })

  sortedEntries(filtri.fields, filtriVals).forEach(({ f, i, code }) => {
    const rIdx = (recipientiVals ?? recipienti.fields).findIndex((r: any) => r?.filtro_associato === code)
    aggiungiRiga({
      key: `f-${f.id}`, def: EQUIPMENT_DEFS.filtro, base: `filtri.${i}`, code,
      rowKey: rowKeyOf('filtri', code), guide: [],
      discendente: (rIdx >= 0 && showRecipienteFiltro) ? KIND_COLOR.filtro : undefined,
      ocr: { equipmentType: 'Filtri', equipmentIndex: i },
      identita: { path: `filtri.${i}.codice`, value: code },
      onDelete: () => ask('il filtro', code, () => { if (rIdx >= 0) recipienti.remove(rIdx); filtri.remove(i); dopoEliminazione() }),
      append: (showRecipienteFiltro && rIdx === -1)
        ? { label: 'Recipiente', onClick: () => { recipienti.append(nuovaRiga(EQUIPMENT_DEFS.recipiente, `${code}.1`, { filtro_associato: code })); setValue(`filtri.${i}.ha_recipiente`, true) } }
        : null,
      fascicolo: fascicoloDi({ code }),
    })
    if (rIdx >= 0 && showRecipienteFiltro) {
      aggiungiRiga({
        key: `f-${f.id}-r`, def: EQUIPMENT_DEFS.recipiente, base: `recipienti_filtro.${rIdx}`, code: `${code}.1`,
        rowKey: rowKeyOf('recipienti_filtro', `${code}.1`),
        guide: [{ color: KIND_COLOR.filtro, continua: false }],
        ocr: { equipmentType: 'Recipienti filtro', equipmentIndex: rIdx },
        identita: { path: `recipienti_filtro.${rIdx}.codice`, value: `${code}.1` },
        onDelete: () => ask('il recipiente', `${code}.1`, () => { recipienti.remove(rIdx); setValue(`filtri.${i}.ha_recipiente`, false); dopoEliminazione() }),
        append: null,
        fascicolo: fascicoloDi({
          code: `${code}.1`,
          principale: { codice: code, base: `filtri.${i}`, def: EQUIPMENT_DEFS.filtro },
        }),
      })
    }
  })

  // Generatori di azoto: ognuno seguito dai propri serbatoi interni, ognuno seguito dalle
  // proprie valvole. I serbatoi interni hanno codice proprio (NS1…) e non derivato dal padre:
  // il legame è `generatore_associato`, e il codice nuovo è il primo NS libero della scheda.
  sortedEntries(generatori.fields, generatoriVals).forEach(({ f, i, code }) => {
    const tuttiNs = (serbatoiGenVals ?? serbatoiGen.fields) as any[]
    const figli = tuttiNs
      .map((s: any, idx: number) => ({ s, idx }))
      .filter(({ s }) => s?.generatore_associato === code)
      .sort((a, b) => compareCodes(a.s?.codice, b.s?.codice))
    const colore = KIND_COLOR.generatore
    // Pieno il generatore (8) o la scheda (24): l'azione resta in vista ma spenta, col motivo.
    const puoAggiungere = puoAggiungereSerbatoioGeneratore({ serbatoi_generatore: tuttiNs }, code)
    const motivoPieno = figli.length >= MAX_SERBATOI_PER_GENERATORE
      ? `max ${MAX_SERBATOI_PER_GENERATORE} per generatore`
      : `max ${EQUIPMENT_LIMITS.serbatoi_generatore.max} in tutto`
    aggiungiRiga({
      key: `n-${f.id}`, def: EQUIPMENT_DEFS.generatore, base: `generatori_azoto.${i}`, code,
      rowKey: rowKeyOf('generatori_azoto', code), guide: [],
      discendente: figli.length > 0 ? colore : undefined,
      ocr: { equipmentType: 'Generatori azoto', equipmentIndex: i },
      identita: { path: `generatori_azoto.${i}.codice`, value: code },
      // I serbatoi interni si tolgono qui, come gli scambiatori dell'essiccatore; la potatura di
      // `dopoEliminazione` (`pruneSchedaRefs`, regola `LINKED_ARRAYS`) è la rete di sicurezza.
      onDelete: () => ask('il generatore', code, () => {
        if (figli.length > 0) serbatoiGen.remove(figli.map(({ idx }) => idx))
        generatori.remove(i)
        dopoEliminazione()
      }),
      append: {
        label: 'Serbatoio interno',
        disattivata: puoAggiungere ? undefined : motivoPieno,
        onClick: () => {
          if (!puoAggiungere) return
          const codiceNs = nextFreeCode(
            EQUIPMENT_LIMITS.serbatoi_generatore.prefix,
            codesOf(serbatoiGen.fields, serbatoiGenVals),
            EQUIPMENT_LIMITS.serbatoi_generatore.max,
          )
          // `nuovaRiga` porta già la valvola principale, vuota (campi a `null`), e l'elenco
          // delle aggiuntive: è la definizione con `mandatoryValvola`.
          if (codiceNs) serbatoiGen.append(nuovaRiga(EQUIPMENT_DEFS.serbatoio_generatore, codiceNs, { generatore_associato: code }))
        },
      },
      fascicolo: fascicoloDi({ code }),
    })
    figli.forEach(({ s, idx }, k) => {
      const codiceNs: string = s?.codice ?? ''
      aggiungiRecipienteConValvole({
        key: `n-${f.id}-ns-${serbatoiGen.fields[idx]?.id ?? k}`, def: EQUIPMENT_DEFS.serbatoio_generatore,
        arrayName: 'serbatoi_generatore', base: `serbatoi_generatore.${idx}`, code: codiceNs,
        valori: s,
        // Il ramo del generatore scende fino all'ultimo serbatoio interno, valvole comprese.
        guide: [{ color: colore, continua: k < figli.length - 1 }],
        ocr: { equipmentType: 'Serbatoi generatore azoto', equipmentIndex: idx },
        ocrValvola: { equipmentType: 'Serbatoi generatore azoto', equipmentIndex: idx, componentType: 'valvola_sicurezza' },
        onDelete: () => ask('il serbatoio interno', codiceNs, () => { serbatoiGen.remove(idx); dopoEliminazione() }),
        posizioni: (n) => codiciValvoleSerbatoio(codiceNs, n),
        // Contesto del fascicolo: il generatore che lo contiene. Il fascicolo resta però
        // quello del serbatoio interno (`fascicoloDiRiferimento` non ripiega su N).
        principale: { codice: code, base: `generatori_azoto.${i}`, def: EQUIPMENT_DEFS.generatore },
      })
    })
  })

  sortedEntries(separatori.fields, separatoriVals).forEach(({ f, i, code }) => {
    aggiungiRiga({
      key: `sep-${f.id}`, def: EQUIPMENT_DEFS.separatore, base: `separatori.${i}`, code,
      rowKey: rowKeyOf('separatori', code), guide: [],
      ocr: { equipmentType: 'Separatori', equipmentIndex: i },
      identita: { path: `separatori.${i}.codice`, value: code },
      onDelete: () => ask('il separatore', code, () => { separatori.remove(i); dopoEliminazione() }),
      append: null,
      fascicolo: fascicoloDi({ code }),
    })
  })

  const total = serbatoi.fields.length + compressori.fields.length + essiccatori.fields.length + filtri.fields.length + separatori.fields.length + generatori.fields.length

  /*
   * I chip dei fascicoli in barra titolo aprono queste finestre.
   *
   * La barra conosce i codici, non le posizioni nell'elenco: quelle si sanno solo qui, dove
   * `voci` si costruisce riga per riga. Ci si riregistra a ogni render — l'effetto è senza
   * array di dipendenze di proposito — perché `voci` si ricostruisce mentre si compila, e una
   * funzione registrata una volta sola punterebbe a un elenco vecchio.
   */
  const apertura = useAperturaApparecchiatura()
  useEffect(() => {
    apertura?.registra((codice) => {
      const indice = voci.findIndex((v) => v.code === codice)
      if (indice >= 0) setAperta(indice)
    })
    return () => apertura?.registra(null)
  })

  /** Voce aperta, con le azioni richiuse su «chiudi prima, poi agisci». */
  const dettaglio = aperta !== null && aperta < voci.length ? voci[aperta] : null
  const dettaglioConChiusura: DettaglioRiga | null = dettaglio && {
    ...dettaglio,
    onDelete: dettaglio.onDelete ? () => { chiudiDettaglio(); dettaglio.onDelete!() } : null,
    append: dettaglio.append
      ? { ...dettaglio.append, onClick: () => { chiudiDettaglio(); dettaglio.append!.onClick() } }
      : null,
  }

  return (
    <>
      <Card variant="outlined" sx={{ overflow: 'hidden', borderRadius: `${radii.card}px`, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', py: 0.75, px: 1.5, borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'action.hover' }}>
          <Typography component="span" sx={{ fontSize: '0.72rem', color: 'text.secondary' }}>
            {righeComplete.complete} di {righeComplete.totali} complete
          </Typography>
          <CompletenessBar
            completezza={completezza}
            larghezza={150}
            etichetta={`${total} principali`}
          />
          {/* Le pillole dei fascicoli stavano qui. Sono salite in barra titolo
              (TechnicalSheetHeader), che resta agganciata allo scroll: qui sotto sparivano
              appena si scendeva nella tabella, cioè proprio mentre si lavorava. */}
          <Box sx={{ display: 'flex', gap: 1, ml: 'auto' }}>
            {azioni}
            <AzioneIcona
              icona={<AddIcon fontSize="small" />}
              testo="Nuova apparecchiatura"
              onClick={(e) => setMenuAnchor(e.currentTarget)}
            />
          </Box>
          <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
            {NEW_EQUIPMENT_KINDS.map((k) => (
              <MenuItem key={k} onClick={() => addNew(k)} disabled={newKindState[k].count >= newKindState[k].max}>
                <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: KIND_COLOR[k], mr: 1.5 }} />
                {EQUIPMENT_DEFS[k].label}
                {newKindState[k].count >= newKindState[k].max && (
                  <Typography component="span" sx={{ fontSize: '0.7rem', color: 'text.secondary', ml: 1 }}>
                    (max {newKindState[k].max})
                  </Typography>
                )}
              </MenuItem>
            ))}
          </Menu>
        </Box>

        {/* Il contenitore che scorre in orizzontale è uno scrollport anche in verticale:
            la testata agganciata si riferisce a lui, non alla pagina, e con un `top` pari
            all'altezza della barra scendeva di quei pixel *dentro* la tabella, coprendo la
            prima riga. Si aggancia quindi a `top: 0` del contenitore, e il contenitore
            prende un'altezza massima: così scorre lui e la testata resta davvero in vista
            invece di uscire di scena col resto della pagina. */}
        <Box sx={{ overflow: 'auto', maxHeight: `calc(100vh - ${ALTEZZA_BARRA} - 190px)`, minHeight: 220 }}>
          <Box
            component="table"
            sx={{
              // Larghezze dichiarate e non calcolate sul contenuto: è quello che tiene
              // allineate le colonne fra righe di tipi diversi.
              borderCollapse: 'collapse', tableLayout: 'fixed', width: '100%',
              minWidth: LARGHEZZA_TABELLA,
              '& th': {
                position: 'sticky', top: 0, zIndex: 2, verticalAlign: 'bottom',
                whiteSpace: 'nowrap', lineHeight: 1.2,
                fontSize: '0.66rem', fontWeight: 700, letterSpacing: '0.02em', textTransform: 'uppercase',
                color: 'text.primary', bgcolor: 'background.paper',
                p: `5px ${PAD_CELLA}px`,
                borderBottom: '2px solid', borderColor: 'divider',
              },
              // L'unità sotto il nome, in grigio: una riga sola per colonna invece di tre,
              // che allargavano il passo delle colonne strette.
              '& th u': { display: 'block', textDecoration: 'none', fontWeight: 400, letterSpacing: 0, textTransform: 'none', color: 'text.disabled' },
              // Bordi verticali fra le colonne: la lettura per colonna resta netta anche
              // dove i valori sono corti e distanti fra loro.
              '& td, & th': { borderRight: '1px solid', borderRightColor: (t: any) => alpha(t.palette.divider, 0.7) },
              '& td:last-of-type, & th:last-of-type': { borderRight: 0 },
            }}
          >
            <colgroup>
              {COLONNE.map((c, n) => <col key={n} style={{ width: c.w }} />)}
            </colgroup>
            <thead>
              <tr>
                {COLONNE.map((c, n) => (
                  <Box
                    component="th"
                    key={n}
                    aria-label={c.aria}
                    sx={{
                      ...(c.sticky !== undefined ? { ...congelata(c.sticky), zIndex: 3 } : {}),
                      textAlign: c.align ?? 'left',
                      // Il titolo arretra della larghezza del pulsante di riga: su una
                      // colonna a destra cade sopra l'ultima cifra, su una centrata sposta
                      // il proprio centro sopra il centro del valore.
                      ...(c.conAzione ? { pr: `${PAD_TITOLO_AZIONE}px !important` } : {}),
                    }}
                  >
                    {c.titolo}
                    {c.unita && <u>{c.unita}</u>}
                  </Box>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows}
              {total === 0 && (
                <Box component="tr">
                  <Box component="td" colSpan={COL_COUNT} sx={{ p: 2, color: 'text.secondary', fontSize: '0.85rem' }}>
                    Nessuna apparecchiatura. Usa «Nuova apparecchiatura» per iniziare.
                  </Box>
                </Box>
              )}
            </tbody>
          </Box>
        </Box>
      </Card>

      {/* Uscire dalla finestra è come uscire da un campo: si verifica lo scostamento prima di
          cambiare apparecchiatura o di chiudere. Il fuoco che lascia il campo lo farebbe già,
          ma non quando si chiude con ESC o cliccando sullo sfondo. Chiedere due volte non
          costa nulla: la verifica non riapre una domanda già in corso. */}
      <EquipmentDetailDialog
        control={control}
        dettaglio={dettaglioConChiusura}
        adv={adv}
        posizione={{ indice: (aperta ?? 0) + 1, totale: voci.length }}
        onNaviga={(delta) => {
          dettaglio?.onExit()
          setAperta((n) => (n === null || voci.length === 0 ? n : (n + delta + voci.length) % voci.length))
        }}
        onClose={() => { dettaglio?.onExit(); chiudiDettaglio() }}
      />

      {/* Il popup si monta solo quando c'è una targhetta in attesa: così ogni lettura riparte
          da uno stato pulito, senza la scelta fatta sulla targhetta precedente ancora accesa. */}
      {daScegliere && (
        <EquipmentMatchDialog
          open
          datiOcr={daScegliere.datiOcr}
          candidati={daScegliere.candidati}
          motivo={daScegliere.motivo}
          onScegli={(c) => {
            if (ancoraLaStessaRiga(daScegliere.identita)) {
              applicaCandidato(daScegliere.def, daScegliere.base, daScegliere.datiOcr, c, daScegliere.applica)
            }
            setDaScegliere(null)
          }}
          // «Nessuno di questi»: la targhetta non è a catalogo, e i suoi dati vanno in scheda
          // così come sono letti. È la stessa strada del caso senza corrispondenza.
          onScarta={() => {
            if (ancoraLaStessaRiga(daScegliere.identita)) {
              applyOcr(daScegliere.def, daScegliere.base, daScegliere.datiOcr, setValue)
            }
            setDaScegliere(null)
          }}
        />
      )}

      <UpdateCatalogDialog
        open={!!divergenza.pending}
        update={divergenza.pending}
        onConfirm={divergenza.conferma}
        onCancel={divergenza.annulla}
        loading={divergenza.loading}
        error={divergenza.error}
        puoScrivereACatalogo={!isTecnicoDM329}
      />

      <Dialog open={!!pending} onClose={() => setPending(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Elimina apparecchiatura</DialogTitle>
        <DialogContent>
          <DialogContentText>{pending?.testo}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)}>Annulla</Button>
          <Button color="error" variant="contained" autoFocus
            onClick={() => { pending?.conferma(); setPending(null) }}>
            Elimina
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
