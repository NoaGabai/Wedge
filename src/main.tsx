import { createRoot } from 'react-dom/client'
import '@fontsource/rubik/hebrew-400.css'
import '@fontsource/rubik/hebrew-500.css'
import '@fontsource/rubik/hebrew-600.css'
import '@fontsource/rubik/latin-400.css'
import '@fontsource/rubik/latin-500.css'
import '@fontsource/rubik/latin-600.css'
import './tokens.css'
import './styles.css'
import { App } from './ui/App'
import { comeBack } from './lib/drive'

const root = createRoot(document.getElementById('root')!)
// This same page is also where Google returns after signing in.
void comeBack().then(r => {
  if (r === 'app') return root.render(<App />)
  if (r === 'done') window.close()
  root.render(<main className="narrow"><h1>{r === 'done' ? 'החיבור הושלם' : 'החיבור לא הושלם'}</h1><p style={{ marginTop: 12 }}>{r === 'done' ? 'אפשר לסגור את החלון הזה ולחזור לוואדג׳.' : 'צריך לסגור את החלון הזה, לחזור לוואדג׳ ולנסות שוב.'}</p>{r === 'failed' && <p><a href="./">פתיחת וואדג׳ כאן</a></p>}</main>)
})
