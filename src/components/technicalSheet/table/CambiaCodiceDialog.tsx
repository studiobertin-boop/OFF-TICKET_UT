import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography,
} from '@mui/material'

export interface RinominaRiga {
  /** Codici fra cui scegliere, letti dal form al momento dell'apertura. */
  disponibili: () => { codice: string; occupato: boolean }[]
  /** Esegue rinomina o scambio e ricarica la scheda: chiusa la promessa, questa finestra non c'è più. */
  esegui: (nuovo: string) => Promise<void>
}

interface CambiaCodiceDialogProps {
  open: boolean
  codice: string
  etichetta: string
  rinomina: RinominaRiga
  onClose: () => void
}

/**
 * Scelta del nuovo codice di un'apparecchiatura principale.
 *
 * Il selettore è nativo e non un `Select` MUI: questa finestra sta dentro un'altra finestra, e un
 * menu in portale annidato è il genere di cosa che si apre e poi non risponde (vedi la nota sui
 * portali nell'editor dello schema). Un `<select>` del browser non ha portali.
 */
export const CambiaCodiceDialog = ({ open, codice, etichetta, rinomina, onClose }: CambiaCodiceDialogProps) => {
  const [scelto, setScelto] = useState('')
  const [lavoro, setLavoro] = useState(false)
  const [errore, setErrore] = useState<string | null>(null)
  const opzioni = open ? rinomina.disponibili() : []
  const occupato = opzioni.find((o) => o.codice === scelto)?.occupato ?? false

  const chiudi = () => {
    if (lavoro) return
    setScelto('')
    setErrore(null)
    onClose()
  }

  const conferma = async () => {
    setLavoro(true)
    setErrore(null)
    try {
      await rinomina.esegui(scelto)
    } catch (err) {
      setErrore(err instanceof Error ? err.message : String(err))
      setLavoro(false)
    }
  }

  return (
    <Dialog open={open} onClose={chiudi} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>Cambia codice di {codice}</DialogTitle>
      <DialogContent>
        <TextField
          select
          fullWidth
          size="small"
          label="Nuovo codice"
          value={scelto}
          onChange={(e) => setScelto(e.target.value)}
          SelectProps={{ native: true }}
          InputLabelProps={{ shrink: true }}
          sx={{ mt: 1 }}
          disabled={lavoro}
        >
          <option value="" disabled>Scegli…</option>
          {opzioni.map((o) => (
            <option key={o.codice} value={o.codice}>
              {o.occupato ? `${o.codice} — scambio con l'attuale ${o.codice}` : `${o.codice} — libero`}
            </option>
          ))}
        </TextField>

        {scelto && (
          <Typography variant="body2" sx={{ mt: 1.5 }}>
            {occupato
              ? `${codice} e ${scelto} si scambiano il codice: ${etichetta} ${codice} diventa ${scelto}, e l'attuale ${scelto} diventa ${codice}.`
              : `${etichetta} ${codice} diventa ${scelto}.`}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Seguono il nuovo codice le apparecchiature collegate e le valvole, i collegamenti, lo
          schema d’impianto salvato e i documenti del fascicolo. La scheda viene salvata e
          ricaricata.
        </Typography>
        {errore && <Alert severity="error" sx={{ mt: 1.5 }}>{errore}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={chiudi} disabled={lavoro}>Annulla</Button>
        <Button variant="contained" onClick={conferma} disabled={!scelto || lavoro}>
          {lavoro ? 'Salvataggio…' : occupato ? 'Scambia' : 'Rinomina'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
