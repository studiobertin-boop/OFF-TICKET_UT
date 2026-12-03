/**
 * Engine — tabella "caratteristiche apparecchiature".
 *
 * Capacità e portata sono due colonne, non una: sono grandezze diverse — litri e litri al
 * minuto — e una colonna sola le incolonnava cambiando unità di misura riga per riga.
 * - compressore: portata = aria producibile (FAD)
 * - essiccatore: portata = aria trattata
 * - valvola: portata = aria scaricata; pressione = pressione di taratura
 * - recipienti (disoleatore/serbatoio/scambiatore/recipiente filtro/serbatoio interno del
 *   generatore di azoto): capacità = volume; pressione = PS
 * - generatore di azoto: portata = aria di alimentazione (non l'azoto prodotto), etichettata
 *   nella cella
 * La temperatura viene dal campo `ts` della scheda dati, precompilato dal catalogo e
 * modificabile dal tecnico; vedi formatTemperatura per la resa.
 */
import type { SchedaDatiCompleta, ValvolaSicurezza } from '@/types/technicalSheet'
import { descrizioneEssiccatore, descrizioneFiltro, generatoriInOrdine, serbatoiDelGeneratore } from '@/types/technicalSheet'
import type { CaratteristicheRow, EngineOptions } from '../types'
import {
  codiciValvoleDisoleatore,
  codiciValvoleSerbatoio,
  descrizioneSerbatoio,
  descrizioneSerbatoioGeneratore,
  etichettaModello,
  formatNumberIT,
  formatTemperatura,
} from '../helpers'
import { compareCodes } from '@/utils/equipmentCodes'

// Minimi convenzionali di temperatura per tipo apparecchio
const TEMP_MIN_RECIPIENTE = -10
const TEMP_MIN_VALVOLA = -10
const TEMP_MIN_SCAMBIATORE = -20

/** Sotto la portata del generatore di azoto, nella stessa cella: dice di che portata si tratta. */
const ETICHETTA_PORTATA_GENERATORE = '(aria di alimentazione)'

export function buildCaratteristiche(
  scheda: SchedaDatiCompleta,
  options: EngineOptions = {}
): CaratteristicheRow[] {
  const resolve = options.resolveCostruttore ?? ((m?: string) => m ?? '')
  const rows: CaratteristicheRow[] = []

  const base = (
    pos: string,
    descrizione: string,
    marca: string | undefined,
    modello: string | undefined,
    anno: number | undefined,
    nFabbrica: string | undefined
  ) => ({
    pos,
    descrizione,
    costruttore: resolve(marca),
    modello: etichettaModello(modello),
    // `!= null` e non `!== undefined`: dal DB l'anno ignoto arriva come `null`, e
    // `String(null)` stampava «null» nella cella al posto del vuoto.
    anno: anno != null ? String(anno) : '',
    nFabbrica: nFabbrica ?? '',
  })

  const valvolaRow = (pos: string, v: ValvolaSicurezza): CaratteristicheRow => ({
    ...base(pos, 'Valvola di sicurezza', v.marca, v.modello, v.anno, v.n_fabbrica),
    capacita: '',
    portata: formatNumberIT(v.volume_aria_scaricato),
    pressione: formatNumberIT(v.pressione_taratura),
    temperatura: formatTemperatura(TEMP_MIN_VALVOLA, v.ts, v.ts_temperatura),
    // Una valvola di sicurezza è un accessorio di sicurezza: categoria IV per definizione.
    // La scheda dati la mostra come costante e non la salva, quindi il dato manca quasi
    // sempre. Stesso ripiego già in uso in esiti.ts.
    categoria: v.categoria_ped ?? 'IV',
  })

  // Compressori (+ disoleatori + valvole)
  for (const c of scheda.compressori ?? []) {
    rows.push({
      ...base(c.codice, 'Compressore', c.marca, c.modello, c.anno, c.n_fabbrica),
      capacita: '',
      portata: formatNumberIT(c.volume_aria_prodotto),
      pressione: formatNumberIT(c.pressione_max),
      temperatura: '',
      categoria: '',
    })
    const diso = (scheda.disoleatori ?? []).find(d => d.compressore_associato === c.codice)
    if (diso) {
      rows.push({
        ...base(
          diso.codice,
          'Serbatoio disoleatore',
          diso.marca,
          diso.modello,
          diso.anno,
          diso.n_fabbrica
        ),
        capacita: formatNumberIT(diso.volume),
        portata: '',
        pressione: formatNumberIT(diso.ps_pressione_max),
        temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, diso.ts, diso.ts_temperatura),
        categoria: diso.categoria_ped ?? '',
      })
      const valvole = [diso.valvola_sicurezza, ...(diso.valvole_aggiuntive ?? [])]
      codiciValvoleDisoleatore(diso.codice, valvole.length).forEach((pos, i) => {
        rows.push(valvolaRow(pos, valvole[i]))
      })
    }
  }

  // Serbatoi (+ valvole)
  for (const s of scheda.serbatoi ?? []) {
    rows.push({
      ...base(s.codice, descrizioneSerbatoio(s), s.marca, s.modello, s.anno, s.n_fabbrica),
      capacita: formatNumberIT(s.volume),
      portata: '',
      pressione: formatNumberIT(s.ps_pressione_max),
      temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, s.ts, s.ts_temperatura),
      categoria: s.categoria_ped ?? '',
    })
    const valvole = [s.valvola_sicurezza, ...(s.valvole_aggiuntive ?? [])]
    codiciValvoleSerbatoio(s.codice, valvole.length).forEach((pos, i) => {
      rows.push(valvolaRow(pos, valvole[i]))
    })
  }

  // Essiccatori (+ scambiatori)
  for (const e of scheda.essiccatori ?? []) {
    rows.push({
      ...base(e.codice, descrizioneEssiccatore(e), e.marca, e.modello, e.anno, e.n_fabbrica),
      capacita: '',
      portata: formatNumberIT(e.volume_aria_trattata),
      pressione: formatNumberIT(e.ps_pressione_max),
      temperatura: '',
      categoria: '',
    })
    // Fino a due scambiatori per essiccatore (E1.1, E1.2), in ordine di codice.
    const scambiatori = (scheda.scambiatori ?? [])
      .filter(sc => sc.essiccatore_associato === e.codice)
      .sort((a, b) => compareCodes(a.codice, b.codice))
    for (const scamb of scambiatori) {
      rows.push({
        ...base(
          scamb.codice,
          'Scambiatore di calore',
          scamb.marca,
          scamb.modello,
          scamb.anno,
          scamb.n_fabbrica
        ),
        capacita: formatNumberIT(scamb.volume),
        portata: '',
        pressione: formatNumberIT(scamb.ps_pressione_max),
        temperatura: formatTemperatura(TEMP_MIN_SCAMBIATORE, scamb.ts, scamb.ts_temperatura),
        categoria: scamb.categoria_ped ?? '',
      })
    }
  }

  // Filtri (+ recipienti)
  for (const f of scheda.filtri ?? []) {
    rows.push({
      ...base(f.codice, descrizioneFiltro(f), f.marca, f.modello, f.anno, f.n_fabbrica),
      capacita: '',
      portata: '',
      pressione: formatNumberIT(f.ps_pressione_max),
      temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, f.ts, f.ts_temperatura),
      categoria: '',
    })
    const rec = (scheda.recipienti_filtro ?? []).find(r => r.filtro_associato === f.codice)
    if (rec) {
      rows.push({
        ...base(rec.codice, 'Recipiente filtro', rec.marca, rec.modello, rec.anno, rec.n_fabbrica),
        capacita: formatNumberIT(rec.volume),
        portata: '',
        pressione: formatNumberIT(rec.ps_pressione_max),
        temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, rec.ts, rec.ts_temperatura),
        categoria: '',
      })
    }
  }

  // Separatori
  for (const sep of scheda.separatori ?? []) {
    rows.push({
      ...base(sep.codice, 'Separatore', sep.marca, sep.modello, sep.anno, sep.n_fabbrica),
      capacita: '',
      portata: '',
      pressione: '',
      temperatura: '',
      categoria: '',
    })
  }

  // Generatori di azoto (+ serbatoi interni + valvole), in coda come in scheda
  for (const gen of generatoriInOrdine(scheda)) {
    const portata = formatNumberIT(gen.portata)
    rows.push({
      ...base(gen.codice, 'Generatore di azoto', gen.marca, gen.modello, gen.anno, gen.n_fabbrica),
      capacita: '',
      // La portata di scheda è l'aria che il generatore assorbe, non l'azoto che produce:
      // senza l'etichetta la si leggerebbe come azoto prodotto, che è un dato diverso.
      portata: portata ? `${portata}\n${ETICHETTA_PORTATA_GENERATORE}` : '',
      pressione: formatNumberIT(gen.ps_pressione_max),
      temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, gen.ts, gen.ts_temperatura),
      categoria: '',
    })
    // Serbatoi interni: come i disoleatori, recipiente seguito dalle sue valvole.
    for (const s of serbatoiDelGeneratore(scheda, gen.codice)) {
      rows.push({
        ...base(
          s.codice,
          descrizioneSerbatoioGeneratore(s),
          s.marca,
          s.modello,
          s.anno,
          s.n_fabbrica
        ),
        capacita: formatNumberIT(s.volume),
        portata: '',
        pressione: formatNumberIT(s.ps_pressione_max),
        temperatura: formatTemperatura(TEMP_MIN_RECIPIENTE, s.ts, s.ts_temperatura),
        categoria: s.categoria_ped ?? '',
      })
      const valvole = [s.valvola_sicurezza, ...(s.valvole_aggiuntive ?? [])]
      codiciValvoleSerbatoio(s.codice, valvole.length).forEach((pos, i) => {
        rows.push(valvolaRow(pos, valvole[i]))
      })
    }
  }

  return rows
}
