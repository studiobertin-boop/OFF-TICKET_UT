import { supabase, ensureValidSession } from '../supabase'
import type { DM329TechnicalData } from '../../types'

/**
 * API Service per DM329 Technical Data
 */
export const technicalDataApi = {
  /**
   * Ottiene la scheda dati tecnici per una richiesta DM329
   * @param requestId ID della richiesta
   * @returns DM329TechnicalData o null se non trovata
   */
  async getByRequestId(requestId: string): Promise<DM329TechnicalData | null> {
    await ensureValidSession()

    const { data, error } = await supabase
      .from('dm329_technical_data')
      .select(`
        *,
        request:requests(*),
        completed_by_user:users!dm329_technical_data_completed_by_fkey(*),
        created_by_user:users!dm329_technical_data_created_by_fkey(*)
      `)
      .eq('request_id', requestId)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        // Not found
        return null
      }
      console.error('Error fetching technical data:', error)
      throw new Error(`Errore nel caricamento della scheda dati: ${error.message}`)
    }

    return data
  },

  /**
   * Crea una nuova scheda dati tecnici.
   * L'indirizzo impianto non si scrive più qui: la sua sorgente unica è
   * `requests.indirizzo_impianto` (vedi `risolviIndirizzoImpianto`).
   * @param requestId ID della richiesta DM329
   * @returns DM329TechnicalData creata
   */
  async create(requestId: string): Promise<DM329TechnicalData> {
    await ensureValidSession()

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      throw new Error('Utente non autenticato')
    }

    const { data, error } = await supabase
      .from('dm329_technical_data')
      .insert({
        request_id: requestId,
        created_by: user.id,
      })
      .select()
      .single()

    if (error) {
      console.error('Error creating technical data:', error)
      throw new Error(`Errore nella creazione della scheda dati: ${error.message}`)
    }

    return data
  },

  /**
   * Aggiorna la scheda dati tecnici
   * @param requestId ID della richiesta
   * @param updates Dati da aggiornare
   * @returns DM329TechnicalData aggiornata
   */
  async update(
    requestId: string,
    updates: Partial<Omit<DM329TechnicalData, 'id' | 'request_id' | 'created_at' | 'created_by'>>
  ): Promise<DM329TechnicalData> {
    await ensureValidSession()

    const { data, error } = await supabase
      .from('dm329_technical_data')
      .update(updates)
      .eq('request_id', requestId)
      .select()
      .single()

    if (error) {
      console.error('Error updating technical data:', error)
      throw new Error(`Errore nell'aggiornamento della scheda dati: ${error.message}`)
    }

    return data
  },

  /**
   * Salva i dati apparecchiature (equipment_data JSONB)
   * @param requestId ID della richiesta
   * @param equipmentData Dati apparecchiature
   * @returns DM329TechnicalData aggiornata
   */
  async updateEquipmentData(
    requestId: string,
    equipmentData: Record<string, any>
  ): Promise<DM329TechnicalData> {
    return this.update(requestId, { equipment_data: equipmentData })
  },

  /**
   * Rinomina i codici di apparecchiatura: scheda e `additional_info` già rinominate dal client
   * (`utils/rinominaCodici.ts`), più i documenti del fascicolo, che il database rinomina nella
   * stessa transazione (RPC `rinomina_codici_scheda`). `mappa` nomina i soli codici principali.
   */
  async rinominaCodici(
    requestId: string,
    equipmentData: Record<string, any>,
    additionalInfo: Record<string, any> | undefined,
    mappa: Record<string, string>
  ): Promise<void> {
    await ensureValidSession()
    const { error } = await supabase.rpc('rinomina_codici_scheda', {
      p_request_id: requestId,
      p_equipment_data: equipmentData,
      p_additional_info: additionalInfo ?? null,
      p_mappa: mappa,
    })
    if (error) {
      console.error('Error renaming equipment codes:', error)
      throw new Error(`Errore nella rinomina dei codici: ${error.message}`)
    }
  },

  /**
   * Salva i dati aggiuntivi per la relazione tecnica (additional_info JSONB)
   * @param requestId ID della richiesta
   * @param additionalInfo Dati aggiuntivi (descrizione attività, giri, spessimetrica, collegamenti, motivo revisione)
   * @returns DM329TechnicalData aggiornata
   */
  async updateAdditionalInfo(
    requestId: string,
    additionalInfo: Record<string, any>
  ): Promise<DM329TechnicalData> {
    return this.update(requestId, { additional_info: additionalInfo })
  },

  /*
   * Qui stavano `markAsCompleted` e `markAsIncomplete`, uniche scritture di `is_completed`.
   * Le muoveva il pulsante «Completa scheda», che non esiste più: lo stato della pratica si
   * governa dallo stepper del dettaglio, dove stanno già tutti gli altri passaggi, e dati CIVA
   * e relazione dipendono ora dal solo ruolo. La colonna e il trigger
   * `trigger_update_request_status_on_completion` restano a database, dormienti: nessuno
   * scrive più quel flag, quindi la pratica non avanza più da sé da 1 a 2.
   */

  /**
   * Salva i risultati OCR
   * @param requestId ID della richiesta
   * @param ocrResults Array di risultati OCR
   * @param status Stato elaborazione OCR
   * @returns DM329TechnicalData aggiornata
   */
  async updateOCRResults(
    requestId: string,
    ocrResults: any[],
    status: 'processing' | 'completed' | 'failed'
  ): Promise<DM329TechnicalData> {
    return this.update(requestId, {
      ocr_results: ocrResults,
      ocr_processing_status: status,
      ocr_processed_at: new Date().toISOString(),
    })
  },

  /**
   * Elimina la scheda dati tecnici
   * @param requestId ID della richiesta
   */
  async delete(requestId: string): Promise<void> {
    await ensureValidSession()

    const { error } = await supabase
      .from('dm329_technical_data')
      .delete()
      .eq('request_id', requestId)

    if (error) {
      console.error('Error deleting technical data:', error)
      throw new Error(`Errore nell'eliminazione della scheda dati: ${error.message}`)
    }
  },

  /**
   * Verifica se esiste una scheda dati per una richiesta
   * @param requestId ID della richiesta
   * @returns true se esiste, false altrimenti
   */
  async exists(requestId: string): Promise<boolean> {
    await ensureValidSession()

    const { count, error } = await supabase
      .from('dm329_technical_data')
      .select('id', { count: 'exact', head: true })
      .eq('request_id', requestId)

    if (error) {
      console.error('Error checking technical data existence:', error)
      return false
    }

    return (count ?? 0) > 0
  },
}
