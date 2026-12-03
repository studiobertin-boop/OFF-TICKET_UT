import { describe, it, expect } from 'vitest'
import {
  makeAdditionalInfo,
  makeCompressore,
  makeDisoleatore,
  makeEssiccatore,
  makeFiltro,
  makeGeneratore,
  makeRecipienteFiltro,
  makeScambiatore,
  makeScheda,
  makeSeparatore,
  makeSerbatoio,
  makeSerbatoioGeneratore,
  makeValvola,
} from '@/services/relazione/__tests__/fixtures'
import type { AdditionalInfo } from '@/services/relazione/types'
import type { LayoutSalvato } from '@/services/schemaImpianto/persistenza'
import { buildSchemaModel } from '@/services/schemaImpianto/buildSchemaModel'
import {
  collegamentiRisolti,
  improntaPreferenze,
  preferenzeRisolteDaScheda,
} from '@/services/schemaImpianto/preferenze'
import { elencaValvole } from '@/utils/valvoleImpianto'
import {
  codiciDisponibili,
  mappaPerRinomina,
  rinominaAdditionalInfo,
  rinominaCodice,
  rinominaScheda,
} from '../rinominaCodici'
import type { SchedaDatiCompleta } from '@/types/technicalSheet'

/** Una scheda con ogni tipo di riferimento: figli, valvole aggiuntive, protezioni, generatore. */
const schedaCompleta = (): SchedaDatiCompleta =>
  makeScheda({
    serbatoi: [
      makeSerbatoio({ codice: 'S1', valvole_aggiuntive: [makeValvola()] }),
      makeSerbatoio({ codice: 'S2', orientamento: 'ORIZZONTALE' }),
    ],
    compressori: [
      makeCompressore({ codice: 'C1', ha_disoleatore: true }),
      makeCompressore({ codice: 'C2', ha_disoleatore: true }),
    ],
    disoleatori: [
      makeDisoleatore({ codice: 'C1.1', compressore_associato: 'C1', valvole_aggiuntive: [makeValvola()] }),
      makeDisoleatore({ codice: 'C2.1', compressore_associato: 'C2' }),
    ],
    essiccatori: [makeEssiccatore({ codice: 'E1' }), makeEssiccatore({ codice: 'E2' })],
    scambiatori: [
      makeScambiatore({ codice: 'E1.1', essiccatore_associato: 'E1', valvole_protezione: ['S1.2', 'C1.2'] }),
      makeScambiatore({ codice: 'E1.2', essiccatore_associato: 'E1' }),
    ],
    filtri: [makeFiltro({ codice: 'F1', ha_recipiente: true }), makeFiltro({ codice: 'F2' })],
    recipienti_filtro: [
      makeRecipienteFiltro({ codice: 'F1.1', filtro_associato: 'F1', valvole_protezione: ['S2.1'] }),
    ],
    separatori: [makeSeparatore({ codice: 'SEP1' })],
    generatori_azoto: [makeGeneratore({ codice: 'N1' }), makeGeneratore({ codice: 'N2' })],
    serbatoi_generatore: [
      makeSerbatoioGeneratore({ codice: 'NS1', generatore_associato: 'N1' }),
      makeSerbatoioGeneratore({ codice: 'NS2', generatore_associato: 'N2' }),
    ],
  })

/** Disegno salvato coerente con la scheda: i nodi e le tubazioni del generatore, posizioni finte. */
const layoutDi = (scheda: SchedaDatiCompleta, collegamenti: Record<string, string[]>): LayoutSalvato => {
  const model = buildSchemaModel({ scheda, collegamentiCompressoriSerbatoi: collegamenti })
  return {
    versione: 1,
    nodi: model.nodi.map((n, i) => ({ ...n, x: i * 100, y: 0 })),
    archi: model.archi,
    preferenzeApplicate: improntaPreferenze(preferenzeRisolteDaScheda(scheda, undefined)),
  } as LayoutSalvato
}

const infoCompleta = (scheda: SchedaDatiCompleta): AdditionalInfo => {
  const collegamenti = { C1: ['S1'], C2: ['S1', 'S2'] }
  return makeAdditionalInfo({
    compressoriGiri: { C1: 'fissi', C2: 'variabili' },
    spessimetrica: ['S1', 'C1.1'],
    collegamentiCompressoriSerbatoi: collegamenti,
    schemaPreferenze: {
      ordineCompressori: ['C2', 'C1'],
      condense: { E1: false, F2: true },
      bypass: [{ id: 'bp1', stadi: ['E1', 'F1'] }],
    },
    schemaLayout: layoutDi(scheda, collegamenti),
  })
}

/** Ogni stringa contenuta, a qualsiasi profondità: per cercare un codice rimasto indietro. */
const stringhe = (v: unknown): string[] => {
  if (typeof v === 'string') return [v]
  if (Array.isArray(v)) return v.flatMap(stringhe)
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...stringhe(x)])
  return []
}

describe('rinominaCodice', () => {
  const mappa = { S1: 'S2', S2: 'S1', C1: 'C3' }

  it('porta con sé i derivati: figli e valvole', () => {
    expect(rinominaCodice('S1', mappa)).toBe('S2')
    expect(rinominaCodice('S1.2', mappa)).toBe('S2.2')
    expect(rinominaCodice('C1.1', mappa)).toBe('C3.1')
    expect(rinominaCodice('C1.3', mappa)).toBe('C3.3')
  })

  it('lascia stare ciò che non è un codice della mappa', () => {
    for (const altro of ['SEP1', 'S10', 'S3', 'UTENZE', 'bp1', 'M-S1', 'Serbatoio S1', '']) {
      expect(rinominaCodice(altro, mappa)).toBe(altro)
    }
  })
})

describe('mappaPerRinomina', () => {
  const scheda = schedaCompleta()

  it('verso un codice libero è una rinomina, verso uno occupato uno scambio', () => {
    expect(mappaPerRinomina(scheda, 'serbatoi', 'S1', 'S5')).toEqual({ S1: 'S5' })
    expect(mappaPerRinomina(scheda, 'serbatoi', 'S1', 'S2')).toEqual({ S1: 'S2', S2: 'S1' })
  })

  it('rifiuta prefisso sbagliato, numero oltre il massimo e apparecchiatura assente', () => {
    expect(() => mappaPerRinomina(scheda, 'serbatoi', 'S1', 'C1')).toThrow()
    expect(() => mappaPerRinomina(scheda, 'compressori', 'C1', 'C6')).toThrow()
    expect(() => mappaPerRinomina(scheda, 'serbatoi', 'S1', 'S1.1')).toThrow()
    expect(() => mappaPerRinomina(scheda, 'serbatoi', 'S9', 'S1')).toThrow()
  })

  it('codiciDisponibili elenca il tipo intero, segnando gli occupati', () => {
    const disp = codiciDisponibili(scheda, 'compressori', 'C1')
    expect(disp.map((d) => d.codice)).toEqual(['C2', 'C3', 'C4', 'C5'])
    expect(disp.find((d) => d.codice === 'C2')?.occupato).toBe(true)
    expect(disp.find((d) => d.codice === 'C3')?.occupato).toBe(false)
  })
})

describe('rinominaScheda', () => {
  it('scambiando i compressori, disoleatori e valvole seguono il proprio padre', () => {
    const prima = schedaCompleta()
    const dopo = rinominaScheda(prima, mappaPerRinomina(prima, 'compressori', 'C1', 'C2'))

    // Il compressore che era C1 (stesso numero di fabbrica) ora è C2, col suo disoleatore.
    const exC1 = dopo.compressori.find((c) => c.n_fabbrica === prima.compressori[0].n_fabbrica && c.codice === 'C2')
    expect(exC1).toBeDefined()
    const disoC2 = dopo.disoleatori.find((d) => d.compressore_associato === 'C2')!
    expect(disoC2.codice).toBe('C2.1')
    expect(disoC2.valvole_aggiuntive).toHaveLength(1) // era il disoleatore di C1, con due valvole
    // La protezione che citava una valvola del vecchio disoleatore di C1 ora la cita come C2.2.
    expect(dopo.scambiatori[0].valvole_protezione).toEqual(['S1.2', 'C2.2'])
    // Le posizioni citate esistono davvero nella scheda nuova.
    const posizioni = new Set(elencaValvole(dopo).map((v) => v.pos))
    expect(dopo.scambiatori[0].valvole_protezione!.every((p) => posizioni.has(p))).toBe(true)
  })

  it("riordina per codice l'array toccato, e lascia gli altri come sono", () => {
    const prima = schedaCompleta()
    const exS1 = prima.serbatoi[0]
    const dopo = rinominaScheda(prima, mappaPerRinomina(prima, 'serbatoi', 'S1', 'S2'))
    expect(dopo.serbatoi.map((s) => s.codice)).toEqual(['S1', 'S2'])
    expect(dopo.serbatoi[1]).toEqual({ ...exS1, codice: 'S2' })
    expect(dopo.compressori).toEqual(prima.compressori)
  })

  it('scambiatori e serbatoi interni seguono essiccatore e generatore', () => {
    const prima = schedaCompleta()
    const e = rinominaScheda(prima, mappaPerRinomina(prima, 'essiccatori', 'E1', 'E3'))
    expect(e.scambiatori.map((s) => [s.codice, s.essiccatore_associato])).toEqual([['E3.1', 'E3'], ['E3.2', 'E3']])

    const n = rinominaScheda(prima, mappaPerRinomina(prima, 'generatori_azoto', 'N1', 'N2'))
    expect(n.serbatoi_generatore!.map((s) => [s.codice, s.generatore_associato])).toEqual([['NS1', 'N2'], ['NS2', 'N1']])

    const ns = rinominaScheda(prima, mappaPerRinomina(prima, 'serbatoi_generatore', 'NS1', 'NS5'))
    expect(ns.serbatoi_generatore!.map((s) => s.codice)).toEqual(['NS2', 'NS5'])
  })

  it('uno scambio applicato due volte ridà la scheda di partenza', () => {
    const prima = schedaCompleta()
    for (const [array, da, a] of [
      ['serbatoi', 'S1', 'S2'], ['compressori', 'C1', 'C2'], ['essiccatori', 'E1', 'E2'],
      ['filtri', 'F1', 'F2'], ['generatori_azoto', 'N1', 'N2'], ['serbatoi_generatore', 'NS1', 'NS2'],
    ] as const) {
      const mappa = mappaPerRinomina(prima, array, da, a)
      expect(rinominaScheda(rinominaScheda(prima, mappa), mappa)).toEqual(prima)
    }
  })
})

describe('rinominaAdditionalInfo', () => {
  it('verso un codice libero non lascia indietro nessun riferimento al vecchio', () => {
    for (const [array, da, a] of [
      ['serbatoi', 'S1', 'S9'], ['compressori', 'C1', 'C4'], ['essiccatori', 'E1', 'E4'],
      ['filtri', 'F1', 'F7'], ['generatori_azoto', 'N1', 'N3'], ['serbatoi_generatore', 'NS1', 'NS9'],
    ] as const) {
      const prima = schedaCompleta()
      const info = infoCompleta(prima)
      const mappa = mappaPerRinomina(prima, array, da, a)
      const dopo = rinominaScheda(prima, mappa)
      const infoDopo = rinominaAdditionalInfo(info, mappa, prima, dopo)
      const vecchio = (s: string) => s === da || s.startsWith(`${da}.`)
      expect(stringhe(dopo).filter(vecchio), `${da} nella scheda`).toEqual([])
      expect(stringhe(infoDopo).filter(vecchio), `${da} in additional_info`).toEqual([])
    }
  })

  it('rinomina chiavi e valori dei collegamenti, dei giri e delle preferenze', () => {
    const prima = schedaCompleta()
    const info = infoCompleta(prima)
    const mappa = mappaPerRinomina(prima, 'compressori', 'C1', 'C2')
    const out = rinominaAdditionalInfo(info, mappa, prima, rinominaScheda(prima, mappa))!
    expect(out.compressoriGiri).toEqual({ C2: 'fissi', C1: 'variabili' })
    expect(out.collegamentiCompressoriSerbatoi).toEqual({ C2: ['S1'], C1: ['S1', 'S2'] })
    expect(out.schemaPreferenze?.ordineCompressori).toEqual(['C1', 'C2'])
    expect(out.spessimetrica).toEqual(['S1', 'C2.1'])
  })

  it('il disegno resta lo stesso: ogni nodo tiene la sua posizione e cambia nome', () => {
    const prima = schedaCompleta()
    const info = infoCompleta(prima)
    const mappa = mappaPerRinomina(prima, 'serbatoi', 'S1', 'S2')
    const out = rinominaAdditionalInfo(info, mappa, prima, rinominaScheda(prima, mappa))!
    const pos = (l: LayoutSalvato, id: string) => l.nodi.find((n) => n.id === id)!
    expect(pos(out.schemaLayout!, 'S2').x).toBe(pos(info.schemaLayout!, 'S1').x)
    expect(pos(out.schemaLayout!, 'S1').x).toBe(pos(info.schemaLayout!, 'S2').x)
    // Tubazioni con gli stessi capi, rinominati.
    const capi = (l: LayoutSalvato) => l.archi.map((a) => `${a.da.nodo}>${a.a.nodo}`)
    expect(capi(out.schemaLayout!)).toEqual(
      capi(info.schemaLayout!).map((c) => c.replace(/S([12])\b/g, (_, n) => `S${n === '1' ? 2 : 1}`))
    )
  })

  it('senza collegamenti salvati, il riordino non sposta i compressori su un altro serbatoio', () => {
    const prima = schedaCompleta()
    const info: AdditionalInfo = { schemaLayout: layoutDi(prima, collegamentiRisolti(prima, undefined)) }
    const mappa = mappaPerRinomina(prima, 'serbatoi', 'S1', 'S2')
    const dopo = rinominaScheda(prima, mappa)
    const out = rinominaAdditionalInfo(info, mappa, prima, dopo)!
    // Prima erano tutti sul primo serbatoio, S1; quel serbatoio adesso si chiama S2.
    expect(collegamentiRisolti(dopo, out.collegamentiCompressoriSerbatoi)).toEqual({ C1: ['S2'], C2: ['S2'] })
  })

  it("un disegno allineato alle sue preferenze resta allineato, quindi niente avviso «Rigenera»", () => {
    const prima = schedaCompleta()
    const info: AdditionalInfo = { schemaLayout: layoutDi(prima, collegamentiRisolti(prima, undefined)) }
    for (const [array, da, a] of [['serbatoi', 'S1', 'S2'], ['filtri', 'F1', 'F2'], ['essiccatori', 'E1', 'E2']] as const) {
      const mappa = mappaPerRinomina(prima, array, da, a)
      const dopo = rinominaScheda(prima, mappa)
      const out = rinominaAdditionalInfo(info, mappa, prima, dopo)!
      expect(out.schemaLayout!.preferenzeApplicate).toBe(
        improntaPreferenze(preferenzeRisolteDaScheda(dopo, out.schemaPreferenze))
      )
      // E l'ordine di linea risolto è quello di prima, coi nomi nuovi.
      const lineaPrima = preferenzeRisolteDaScheda(prima, undefined).ordineLinea.map((c) => rinominaCodice(c, mappa))
      expect(preferenzeRisolteDaScheda(dopo, out.schemaPreferenze).ordineLinea).toEqual(lineaPrima)
    }
  })

  it('senza schema né preferenze salvate non inventa preferenze', () => {
    const prima = schedaCompleta()
    const mappa = mappaPerRinomina(prima, 'serbatoi', 'S1', 'S2')
    const out = rinominaAdditionalInfo({ descrizioneAttivita: 'x' }, mappa, prima, rinominaScheda(prima, mappa))!
    expect(out.schemaPreferenze).toBeUndefined()
    expect(out.descrizioneAttivita).toBe('x')
  })
})
