// Show the recovery code of the store on this PC again:  npm run code
import { openCatalog } from './catalog.ts'
import { catalogFile, wantedLanguage } from './config.ts'
import { secrets } from './secrets.ts'
import { toCode } from './vault.ts'
import { speak, t } from './words.ts'

speak(wantedLanguage ?? openCatalog(catalogFile).get('language'))
const master = await secrets.getItem('master')
console.log(master ? t.recoveryCode + toCode(Buffer.from(master, 'base64')) : t.noStore)
